// Punto de entrada: conecta sensores → motores puros → controlador → adaptador (local | REST) y WSS → interfaz.
// Aquí vive solo la orquestación; la lógica de interpretación y arbitraje está en módulos sin DOM.
import { CONFIG } from './config.js';
import * as UI from './ui.js';
import { crearGestorSensores, disponibilidad, anguloPantalla } from './sensor-manager.js';
import * as OE from './orientation-engine.js';
import * as SE from './shake-engine.js';
import { crearControlador, crearAdaptadorLocal } from './command-controller.js';
import { crearClienteApi, rutas, indexarCatalogo, crearAdaptadorRest } from './api-client.js';
import { crearClienteWs } from './ws-client.js';

const $ = UI.$;
const ahora = () => performance.now();
const CLAVE_SESION = 's52.sesion';

// ---------------- estado de la aplicación ----------------
const S = {
  modo: 'local', sesion: leerSesion(), vehiculo: null, catalogo: null, wsEstado: 'cerrado',
  calibracion: null, calibrando: null, gravedad: { fiable: false, signo: 1 }, sacudidas: false,
  rel: null, interp: { gesto: 'NEUTRAL', ejes: {} }, sac: SE.estadoInicial(), sacOcupada: false, av: null,
  ultimaSacudida: null, hab: false, ultimaSol: null, hz: 0, tMov: 0, simulacion: null, recibioDatos: false,
};
let ws = null;

// ---------------- servicios ----------------
const api = crearClienteApi({
  base: CONFIG.API_BASE, tiempo: CONFIG.TIEMPO_LIMITE_MS,
  obtenerToken: () => token(),
  alNoAutorizado: () => cerrarSesionLocal('La sesión venció o fue revocada (HTTP 401)'),
});
const sensores = crearGestorSensores();
const adaptadorLocal = crearAdaptadorLocal();
const ctl = crearControlador({
  config: { ...CONFIG.CONTROL, PULSO_MS: CONFIG.SACUDIDA.PULSO_MS },
  gestos: CONFIG.GESTOS, adaptador: adaptadorLocal, notificar: alControl,
});

// ---------------- notificaciones del controlador ----------------
function alControl(tipo, d) {
  const local = S.modo === 'local';
  if (tipo === 'solicitud') {
    const c = S.catalogo?.get(d.nombre);
    S.ultimaSol = { id: d.id, nombre: d.nombre, id_comando: c?.id_comando, t: ahora(), wss: false };
    UI.eslabon('sol', d.nombre, 'espera');
    UI.eslabon('http', local ? 'local' : '…', local ? '' : 'espera');
    UI.eslabon('wss', local ? 'sin red' : 'esperando…', local ? '' : 'espera');
    UI.log(`→ ${d.nombre} (${d.modo})${c ? ` código ${c.codigo}` : ''} · ${local ? 'LOCAL, no se envía' : 'POST /movimientos'}`, local ? '' : 'aviso');
  } else if (tipo === 'respuesta') {
    if (local) { UI.eslabon('sol', d.nombre, 'ok'); }
    else {
      const r = d.resultado;
      UI.eslabon('sol', d.nombre, 'ok');
      UI.eslabon('http', `${r.status} · ${d.ms} ms`, 'ok');
      UI.ultimo('http', `${UI.hora()} · HTTP ${r.status} · ${d.nombre} (id ${r.id_comando}, código ${r.codigo}) · ${d.ms} ms · notificados ${r.datos?.clientes_notificados ?? '—'}`);
      UI.log(`← HTTP ${r.status} ${d.nombre} en ${d.ms} ms (acuse del backend)`, 'ok');
    }
  } else if (tipo === 'tardia') {
    const r = d.resultado;
    if (r && !local) UI.ultimo('http', `${UI.hora()} · HTTP ${r.status} · ${d.nombre} (código ${r.codigo}) · ${d.ms} ms · tardía: no reactiva nada`);
    UI.log(`Respuesta tardía de ${d.nombre}${r ? ` (HTTP ${r.status ?? 'local'})` : ''} ignorada: llegó después de DETENER${local ? '' : '; se confirma DETENER'}`, 'aviso');
  } else if (tipo === 'error') {
    UI.eslabon('http', d.status ? `HTTP ${d.status}` : 'ERROR', 'error');
    UI.ultimo('http', `${UI.hora()} · ${d.nombre ?? 'control'} · ${d.mensaje}`);
    UI.log(`ERROR${d.nombre ? ` en ${d.nombre}` : ''}: ${d.mensaje}. Control desarmado; toca la habilitación para reconocer.`, 'error');
    UI.ayuda(`${d.mensaje}. Toca «Reconocer error» y vuelve a armar en neutral.`, true);
    S.hab = false;
  } else if (tipo === 'desarmado') {
    UI.log(`Desarmado: ${d.motivo}`, 'aviso');
  }
  refrescarEstado();
}

// ---------------- estado visible ----------------
function refrescarEstado() {
  const e = ctl.estado();
  let nombre, detalle = '';
  if (e.error) nombre = 'ERROR';
  else if (!sensores.activo() && !e.boton && !e.enviando) nombre = 'DESARMADO';
  else if (S.modo === 'local') { nombre = 'LOCAL'; if (e.armado) detalle = 'habilitado'; }
  else if (e.enviando) nombre = 'ENVIANDO';
  else if (e.armado) nombre = 'ARMADO';
  else nombre = 'DESARMADO';
  UI.estado(nombre, detalle);
  const motivo = e.error ? null : puedeArmar();
  UI.habilitacion({
    presionado: e.armado,
    habilitado: !!e.error || !motivo || S.hab,
    sub: e.error ? 'toca para reconocer el error' : e.armado ? 'armado · suelta para detener' : (motivo || 'listo · mantén presionado'),
  });
  $('.hab-titulo').textContent = e.error ? 'Reconocer error' : 'Mantén para mover';
  $('#b-calibrar').disabled = !sensores.activo();
  $('#b-sensores').textContent = sensores.activo() ? (sensores.fuente() === 'simulada' ? 'Detener simulación' : 'Desactivar sensores') : 'Activar sensores';
  $('#b-sensores').classList.toggle('activo', sensores.activo());
  $('#s-iniciar').textContent = sensores.fuente() === 'simulada' ? 'Detener simulación' : 'Usar simulación';
}

function puedeArmar() {
  if (!sensores.activo()) return 'activa los sensores';
  if (!S.calibracion) return 'calibra la neutral';
  if (sensores.fuente() === 'sensor' && anguloPantalla() !== 0) return 'usa el teléfono en vertical';
  if (!sensores.fresca('orientacion', CONFIG.SENSORES.DATO_VIEJO_MS)) return 'sin datos recientes';
  if (S.modo === 'aws') {
    if (!token()) return 'inicia sesión';
    if (!S.catalogo) return 'catálogo sin cargar';
    if (S.wsEstado !== 'abierto') return 'WSS no conectado';
  }
  return null;
}

// ---------------- sensores ----------------
sensores.alOrientacion((o) => {
  if (S.calibrando) S.calibrando.muestras.push(o);
  if (!S.recibioDatos && OE.muestraValida(o)) {
    S.recibioDatos = true;
    UI.log(`Primeras lecturas: α ${o.alpha?.toFixed?.(1) ?? 'null'}° β ${o.beta.toFixed(1)}° γ ${o.gamma.toFixed(1)}° (${o.fuente})`, 'ok');
  }
  const vertical = o.fuente === 'simulada' || anguloPantalla() === 0;
  const valida = OE.muestraValida(o) && vertical;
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
  if (r.descartada) UI.log(`Movimiento brusco descartado: ${r.descartada}`, '');
  if (r.gesto) {
    S.ultimaSacudida = { gesto: r.gesto, t: m.t };
    UI.log(`Sacudida reconocida: ${UI.nombreGesto(r.gesto)} → ${CONFIG.GESTOS[r.gesto]}`, 'ok');
    ctl.sacudida(r.gesto, m.t);
  }
  pedirDibujo();
});

async function alternarSensores() {
  if (sensores.activo()) { apagarSensores(sensores.fuente() === 'simulada' ? 'Simulación detenida' : 'Sensores desactivados'); return; }
  const r = await sensores.activar();          // pide permisos dentro del clic (iOS)
  if (!r.ok) {
    UI.indicador('sensores', 'error', 'no disponibles');
    UI.ayuda(`${r.motivo}. En escritorio usa la simulación local (pestaña Sensores).`, true);
    UI.log(`Sensores: ${r.motivo}`, 'error');
    $('#simulador').hidden = false;
    return;
  }
  S.recibioDatos = false;
  UI.indicador('sensores', 'espera', 'esperando datos');
  UI.log('Sensores activados: deviceorientation + devicemotion registrados', 'ok');
  UI.ayuda('Pon el teléfono en una posición cómoda y toca «Calibrar neutral».');
  setTimeout(() => {
    if (sensores.activo() && sensores.fuente() === 'sensor' && !S.recibioDatos) {
      apagarSensores('El dispositivo no entrega orientación (sin giroscopio o valores null)');
      UI.indicador('sensores', 'error', 'sin datos');
      UI.ayuda('Este dispositivo no entrega datos de orientación. Usa la simulación local (pestaña Sensores).', true);
      $('#simulador').hidden = false;
    }
  }, CONFIG.SENSORES.SIN_DATOS_MS);
  refrescarEstado();
}

function apagarSensores(motivo) {
  S.hab = false;
  ctl.desarmar(motivo);
  detenerSimulacion();
  sensores.desactivar();
  S.calibracion = null; S.rel = null; S.av = null; S.sacudidas = false; S.sac = SE.estadoInicial(); S.sacOcupada = false;
  S.interp = { gesto: 'NEUTRAL', ejes: {} };
  UI.indicador('sensores', 'off', 'apagados');
  UI.diag('neutral', 'sin calibrar'); UI.diag('sacudida', 'sin calibrar');
  UI.log(motivo, 'aviso');
  pedirDibujo(); refrescarEstado();
}

async function calibrarNeutral() {
  if (!sensores.activo() || S.calibrando) return;
  S.hab = false; ctl.desarmar('Calibrando');
  S.calibrando = { muestras: [], pares: [] };
  UI.ayuda('Calibrando… mantén el teléfono quieto.');
  const limite = ahora() + 2500;
  while (S.calibrando.muestras.length < CONFIG.SENSORES.MUESTRAS_CALIBRACION && ahora() < limite) {
    await new Promise((r) => setTimeout(r, 50));
  }
  const { muestras, pares } = S.calibrando;
  S.calibrando = null;
  const r = OE.calibrar(muestras, CONFIG.SENSORES);
  if (!r.ok) { UI.ayuda(`No se calibró: ${r.motivo}. Intenta de nuevo.`, true); UI.log(`Calibración rechazada: ${r.motivo}`, 'error'); return; }
  S.calibracion = r.calibracion; S.rel = null; S.interp = { gesto: 'NEUTRAL', ejes: {} }; S.sac = SE.estadoInicial();
  const c = r.calibracion;
  const lineal = pares.some(([m]) => m?.acc);
  const g = SE.validarGravedad(pares, CONFIG.SACUDIDA);
  S.gravedad = { fiable: g.fiable, signo: g.fiable ? g.signo : 1 };
  S.sacudidas = lineal || g.fiable;
  UI.diag('neutral', `α ${c.alpha === null ? 'sin brújula' : `${c.alpha.toFixed(1)}°`} · β ${c.beta.toFixed(1)}° · γ ${c.gamma.toFixed(1)}°`);
  UI.diag('sacudida', S.sacudidas
    ? `${lineal ? 'acceleration lineal' : 'gravedad estimada validada'}${S.gravedad.signo === -1 ? ' · ejes invertidos corregidos' : ''}`
    : `deshabilitadas (${g.motivo || 'sin datos'})`);
  UI.log(`Neutral calibrada (desvío ${c.desvio.toFixed(1)}°); sacudidas ${S.sacudidas ? 'habilitadas' : 'DESHABILITADAS'}${c.alpha === null ? '; sin alpha: giro de cabina deshabilitado' : ''}`, 'ok');
  UI.ayuda(S.modo === 'local'
    ? 'Listo. Modo LOCAL: inclina y mira el gesto; nada se envía a AWS.'
    : 'Listo. Mantén presionado «Mantén para mover» para enviar a AWS.');
  refrescarEstado();
}

// ---------------- simulación de escritorio (solo local) ----------------
const simValor = (id) => Number($(`#s-${id}`).value);
function iniciarSimulacion() {
  if (S.modo !== 'local') cambiarModo('local');
  if (sensores.activo()) apagarSensores('Se cambia a simulación');
  sensores.iniciarSimulacion();
  S.recibioDatos = false;
  let sacudida = null;
  S.simulacion = { sacudir: (signo) => { sacudida = { signo, t0: ahora() }; } };
  S.simulacion.timer = setInterval(() => {
    const alpha = ((simValor('alpha') % 360) + 360) % 360, beta = simValor('beta'), gamma = simValor('gamma');
    sensores.inyectar('orientacion', { alpha, beta, gamma, absoluta: false });
    const up = SE.vectorArriba(beta, gamma);
    let a = (Math.random() - 0.5) * 0.4;
    if (sacudida) {
      const dt = ahora() - sacudida.t0;
      a = dt < 140 ? 8 * sacudida.signo : dt < 280 ? -6 * sacudida.signo : 0;
      if (dt >= 400) sacudida = null;
    }
    sensores.inyectar('movimiento', {
      acc: { x: up.x * a, y: up.y * a, z: up.z * a },
      accG: { x: up.x * (9.81 + a), y: up.y * (9.81 + a), z: up.z * (9.81 + a) },
      rot: null, intervalo: 16,
    });
  }, 16);
  UI.indicador('sensores', 'sim', 'SIMULADOS');
  UI.diag('fuente', 'SIMULACIÓN LOCAL');
  UI.log('Simulación local iniciada: las muestras son sintéticas y nunca se envían a AWS', 'aviso');
  UI.ayuda('Simulación local: mueve los deslizadores, calibra y mantén la habilitación.');
  refrescarEstado();
}
function detenerSimulacion() {
  if (!S.simulacion) return;
  clearInterval(S.simulacion.timer); S.simulacion = null;
  UI.diag('fuente', '—');
}

// ---------------- habilitación mantenida y DETENER ----------------
const hab = $('#b-hab');
function presionarHab(e) {
  e?.preventDefault?.();
  if (ctl.estado().error) {
    ctl.reconocerError();
    UI.log('Error reconocido por el usuario. Rearme manual requerido.', 'aviso');
    UI.ayuda('Error reconocido. Regresa a neutral y vuelve a mantener presionado.');
    return;
  }
  const motivo = puedeArmar();
  if (motivo) { UI.ayuda(`No se puede armar: ${motivo}.`, true); return; }
  const r = ctl.armar();
  if (!r.ok) { UI.ayuda(r.motivo, true); return; }
  S.hab = true;
  if (e?.pointerId !== undefined) { try { hab.setPointerCapture(e.pointerId); } catch { /* nada */ } }
  UI.log(`Habilitación ARMADA (${S.modo === 'local' ? 'local' : 'AWS'})`, 'ok');
  UI.ayuda('Armado: inclina, rota o sacude. Suelta para detener.');
  refrescarEstado();
}
function soltarHab(motivo = 'Se soltó la habilitación') {
  if (!S.hab) return;
  S.hab = false;
  ctl.desarmar(motivo);
  UI.ayuda('Desarmado. Vuelve a neutral para rearmar.');
  refrescarEstado();
}
hab.addEventListener('pointerdown', presionarHab);
hab.addEventListener('pointerup', () => soltarHab());
hab.addEventListener('pointercancel', () => soltarHab('Habilitación cancelada por el navegador'));
hab.addEventListener('lostpointercapture', () => soltarHab());
hab.addEventListener('contextmenu', (e) => e.preventDefault());
hab.addEventListener('keydown', (e) => { if ((e.key === 'Enter' || e.key === ' ') && !e.repeat) { e.preventDefault(); presionarHab(); } });
hab.addEventListener('keyup', (e) => { if (e.key === 'Enter' || e.key === ' ') soltarHab(); });
hab.addEventListener('blur', () => soltarHab('La habilitación perdió el foco'));

function detener(motivo = 'Botón DETENER') {
  S.hab = false;
  ctl.detenerTodo(motivo);
  UI.ayuda('DETENER enviado. Vuelve a neutral y mantén para rearmar.');
}
const stop = $('#b-stop');
stop.addEventListener('pointerdown', (e) => { e.preventDefault(); detener(); });
stop.addEventListener('click', (e) => { if (e.detail === 0) detener(); });      // teclado (Enter / Espacio)
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); detener('Tecla Escape'); } });

// ---------------- botones de mecanismos ----------------
const mec = $('#mecanismos');
mec.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('[data-comando]');
  if (!b) return;
  e.preventDefault();
  if (S.modo === 'aws') {
    const falta = !token() ? 'inicia sesión' : !S.catalogo ? 'catálogo sin cargar' : S.wsEstado !== 'abierto' ? 'WSS no conectado' : null;
    if (falta) { UI.ayuda(`No se puede enviar: ${falta}.`, true); return; }
  }
  const r = ctl.pulsarBoton(b.dataset.comando, b.dataset.tipo);
  if (!r.ok) { UI.ayuda(r.motivo, true); return; }
  if (b.dataset.tipo === 'mantener') {
    b.classList.add('presionado');
    try { b.setPointerCapture(e.pointerId); } catch { /* nada */ }
    const fin = () => { b.classList.remove('presionado'); ctl.soltarBoton(); b.removeEventListener('pointerup', fin); b.removeEventListener('pointercancel', fin); b.removeEventListener('lostpointercapture', fin); };
    b.addEventListener('pointerup', fin); b.addEventListener('pointercancel', fin); b.addEventListener('lostpointercapture', fin);
  }
});
mec.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------- modo ----------------
function cambiarModo(m) {
  if (m === S.modo) return;
  if (m === 'aws') {
    if (sensores.fuente() === 'simulada') { UI.ayuda('La simulación de escritorio es solo local: no se envía a AWS.', true); return; }
    if (!token()) { UI.ayuda('Para enviar a AWS inicia sesión o pide una prueba de invitado.', true); UI.pestana('cuenta'); return; }
    if (!S.catalogo) { UI.ayuda('Aún no se carga el catálogo de la unidad.', true); return; }
    if (S.wsEstado !== 'abierto') { UI.ayuda('Conecta el WSS antes de enviar (Cuenta › Reconectar WSS).', true); return; }
  }
  S.hab = false;
  ctl.desarmar('Cambio de modo');
  ctl.usarAdaptador(m === 'aws'
    ? crearAdaptadorRest({ post: api.post, rutaMovimientos: rutas.movimientos, idVehiculo: S.vehiculo, catalogo: S.catalogo, origen: CONFIG.ORIGEN })
    : adaptadorLocal);
  S.modo = m;
  UI.modo(m);
  UI.log(m === 'aws' ? `Modo AWS: los comandos van a ${api.base} (vehículo #${S.vehiculo})` : 'Modo LOCAL: se interpreta pero no se envía', 'aviso');
  UI.ayuda(m === 'aws' ? 'Modo AWS. Mantén la habilitación para enviar.' : 'Modo LOCAL: nada sale a la red.');
  refrescarEstado();
}
document.querySelectorAll('[data-modo]').forEach((b) => b.addEventListener('click', () => cambiarModo(b.dataset.modo)));

// ---------------- sesión, vehículo, catálogo ----------------
function leerSesion() {
  try { const s = JSON.parse(sessionStorage.getItem(CLAVE_SESION) || 'null'); return s && s.token && s.expira > Date.now() ? s : null; } catch { return null; }
}
function token() { return S.sesion && S.sesion.expira > Date.now() ? S.sesion.token : null; }

async function abrirSesion(s) {
  S.sesion = s;
  try { sessionStorage.setItem(CLAVE_SESION, JSON.stringify(s)); } catch { /* sin almacenamiento */ }
  UI.sesion(s);
  UI.log(`Sesión iniciada: ${s.usuario?.rol || '—'}`, 'ok');
  await cargarVehiculos();
}

async function entrar(e) {
  e.preventDefault();
  const msg = $('#login-msg');
  msg.textContent = 'Validando…';
  try {
    const r = await api.post(rutas.login(), { correo: $('#i-correo').value.trim(), password: $('#i-pass').value }, { sinSesion: true });
    $('#i-pass').value = '';
    msg.textContent = '';
    await abrirSesion({ token: r.datos.token, expira: Date.now() + r.datos.expira_en_s * 1000, usuario: r.datos.usuario });
  } catch (err) { msg.textContent = err.message; UI.log(`Login: ${err.message}`, 'error'); }
}

async function pedirInvitado() {
  const msg = $('#login-msg');
  msg.textContent = 'Reservando unidad de exhibición…';
  try {
    const r = await api.post(rutas.prueba(), { id_modelo: CONFIG.ID_MODELO_PRUEBA }, { sinSesion: true });
    msg.textContent = '';
    await abrirSesion({ token: r.datos.token, expira: Date.now() + r.datos.expira_en_s * 1000, usuario: { nombre: 'Invitado', rol: 'INVITADO' }, idVehiculo: r.datos.id_vehiculo });
  } catch (err) { msg.textContent = err.message; UI.log(`Prueba de invitado: ${err.message}`, 'error'); }
}

async function cargarVehiculos() {
  try {
    const r = await api.get(rutas.vehiculos());
    const lista = Array.isArray(r.datos) ? r.datos.filter((v) => Number.isInteger(v?.id_vehiculo)) : [];
    if (!lista.length) { UI.texto('#s-catalogo', 'Tu cuenta no tiene vehículos asignados.'); return; }
    const preferido = lista.some((v) => v.id_vehiculo === S.sesion?.idVehiculo) ? S.sesion.idVehiculo : lista[0].id_vehiculo;
    UI.vehiculos(lista, preferido);
    await elegirVehiculo(preferido);
  } catch (err) { UI.texto('#s-catalogo', `No se pudieron cargar los vehículos: ${err.message}`); UI.log(`GET /vehiculos: ${err.message}`, 'error'); }
}

async function elegirVehiculo(id) {
  if (S.modo === 'aws') cambiarModo('local');
  S.vehiculo = Number(id); S.catalogo = null;
  UI.texto('#s-catalogo', 'Cargando catálogo…');
  try {
    const r = await api.get(rutas.comandos(S.vehiculo));
    S.catalogo = indexarCatalogo(r.datos);
    const usados = [...new Set([...Object.values(CONFIG.GESTOS), ...CONFIG.BOTONES.map((b) => b.nombre)])];
    const faltan = usados.filter((n) => !S.catalogo.has(n));
    const gestos = ['AVANZAR', 'RETROCEDER', 'GIRAR_IZQUIERDA', 'GIRAR_DERECHA', 'ROTAR_IZQUIERDA', 'ROTAR_DERECHA', 'SUBIR_BRAZO', 'BAJAR_BRAZO', 'DETENER']
      .map((n) => (S.catalogo.has(n) ? `${n}=${S.catalogo.get(n).codigo}` : `${n}=✗`)).join(' · ');
    UI.texto('#s-catalogo', `${S.catalogo.size} comandos activos. ${gestos}${faltan.length ? ` · FALTAN: ${faltan.join(', ')}` : ''}`);
    UI.log(`Catálogo del vehículo #${S.vehiculo}: ${S.catalogo.size} comandos${faltan.length ? `; faltan ${faltan.join(', ')}` : ''}`, faltan.length ? 'aviso' : 'ok');
    UI.botonesMecanismos(CONFIG.BOTONES, S.catalogo);
    conectarWs();
  } catch (err) { UI.texto('#s-catalogo', `Catálogo no disponible: ${err.message}`); UI.log(`GET /comandos: ${err.message}`, 'error'); }
  refrescarEstado();
}

function cerrarSesionLocal(motivo) {
  if (!S.sesion) return;
  if (S.modo === 'aws') { S.hab = false; ctl.desarmar(motivo); ctl.usarAdaptador(adaptadorLocal); S.modo = 'local'; UI.modo('local'); }
  ws?.desconectar(); ws = null;
  S.sesion = null; S.catalogo = null; S.vehiculo = null; S.wsEstado = 'cerrado';
  try { sessionStorage.removeItem(CLAVE_SESION); } catch { /* nada */ }
  UI.sesion(null);
  UI.indicador('wss', 'off', 'cerrado');
  UI.botonesMecanismos(CONFIG.BOTONES, null);
  UI.log(motivo, 'aviso');
  refrescarEstado();
}

async function salir() {
  const invitado = S.sesion?.usuario?.rol === 'INVITADO';
  try { if (invitado) await api.del(rutas.prueba()); else await api.post(rutas.logout()); } catch { /* se cierra igual en el navegador */ }
  cerrarSesionLocal(invitado ? 'Prueba de invitado terminada' : 'Sesión cerrada');
}

// ---------------- WSS ----------------
function conectarWs() {
  ws?.desconectar();
  ws = crearClienteWs({
    url: () => rutas.ws(api.base, S.vehiculo, token()), idVehiculo: S.vehiculo,
    alEvento, alEstado: alEstadoWs, opciones: CONFIG.WS,
  });
  ws.conectar();
}

function alEstadoWs(e, detalle) {
  S.wsEstado = e;
  const mapa = { abierto: ['ok', 'abierto'], conectando: ['espera', 'conectando'], reconectando: ['espera', 'reconectando'], fallido: ['error', 'fallido'], cerrado: ['off', 'cerrado'] };
  UI.indicador('wss', ...mapa[e]);
  UI.log(`WSS ${e}${detalle ? `: ${detalle}` : ''}`, e === 'abierto' ? 'ok' : e === 'fallido' ? 'error' : 'aviso');
  if (e !== 'abierto' && S.modo === 'aws') {
    const st = ctl.estado();
    if (st.armado || st.boton || S.hab) {
      S.hab = false;
      ctl.fallarExterno(`WSS ${e}: control desarmado, se pidió DETENER por REST`);
    }
  }
  refrescarEstado();
}

function alEvento(ev) {
  const partes = [ev.evento];
  if (ev.comando) partes.push(ev.comando);
  if (ev.codigo !== undefined && ev.codigo !== null) partes.push(`código ${ev.codigo}`);
  if (ev.origen) partes.push(ev.origen);
  if (ev.modo) partes.push(ev.modo);
  if (ev.detalle) partes.push(ev.detalle);
  const hora = ev.timestamp ? new Date(ev.timestamp).toLocaleTimeString('es-MX', { hour12: false }) : UI.hora();
  UI.ultimo('wss', `${hora} · ${partes.join(' · ')}`);
  UI.log(`WSS ← ${partes.join(' · ')}`, 'wss');
  if (ev.evento === 'movimiento') {
    const u = S.ultimaSol;
    if (u && !u.wss && u.id_comando === ev.id_comando && ahora() - u.t < 5000) {
      u.wss = true;
      UI.eslabon('wss', `${ev.comando} ✓`, 'ok');
      UI.log(`Correlación: solicitud #${u.id} ${u.nombre} ↔ evento WSS (${Math.round(ahora() - u.t)} ms después de solicitar)`, 'ok');
    } else if (!(u && u.wss && u.id_comando === ev.id_comando)) {
      UI.eslabon('wss', `${ev.comando} · otro`, '');     // evento de otro cliente (CONTROL, Postman…)
    }
  } else if (ev.evento === 'error') {
    UI.eslabon('wss', 'error', 'error');
  } else if (ev.evento === 'acceso_revocado' || ev.evento === 'prueba_finalizada') {
    cerrarSesionLocal(`Acceso terminado por el servidor: ${ev.detalle || ev.motivo || ev.evento}`);
  }
}

// ---------------- salud de API y RDS ----------------
async function revisarSalud() {
  let apiOk = false;
  try {
    const r = await api.get(rutas.salud(), { sinSesion: true, limite: 6000 });
    apiOk = true;
    UI.indicador('api', 'ok', `${r.datos?.api ?? 'disponible'}`);
  } catch (e) { UI.indicador('api', 'error', e.status ? `HTTP ${e.status}` : 'sin respuesta'); }
  if (!apiOk) { UI.indicador('rds', 'espera', 'Sin verificar'); return; }
  try {
    const r = await api.get(rutas.saludRds(), { sinSesion: true, limite: 6000 });
    UI.indicador('rds', 'ok', `${r.datos?.latencia_ms ?? '?'} ms`);
  } catch (e) { UI.indicador('rds', 'error', e.status === 503 ? 'no disponible' : 'Sin verificar'); }
}

// ---------------- vigilancia: datos obsoletos, pantalla, visibilidad ----------------
setInterval(() => {
  if (sensores.activo() && S.recibioDatos) {
    const fresca = sensores.fresca('orientacion', CONFIG.SENSORES.DATO_VIEJO_MS);
    if (!fresca && S.calibracion && ctl.estado().armado) {
      ctl.actualizar({ t: ahora(), gesto: 'INVALIDO', valido: false });
      UI.log('Lecturas obsoletas (> 500 ms): control desarmado', 'error');
      S.hab = false;
    }
    if (sensores.fuente() === 'sensor') UI.indicador('sensores', fresca ? 'ok' : 'espera', fresca ? 'activos' : 'sin datos recientes');
    if (!sensores.fresca('movimiento', CONFIG.SENSORES.DATO_VIEJO_MS)) { S.sacOcupada = false; S.av = null; }
  }
  if (S.sesion) {
    const s = Math.max(0, Math.round((S.sesion.expira - Date.now()) / 1000));
    UI.texto('#s-vence', s > 3600 ? `en ${Math.round(s / 3600)} h` : `en ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`);
    if (s === 0) cerrarSesionLocal('La sesión expiró');
  }
}, 100);

document.addEventListener('visibilitychange', () => {
  if (document.hidden) { S.hab = false; ctl.soltarBoton(); ctl.desarmar('Pantalla oculta o cambio de aplicación'); }
});
window.addEventListener('pagehide', () => { S.hab = false; ctl.desarmar('Se cerró o recargó la página'); });
const alGirarPantalla = () => {
  const a = anguloPantalla();
  UI.diag('pantalla', a === 0 ? 'vertical ✓' : `girada ${a}° · usa vertical`);
  if (a !== 0 && sensores.fuente() === 'sensor') {
    S.hab = false; ctl.desarmar('La pantalla se giró: el modo de uso es vertical');
    UI.ayuda('Gira el teléfono a vertical: los ejes se calibraron en vertical.', true);
  }
};
screen.orientation?.addEventListener?.('change', alGirarPantalla);
window.addEventListener('orientationchange', alGirarPantalla);

// ---------------- dibujo (un cuadro por frame) ----------------
let dibujoPendiente = false;
function pedirDibujo() { if (!dibujoPendiente) { dibujoPendiente = true; requestAnimationFrame(dibujar); } }
function dibujar() {
  dibujoPendiente = false;
  const o = sensores.ultima('orientacion'), m = sensores.ultima('movimiento');
  UI.visor({ ejes: S.interp.ejes, av: S.av, umbralAv: CONFIG.SACUDIDA.UMBRAL, gesto: S.interp.gesto });
  UI.lecturas({ o, rel: S.rel, m, av: S.av, hz: S.hz, edad: o ? ahora() - o.t : null });
  const sac = S.ultimaSacudida && ahora() - S.ultimaSacudida.t < 1200;
  const g = sac ? S.ultimaSacudida.gesto : S.interp.gesto;
  UI.eslabon('gesto', !sensores.activo() ? '—' : !S.calibracion ? 'sin calibrar' : UI.nombreGesto(g),
    g === 'CONFLICTO' || g === 'INVALIDO' ? 'error' : (sac || (g !== 'NEUTRAL' && S.calibracion)) ? 'ok' : '');
  refrescarEstado();
}

// ---------------- pestañas ----------------
const ancho = matchMedia('(min-width: 900px)');
let pestanaActual = ancho.matches ? 'sensores' : 'control';
function irA(nombre) {
  pestanaActual = ancho.matches && nombre === 'control' ? 'sensores' : nombre;
  UI.pestana(pestanaActual);
}
document.querySelectorAll('[role="tab"]').forEach((t) => {
  t.addEventListener('click', () => irA(t.dataset.pestana));
  t.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const tabs = [...document.querySelectorAll('[role="tab"]')].filter((x) => x.offsetParent !== null);
    const i = tabs.indexOf(t) + (e.key === 'ArrowRight' ? 1 : -1);
    const sig = tabs[(i + tabs.length) % tabs.length];
    irA(sig.dataset.pestana); sig.focus();
  });
});
ancho.addEventListener('change', () => irA(pestanaActual));

// ---------------- arranque ----------------
function navegador() {
  const ua = navigator.userAgent;
  const so = /iPhone|iPad/.test(ua) ? 'iOS' : /Android/.test(ua) ? 'Android' : /Windows/.test(ua) ? 'Windows' : /Mac OS/.test(ua) ? 'macOS' : 'otro';
  const nav = /EdgA?\/(\d+)/.exec(ua) ? `Edge ${RegExp.$1}` : /CriOS\/(\d+)|Chrome\/(\d+)/.exec(ua) ? `Chrome ${RegExp.$1 || RegExp.$2}`
    : /FxiOS\/(\d+)|Firefox\/(\d+)/.exec(ua) ? `Firefox ${RegExp.$1 || RegExp.$2}` : /Version\/(\d+).*Safari/.exec(ua) ? `Safari ${RegExp.$1}` : 'navegador';
  return `${so} · ${nav}`;
}

function iniciar() {
  irA(pestanaActual);
  UI.modo('local');
  UI.botonesMecanismos(CONFIG.BOTONES, null);
  const d = disponibilidad();
  UI.diag('contexto', `HTTPS ${d.seguro ? 'sí' : 'NO'} · orientación ${d.orientacion ? 'sí' : 'no'} · movimiento ${d.movimiento ? 'sí' : 'no'} · permiso ${d.requierePermiso ? 'se pide al activar' : 'no requerido'}`);
  UI.diag('navegador', navegador());
  UI.diag('fuente', '—');
  alGirarPantalla();
  const O = CONFIG.ORIENTACION, X = CONFIG.SACUDIDA;
  UI.texto('#d-umbrales', `Zona muerta: avance ${O.ZONA_AVANCE}° · orugas ${O.ZONA_ORUGAS}° · cabina ${O.ZONA_CABINA}° · histéresis ${O.HISTERESIS}° · estabilidad ${CONFIG.CONTROL.ESTABILIDAD_MS} ms. Sacudida: ${X.UMBRAL} m/s² · ventana ${X.VENTANA_MIN_MS}–${X.VENTANA_MAX_MS} ms · bloqueo ${X.BLOQUEO_MS} ms · pulso ${X.PULSO_MS} ms.`);
  UI.texto('#api-url', `${api.base} · origen ${CONFIG.ORIGEN}`);
  $('#b-swagger').href = api.base + CONFIG.SWAGGER;
  $('#simulador').hidden = !matchMedia('(pointer: fine)').matches;

  $('#b-sensores').addEventListener('click', alternarSensores);
  $('#b-calibrar').addEventListener('click', calibrarNeutral);
  $('#f-login').addEventListener('submit', entrar);
  $('#b-invitado').addEventListener('click', pedirInvitado);
  $('#b-salir').addEventListener('click', salir);
  $('#b-wss').addEventListener('click', () => { if (S.vehiculo) conectarWs(); });
  $('#s-vehiculo').addEventListener('change', (e) => elegirVehiculo(e.target.value));
  $('#b-caida').addEventListener('click', () => { if (ws) { UI.log('Prueba D: se simula la caída del WSS', 'aviso'); ws.simularCaida(); } else UI.log('No hay WSS abierto', 'aviso'); });
  $('#b-limpiar').addEventListener('click', UI.limpiarLog);
  $('#s-iniciar').addEventListener('click', () => (sensores.fuente() === 'simulada' ? apagarSensores('Simulación detenida') : iniciarSimulacion()));
  $('#s-arriba').addEventListener('click', () => S.simulacion?.sacudir(1));
  $('#s-abajo').addEventListener('click', () => S.simulacion?.sacudir(-1));
  $('#s-centro').addEventListener('click', () => { $('#s-alpha').value = 0; $('#s-beta').value = 35; $('#s-gamma').value = 0; ['alpha', 'beta', 'gamma'].forEach((k) => UI.texto(`#o-${k}`, `${$(`#s-${k}`).value}°`)); });
  ['alpha', 'beta', 'gamma'].forEach((k) => $(`#s-${k}`).addEventListener('input', (e) => UI.texto(`#o-${k}`, `${e.target.value}°`)));

  UI.log('Aplicación iniciada en modo LOCAL y DESARMADO', 'ok');
  revisarSalud();
  setInterval(revisarSalud, CONFIG.REVISAR_CADA_MS);
  if (S.sesion) { UI.sesion(S.sesion); cargarVehiculos(); }
  refrescarEstado();
}

iniciar();
