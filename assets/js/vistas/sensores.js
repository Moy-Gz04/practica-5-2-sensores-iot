// Vista SENSORES (Práctica 5.2): sexta fuente de control junto a RC, Gamepad, Joystick, Gestos (5.1) y Voz.
// Reutiliza los servicios de la plataforma (api.js, socket.js, sesion.js, estado/vehiculo.js): no duplica contratos.
// Fuente de control EXCLUSIVA: al elegir otro control, cambiar de vista, de vehículo, ocultar la pestaña o cerrar
// sesión se desarma, se envía DETENER (si hay canal) y se apagan los sensores.
import { CONFIG } from '../sensores/config.js';
import * as UI from '../sensores/ui.js';
import { crearGestorSensores, disponibilidad, anguloPantalla } from '../sensores/sensor-manager.js';
import * as OE from '../sensores/orientation-engine.js';
import * as SE from '../sensores/shake-engine.js';
import { crearControlador, crearAdaptadorLocal } from '../sensores/command-controller.js';
import { indexarCatalogo, crearAdaptadorRest } from '../sensores/api-client.js';
import { crearCanalSensores } from '../sensores/ws-client.js';
import { get, post, rutas } from '../servicios/api.js';
import * as socket from '../servicios/socket.js';
import * as sesion from '../servicios/sesion.js';
import { idVehiculo, alCambiarVehiculo } from '../estado/vehiculo.js';
import { alCambiarVista } from './navegacion.js';

const $ = (s) => document.querySelector(s);
const ahora = () => performance.now();

// Movimiento del teléfono → variable (para la guía); el comando sale de CONFIG.GESTOS y del catálogo real
const FILAS_GUIA = [
  ['ADELANTE', 'Inclinar hacia adelante', `β relativo < −${CONFIG.ORIENTACION.ZONA_AVANCE}°`],
  ['ATRAS', 'Inclinar hacia atrás', `β relativo > +${CONFIG.ORIENTACION.ZONA_AVANCE}°`],
  ['IZQUIERDA', 'Inclinar a la izquierda (orugas)', `γ relativo < −${CONFIG.ORIENTACION.ZONA_ORUGAS}°`],
  ['DERECHA', 'Inclinar a la derecha (orugas)', `γ relativo > +${CONFIG.ORIENTACION.ZONA_ORUGAS}°`],
  ['CABINA_IZQ', 'Rotar a la izquierda (cabina)', `α relativo > +${CONFIG.ORIENTACION.ZONA_CABINA}°`],
  ['CABINA_DER', 'Rotar a la derecha (cabina)', `α relativo < −${CONFIG.ORIENTACION.ZONA_CABINA}°`],
  ['SACUDIDA_ARRIBA', 'Sacudir hacia arriba (pala)', `aceleración vertical ≥ ${CONFIG.SACUDIDA.UMBRAL} m/s² + frenado`],
  ['SACUDIDA_ABAJO', 'Sacudir hacia abajo (pala)', `aceleración vertical ≤ −${CONFIG.SACUDIDA.UMBRAL} m/s² + frenado`],
  ['NEUTRAL', 'Regresar a la posición neutral', 'dentro de las zonas muertas'],
  ['CONFLICTO', 'Dos movimientos a la vez / datos inválidos', 'conflicto → seguridad'],
];

export function iniciarSensores() {
  const B = document.body;
  const S = {
    aws: false, catalogo: null, wsFase: 'cerrado',
    calibracion: null, calibrando: null, gravedad: { fiable: false, signo: 1 }, sacudidas: false,
    rel: null, interp: { gesto: 'NEUTRAL', ejes: {} }, sac: SE.estadoInicial(), sacOcupada: false, av: null,
    ultimaSacudida: null, hab: false, ultimaSol: null, hz: 0, tMov: 0, simulacion: null, recibioDatos: false,
  };
  const activo = () => B.dataset.control === 'sensores' && B.dataset.pantalla === 'control';
  const sensores = crearGestorSensores();
  const local = crearAdaptadorLocal();

  // ---------------- controlador (puro) ----------------
  const ctl = crearControlador({
    config: { ...CONFIG.CONTROL, PULSO_MS: CONFIG.SACUDIDA.PULSO_MS },
    gestos: CONFIG.GESTOS, adaptador: local, notificar: alControl,
  });

  function alControl(tipo, d) {
    const enLocal = !S.aws;
    if (tipo === 'solicitud') {
      const c = S.catalogo?.get(d.nombre);
      S.ultimaSol = { id: d.id, nombre: d.nombre, id_comando: c?.id_comando, t: Date.now(), wss: false };
      UI.lcd({ cmd: d.nombre, http: enLocal ? 'LOCAL · SIN ENVÍO' : 'HTTP …' });
      UI.log(`${enLocal ? 'Simulado' : 'POST'} ${d.nombre} (${d.modo})${c ? ` · código ${c.codigo}` : ''}`, enLocal ? '' : 'aviso');
    } else if (tipo === 'respuesta' && !enLocal) {
      const r = d.resultado;
      UI.lcd({ http: `HTTP ${r.status} · ${d.ms} MS` });
      UI.log(`Aceptado ${d.nombre} (código ${r.codigo}, notificados ${r.datos?.clientes_notificados ?? '?'}): acuse, no ejecución física`, 'ok');
    } else if (tipo === 'tardia') {
      UI.log(`Respuesta tardía de ${d.nombre} ignorada (llegó después de DETENER)${enLocal ? '' : '; se confirma DETENER'}`, 'aviso');
    } else if (tipo === 'error') {
      UI.lcd({ http: d.status ? `HTTP ${d.status}` : 'SIN RESPUESTA' });
      UI.log(`Error${d.nombre ? ` ${d.nombre}` : ''}: ${d.mensaje}`, 'error');
      UI.nota(`${d.mensaje}. Toca «Reconocer error» y vuelve a armar en neutral.`, true);
      S.hab = false;
    } else if (tipo === 'desarmado') {
      UI.log(`Desarmado: ${d.motivo}`, 'aviso');
    }
    refrescar();
  }

  // ---------------- estado visible ----------------
  function estadoVisible() {
    const e = ctl.estado();
    if (e.error) return 'ERROR';
    if (!sensores.activo() && !e.boton && !e.enviando) return 'DESARMADO';
    if (!S.aws) return 'LOCAL';
    if (e.enviando) return 'ENVIANDO';
    if (e.armado) return 'ARMADO';
    return 'DESARMADO';
  }
  function puedeArmar() {
    if (!sensores.activo()) return 'activa los sensores';
    if (!S.calibracion) return 'calibra la neutral';
    if (sensores.fuente() === 'sensor' && anguloPantalla() !== 0) return 'usa el teléfono en vertical';
    if (!sensores.fresca('orientacion', CONFIG.SENSORES.DATO_VIEJO_MS)) return 'sin datos recientes';
    if (S.aws) {
      if (!sesion.token()) return 'inicia sesión';
      if (!S.catalogo) return 'catálogo sin cargar';
      if (!socket.abierto()) return 'WSS no conectado';
    }
    return null;
  }
  function refrescar() {
    const e = ctl.estado();
    UI.lcd({ estado: estadoVisible(), modo: !sensores.activo() ? 'APAGADO' : sensores.fuente() === 'simulada' ? 'SIMULACIÓN' : 'TELÉFONO' });
    const motivo = e.error ? null : puedeArmar();
    UI.habilitacion({
      presionado: e.armado, habilitado: !!e.error || !motivo || S.hab,
      titulo: e.error ? 'Reconocer error' : 'Mantén para mover',
      sub: e.error ? 'toca para reconocer el error' : e.armado ? 'armado · suelta para detener' : (motivo || 'listo · mantén presionado'),
    });
    $('#sx-btn-calibrar').disabled = !sensores.activo();
    $('#sx-btn-sensores').textContent = sensores.activo() ? (sensores.fuente() === 'simulada' ? 'Detener simulación' : 'Apagar sensores') : 'Activar sensores';
    $('#sx-s-iniciar').textContent = sensores.fuente() === 'simulada' ? 'Detener simulación' : 'Usar simulación';
  }

  // ---------------- muestras de los sensores ----------------
  sensores.alOrientacion((o) => {
    if (S.calibrando) S.calibrando.muestras.push(o);
    if (!S.recibioDatos && OE.muestraValida(o)) {
      S.recibioDatos = true;
      UI.log(`Primeras lecturas (${o.fuente}): β ${o.beta.toFixed(1)}° γ ${o.gamma.toFixed(1)}°${o.alpha === null ? ' · sin alpha' : ''}`, 'ok');
      UI.nota('Pon el teléfono en una postura cómoda y toca «Calibrar neutral».');
    }
    const valida = OE.muestraValida(o) && (o.fuente === 'simulada' || anguloPantalla() === 0);
    if (S.calibracion) {
      if (valida) {
        S.rel = OE.filtrar(S.rel, OE.relativo(o, S.calibracion), CONFIG.SENSORES.FILTRO);
        S.interp = OE.interpretar(S.rel, CONFIG.ORIENTACION, S.interp.gesto);
      } else { S.interp = { gesto: 'INVALIDO', ejes: {} }; S.rel = null; }
      ctl.actualizar({ t: o.t, gesto: S.interp.gesto, valido: valida, sacudidaOcupada: S.sacOcupada });
    }
    pedirDibujo();
  });

  sensores.alMovimiento((m) => {
    if (S.tMov) { const dt = m.t - S.tMov; if (dt > 0) S.hz = S.hz ? S.hz * 0.9 + (1000 / dt) * 0.1 : 1000 / dt; }
    S.tMov = m.t;
    const o = sensores.ultima('orientacion');
    if (S.calibrando) S.calibrando.pares.push([m, o]);
    if (!S.calibracion || !S.sacudidas) { S.av = null; S.sacOcupada = false; pedirDibujo(); return; }
    S.av = SE.aceleracionVertical(m, o, CONFIG.SACUDIDA, S.gravedad).valor;
    const r = SE.procesar(S.sac, m.t, S.av, CONFIG.SACUDIDA);
    S.sac = r.estado; S.sacOcupada = r.ocupado;
    if (r.descartada) UI.log(`Movimiento brusco descartado: ${r.descartada}`);
    if (r.gesto) {
      S.ultimaSacudida = { gesto: r.gesto, t: m.t };
      UI.log(`Sacudida: ${UI.nombreGesto(r.gesto)} → ${CONFIG.GESTOS[r.gesto]}`, 'ok');
      ctl.sacudida(r.gesto, m.t);
    }
    pedirDibujo();
  });

  // ---------------- encender / apagar / calibrar ----------------
  async function encender() {
    const r = await sensores.activar();                 // permisos dentro del toque (iOS 13+)
    if (!r.ok) {
      UI.log(`Sensores: ${r.motivo}`, 'error');
      UI.nota(`${r.motivo}. En escritorio usa «Guía · Diagnóstico › Simulación».`, true);
      return;
    }
    S.recibioDatos = false;
    UI.log('Sensores activados: deviceorientation + devicemotion', 'ok');
    UI.diag('fuente', 'sensores del dispositivo');
    if (!S.catalogo) cargarCatalogo();
    setTimeout(() => {
      if (sensores.activo() && sensores.fuente() === 'sensor' && !S.recibioDatos) {
        apagar('El dispositivo no entrega orientación (sin giroscopio o valores null)');
        UI.nota('Este dispositivo no entrega orientación. Usa la simulación local (Guía · Diagnóstico).', true);
      }
    }, CONFIG.SENSORES.SIN_DATOS_MS);
    refrescar();
  }

  function apagar(motivo) {
    S.hab = false;
    ctl.desarmar(motivo);
    detenerSimulacion();
    sensores.desactivar();
    Object.assign(S, { calibracion: null, rel: null, av: null, sacudidas: false, sac: SE.estadoInicial(), sacOcupada: false, interp: { gesto: 'NEUTRAL', ejes: {} } });
    UI.diag('neutral', 'sin calibrar'); UI.diag('sacudida', 'sin calibrar'); UI.diag('fuente', '—');
    UI.log(motivo, 'aviso');
    pedirDibujo(); refrescar();
  }

  async function calibrar() {
    if (!sensores.activo() || S.calibrando) return;
    S.hab = false; ctl.desarmar('Calibrando');
    S.calibrando = { muestras: [], pares: [] };
    UI.nota('Calibrando… mantén el teléfono quieto.');
    const limite = ahora() + 2500;
    while (S.calibrando.muestras.length < CONFIG.SENSORES.MUESTRAS_CALIBRACION && ahora() < limite) await new Promise((r) => setTimeout(r, 50));
    const { muestras, pares } = S.calibrando;
    S.calibrando = null;
    const r = OE.calibrar(muestras, CONFIG.SENSORES);
    if (!r.ok) { UI.nota(`No se calibró: ${r.motivo}.`, true); UI.log(`Calibración rechazada: ${r.motivo}`, 'error'); return; }
    const c = r.calibracion;
    Object.assign(S, { calibracion: c, rel: null, interp: { gesto: 'NEUTRAL', ejes: {} }, sac: SE.estadoInicial() });
    const lineal = pares.some(([m]) => m?.acc);
    const g = SE.validarGravedad(pares, CONFIG.SACUDIDA);
    S.gravedad = { fiable: g.fiable, signo: g.fiable ? g.signo : 1 };
    S.sacudidas = lineal || g.fiable;
    UI.diag('neutral', `α ${c.alpha === null ? 'sin brújula' : `${c.alpha.toFixed(1)}°`} · β ${c.beta.toFixed(1)}° · γ ${c.gamma.toFixed(1)}°`);
    UI.diag('sacudida', S.sacudidas ? `${lineal ? 'acceleration lineal' : 'gravedad estimada validada'}${S.gravedad.signo === -1 ? ' · ejes invertidos corregidos' : ''}` : `deshabilitadas (${g.motivo || 'sin datos'})`);
    UI.log(`Neutral calibrada (desvío ${c.desvio.toFixed(1)}°); sacudidas ${S.sacudidas ? 'habilitadas' : 'DESHABILITADAS'}`, 'ok');
    UI.nota(S.aws ? 'Listo. Mantén presionado «Mantén para mover» para enviar.' : 'Listo. Modo LOCAL: inclina y mira el comando; nada se envía.');
    refrescar();
  }

  // ---------------- simulación de escritorio (solo local) ----------------
  const simValor = (k) => Number($(`#sx-s-${k}`).value);
  function iniciarSimulacion() {
    if (S.aws) cambiarModo(false);
    if (sensores.activo()) apagar('Se cambia a simulación');
    sensores.iniciarSimulacion();
    S.recibioDatos = false;
    let sac = null;
    S.simulacion = {
      sacudir: (signo) => { sac = { signo, t0: ahora() }; },
      timer: setInterval(() => {
        const alpha = ((simValor('alpha') % 360) + 360) % 360, beta = simValor('beta'), gamma = simValor('gamma');
        sensores.inyectar('orientacion', { alpha, beta, gamma, absoluta: false });
        const up = SE.vectorArriba(beta, gamma);
        let a = (Math.random() - 0.5) * 0.4;
        if (sac) { const dt = ahora() - sac.t0; a = dt < 140 ? 8 * sac.signo : dt < 280 ? -6 * sac.signo : 0; if (dt >= 400) sac = null; }
        sensores.inyectar('movimiento', { acc: { x: up.x * a, y: up.y * a, z: up.z * a }, accG: { x: up.x * (9.81 + a), y: up.y * (9.81 + a), z: up.z * (9.81 + a) }, rot: null, intervalo: 16 });
      }, 16),
    };
    UI.diag('fuente', 'SIMULACIÓN LOCAL');
    UI.log('Simulación local: muestras sintéticas, nunca se envían a AWS', 'aviso');
    refrescar();
  }
  function detenerSimulacion() { if (S.simulacion) { clearInterval(S.simulacion.timer); S.simulacion = null; } }

  // ---------------- catálogo y modo ----------------
  async function cargarCatalogo() {
    S.catalogo = null;
    const idV = idVehiculo();
    if (!idV || !sesion.token()) { pintarCatalogo(); return; }
    try {
      S.catalogo = indexarCatalogo(await get(rutas.comandos(idV)));
      const usados = [...new Set([...Object.values(CONFIG.GESTOS), ...CONFIG.BOTONES.map((b) => b.nombre)])];
      const faltan = usados.filter((n) => !S.catalogo.has(n));
      UI.log(`Catálogo del vehículo #${idV}: ${S.catalogo.size} comandos${faltan.length ? `; faltan ${faltan.join(', ')}` : ''}`, faltan.length ? 'aviso' : 'ok');
    } catch (err) { UI.log(`Catálogo: ${err.message}`, 'error'); }
    pintarCatalogo();
  }
  function pintarCatalogo() {
    UI.botonesMecanismos(CONFIG.BOTONES, S.catalogo);
    UI.tablaMovimientos(FILAS_GUIA, CONFIG.GESTOS, S.catalogo);
    refrescar();
  }

  function cambiarModo(aws) {
    if (aws === S.aws) return;
    if (aws) {
      const faltas = [];
      if (sensores.fuente() === 'simulada') faltas.push('la simulación es solo local');
      if (!sesion.token()) faltas.push('inicia sesión');
      if (!S.catalogo) faltas.push('catálogo sin cargar');
      if ($('#est-api')?.dataset.nivel !== 'ok') faltas.push('API no disponible');
      if (!socket.abierto()) faltas.push('WSS no conectado');
      if (S.catalogo && !S.catalogo.has('DETENER')) faltas.push('el catálogo no tiene DETENER');
      if (faltas.length) { UI.log(`No se habilita AWS: ${faltas.join(', ')}`, 'error'); UI.nota(`No se habilita AWS: ${faltas.join(', ')}.`, true); return; }
    }
    S.hab = false;
    ctl.desarmar('Cambio de modo');
    ctl.usarAdaptador(aws
      ? crearAdaptadorRest({ post, rutaMovimientos: rutas.movimientos, idVehiculo: idVehiculo(), catalogo: S.catalogo, origen: CONFIG.ORIGEN })
      : local);
    S.aws = aws;
    UI.modo(aws);
    UI.log(aws ? `Envío AWS al vehículo #${idVehiculo()} (POST /movimientos)` : 'Modo LOCAL: se interpreta pero no se envía', 'aviso');
    UI.nota(aws ? 'Modo AWS: mantén presionado «Mantén para mover» para enviar.' : 'Modo local: se interpreta pero no se envía nada.');
    refrescar();
  }

  // ---------------- habilitación mantenida, ALTO y botones ----------------
  const hab = $('#sx-hab');
  function presionar(e) {
    e?.preventDefault?.();
    if (ctl.estado().error) { ctl.reconocerError(); UI.log('Error reconocido: rearme manual requerido', 'aviso'); UI.nota('Error reconocido. Regresa a neutral y vuelve a mantener.'); return; }
    const motivo = puedeArmar();
    if (motivo) { UI.nota(`No se puede armar: ${motivo}.`, true); return; }
    const r = ctl.armar();
    if (!r.ok) { UI.nota(r.motivo, true); return; }
    S.hab = true;
    if (e?.pointerId !== undefined) { try { hab.setPointerCapture(e.pointerId); } catch { /* nada */ } }
    UI.log(`Habilitación ARMADA (${S.aws ? 'AWS' : 'local'})`, 'ok');
    UI.nota('Armado: inclina, rota o sacude. Suelta para detener.');
    refrescar();
  }
  function soltar(motivo = 'Se soltó la habilitación') {
    if (!S.hab) return;
    S.hab = false; ctl.desarmar(motivo);
    UI.nota('Desarmado. Vuelve a neutral para rearmar.');
    refrescar();
  }
  hab.addEventListener('pointerdown', presionar);
  hab.addEventListener('pointerup', () => soltar());
  hab.addEventListener('pointercancel', () => soltar('Habilitación cancelada por el navegador'));
  hab.addEventListener('lostpointercapture', () => soltar());
  hab.addEventListener('contextmenu', (e) => e.preventDefault());
  hab.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); presionar(); } });
  hab.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') soltar(); });
  hab.addEventListener('blur', () => soltar('La habilitación perdió el foco'));

  function detener(motivo = 'botón ALTO') { S.hab = false; ctl.detenerTodo(motivo); UI.nota('DETENER enviado. Vuelve a neutral y mantén para rearmar.'); }
  const alto = $('#sx-alto');
  alto.addEventListener('pointerdown', (e) => { e.preventDefault(); detener(); });
  alto.addEventListener('click', (e) => { if (e.detail === 0) detener(); });
  document.addEventListener('keydown', (e) => { if (activo() && e.key === 'Escape') { e.preventDefault(); detener('tecla Esc'); } });

  const mec = $('#sx-mecanismos');
  mec.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('[data-comando]'); if (!b) return;
    e.preventDefault();
    if (S.aws && (!sesion.token() || !S.catalogo || !socket.abierto())) { UI.nota('No se puede enviar: revisa sesión, catálogo y WSS.', true); return; }
    const r = ctl.pulsarBoton(b.dataset.comando, b.dataset.tipo);
    if (!r.ok) { UI.nota(r.motivo, true); return; }
    if (b.dataset.tipo !== 'mantener') return;
    b.classList.add('presionado');
    try { b.setPointerCapture(e.pointerId); } catch { /* nada */ }
    const fin = () => { b.classList.remove('presionado'); ctl.soltarBoton(); ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => b.removeEventListener(t, fin)); };
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach((t) => b.addEventListener(t, fin));
  });
  mec.addEventListener('contextmenu', (e) => e.preventDefault());

  $('#sx-btn-sensores').addEventListener('click', () => (sensores.activo() ? apagar(sensores.fuente() === 'simulada' ? 'Simulación detenida' : 'Sensores apagados') : encender()));
  $('#sx-btn-calibrar').addEventListener('click', calibrar);
  $('#sx-btn-modo').addEventListener('click', () => cambiarModo(!S.aws));

  // ---------------- guía, diagnóstico y simulación (ventana con pestañas, sin desplazamiento) ----------------
  const guia = $('#sx-guia');
  $('#sx-btn-guia').addEventListener('click', () => guia.showModal());
  guia.addEventListener('click', (e) => {
    if (e.target === guia || e.target.closest('[data-cerrar-sx]')) { guia.close(); return; }
    const tab = e.target.closest('[data-sx-tab]'); if (!tab) return;
    guia.querySelectorAll('[data-sx-tab]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
    guia.querySelectorAll('[data-sx-panel]').forEach((p) => { p.hidden = p.dataset.sxPanel !== tab.dataset.sxTab; });
  });
  $('#sx-s-iniciar').addEventListener('click', () => (sensores.fuente() === 'simulada' ? apagar('Simulación detenida') : iniciarSimulacion()));
  $('#sx-s-arriba').addEventListener('click', () => S.simulacion?.sacudir(1));
  $('#sx-s-abajo').addEventListener('click', () => S.simulacion?.sacudir(-1));
  const pintarRango = (k) => UI.texto(`#sx-o-${k}`, `${$(`#sx-s-${k}`).value}°`);
  $('#sx-s-centro').addEventListener('click', () => { $('#sx-s-alpha').value = 0; $('#sx-s-beta').value = 35; $('#sx-s-gamma').value = 0; ['alpha', 'beta', 'gamma'].forEach(pintarRango); });
  ['alpha', 'beta', 'gamma'].forEach((k) => $(`#sx-s-${k}`).addEventListener('input', () => pintarRango(k)));
  $('#sx-btn-caida').addEventListener('click', () => { UI.log('Prueba D: se corta el WSS a propósito', 'aviso'); canal.simularCaida(); });

  // ---------------- WSS compartido con CONTROL, GESTOS y MONITOREO ----------------
  const canal = crearCanalSensores({
    socket, idVehiculo,
    alEvento: (m) => {
      const h = m.timestamp ? UI.hora(new Date(m.timestamp)) : UI.hora();
      UI.texto('#sx-wss', [m.evento, m.comando, m.codigo != null ? `#${m.codigo}` : '', m.origen, h].filter(Boolean).join(' · '));
      UI.lcd({ hora: `WSS ${m.comando ?? m.evento}`.slice(0, 18) });
      if (!activo()) return;
      const u = S.ultimaSol;
      if (m.evento === 'movimiento' && u && !u.wss && m.id_comando === u.id_comando && Date.now() - u.t <= CONFIG.CORRELACION_MS) {
        u.wss = true;
        UI.log(`WSS movimiento ${m.comando} ↔ solicitud (Δ ${Date.now() - u.t} ms; evento ≠ ejecución física)`, 'ok');
      } else if (m.evento === 'error') UI.log(`WSS error: ${m.detalle ?? ''}`, 'error');
    },
    alEstado: (fase) => {
      const antes = S.wsFase; S.wsFase = fase;
      if (fase !== 'abierto' && antes === 'abierto' && S.aws) {
        const e = ctl.estado();
        if (e.armado || e.boton || S.hab) { S.hab = false; ctl.fallarExterno(`WSS ${fase}: desarmado, se pidió DETENER por REST`); }
      }
      refrescar();
    },
  });

  // ---------------- vigilancia ----------------
  setInterval(() => {
    if (!sensores.activo() || !S.recibioDatos) return;
    if (!sensores.fresca('orientacion', CONFIG.SENSORES.DATO_VIEJO_MS) && S.calibracion && ctl.estado().armado) {
      ctl.actualizar({ t: ahora(), gesto: 'INVALIDO', valido: false });
      UI.log('Lecturas obsoletas (> 500 ms): desarmado', 'error'); S.hab = false;
    }
    if (!sensores.fresca('movimiento', CONFIG.SENSORES.DATO_VIEJO_MS)) { S.sacOcupada = false; S.av = null; }
  }, 100);

  const alGirar = () => {
    const a = anguloPantalla();
    UI.diag('pantalla', a === 0 ? 'vertical ✓' : `girada ${a}° · usa vertical`);
    if (a !== 0 && sensores.fuente() === 'sensor' && sensores.activo()) {
      S.hab = false; ctl.desarmar('La pantalla se giró: el modo de uso es vertical');
      UI.nota('Gira el teléfono a vertical: los ejes se calibraron en vertical.', true);
    }
  };
  screen.orientation?.addEventListener?.('change', alGirar);
  addEventListener('orientationchange', alGirar);

  // Fuente exclusiva: otra vista, otro vehículo, pestaña oculta o fin de sesión ⇒ desarme + DETENER + sensores apagados
  const apagarSiActivo = (motivo) => { if (sensores.activo() || ctl.estado().armado || ctl.estado().boton) apagar(motivo); else ctl.desarmar(motivo); };
  alCambiarVista((vista, anterior) => { if (anterior === 'control' && vista !== 'control') apagarSiActivo('cambio de vista'); });
  alCambiarVehiculo((_, cambio) => { if (cambio) { if (S.aws) cambiarModo(false); apagarSiActivo('cambio de vehículo'); if (B.dataset.control === 'sensores') cargarCatalogo(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden) { S.hab = false; ctl.soltarBoton(); ctl.desarmar('pestaña oculta'); } });
  addEventListener('pagehide', () => { S.hab = false; ctl.desarmar('se cerró la página'); });
  sesion.alCambiarSesion((ses) => { if (!ses) { if (S.aws) cambiarModo(false); apagarSiActivo('sesión cerrada'); S.catalogo = null; pintarCatalogo(); } });

  // ---------------- dibujo (un cuadro por frame) ----------------
  let pendiente = false;
  function pedirDibujo() { if (!pendiente) { pendiente = true; requestAnimationFrame(dibujar); } }
  function dibujar() {
    pendiente = false;
    const o = sensores.ultima('orientacion'), m = sensores.ultima('movimiento');
    const sac = S.ultimaSacudida && ahora() - S.ultimaSacudida.t < 1200;
    const g = sac ? S.ultimaSacudida.gesto : S.interp.gesto;
    const e = ctl.estado();
    const progreso = e.candidato && e.candidato !== e.efectivo && !['NEUTRAL', 'CONFLICTO', 'INVALIDO'].includes(e.candidato) ? 0.5 : g !== 'NEUTRAL' && S.calibracion ? 1 : 0;
    UI.visor({ ejes: S.interp.ejes, av: S.av, umbralAv: CONFIG.SACUDIDA.UMBRAL, gesto: S.interp.gesto, encendido: sensores.activo(), progreso });
    UI.lecturas({ o, rel: S.rel, m, av: S.av, hz: S.hz, edad: o ? ahora() - o.t : null, calibrado: !!S.calibracion,
      gesto: !sensores.activo() ? '—' : !S.calibracion ? 'sin calibrar' : UI.nombreGesto(g) });
    UI.marcarMovimiento(g);
    // Sin habilitación el LCD muestra el comando que ESE gesto pediría (nada se envía)
    if (!e.armado && !e.boton && !e.enviando && S.calibracion && sensores.activo()) UI.lcd({ cmd: CONFIG.GESTOS[g] ?? '—', http: S.aws ? 'SIN HABILITACIÓN' : 'LOCAL · SIN ENVÍO' });
    refrescar();
  }

  // ---------------- arranque ----------------
  const d = disponibilidad();
  UI.diag('contexto', `HTTPS ${d.seguro ? 'sí' : 'NO'} · orientación ${d.orientacion ? 'sí' : 'no'} · movimiento ${d.movimiento ? 'sí' : 'no'} · permiso ${d.requierePermiso ? 'se pide al activar' : 'no requerido'}`);
  const ua = navigator.userAgent;
  UI.diag('navegador', `${/iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : 'otro'} · ${(/(CriOS|Chrome|FxiOS|Firefox|EdgA?|Version)\/(\d+)/.exec(ua) || [, 'navegador', ''])[1].replace('Version', 'Safari').replace('CriOS', 'Chrome')} ${(/(CriOS|Chrome|FxiOS|Firefox|EdgA?|Version)\/(\d+)/.exec(ua) || [])[2] ?? ''}`);
  const O = CONFIG.ORIENTACION, X = CONFIG.SACUDIDA;
  UI.texto('#sx-d-umbrales', `Zona muerta: avance ${O.ZONA_AVANCE}° · orugas ${O.ZONA_ORUGAS}° · cabina ${O.ZONA_CABINA}° · histéresis ${O.HISTERESIS}° · estabilidad ${CONFIG.CONTROL.ESTABILIDAD_MS} ms. Sacudida: ${X.UMBRAL} m/s² · ventana ${X.VENTANA_MIN_MS}–${X.VENTANA_MAX_MS} ms · bloqueo ${X.BLOQUEO_MS} ms · pulso ${X.PULSO_MS} ms.`);
  alGirar();
  UI.modo(false);
  pintarCatalogo();
  pedirDibujo();

  return {
    /** Se elige «Sensores» en el selector: carga el catálogo (los sensores se activan con su botón: permiso explícito). */
    activar() { cargarCatalogo(); refrescar(); },
    /** Se elige otro control: desarme + DETENER + sensores apagados. */
    apagar(motivo = 'cambio de control') { if (S.aws) cambiarModo(false); apagarSiActivo(motivo); },
  };
}
