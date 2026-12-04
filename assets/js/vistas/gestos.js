// Vista GESTOS (Práctica 5.1): quinta fuente de control junto a RC, Gamepad, Joystick y Voz.
// Reutiliza los servicios de CONTROL (api.js, socket.js, sesion.js, estado/vehiculo.js): no duplica contratos.
// Fuente de control EXCLUSIVA: al elegir otro control, cambiar de vista o de vehículo se envía DETENER y se apaga la cámara.
import { CONFIG_CV, UMBRALES, TIEMPOS, MAPA_GESTOS, COMANDO_PARADA } from '../cv/config-cv.js';
import { Camara } from '../cv/camera.js';
import { RastreadorManos, CONEXIONES_MANO } from '../cv/hand-tracker.js';
import { clasificarMano, combinarManos, calcularNeutro, NEUTRO_POR_DEFECTO } from '../cv/gesture-engine.js';
import { ControladorComandos, ESTADOS } from '../cv/command-controller.js';
import { get, post, rutas } from '../servicios/api.js';
import * as socket from '../servicios/socket.js';
import * as sesion from '../servicios/sesion.js';
import { idVehiculo, alCambiarVehiculo } from '../estado/vehiculo.js';
import { alCambiarVista } from './navegacion.js';
import { $ } from '../utilidades/dom.js';

// Guía visual: imagen (assets/img/gestos, generada con las mismas manos sintéticas que validan el motor), gesto y cómo hacerlo
const GUIA = {
  izq: [
    ['IZQ_PALMA_ARRIBA', 'palma-arriba', 'Palma arriba', 'Mano izquierda abierta con los dedos hacia arriba.'],
    ['IZQ_PALMA_ABAJO', 'palma-abajo', 'Palma abajo', 'Mano izquierda abierta con los dedos hacia abajo.'],
    ['IZQ_INCLINADA_IZQUIERDA', 'inclinada-izquierda', 'Ladear a la izquierda', 'Palma abierta ladeada hacia tu izquierda (30°–85°).'],
    ['IZQ_INCLINADA_DERECHA', 'inclinada-derecha', 'Ladear a la derecha', 'Palma abierta ladeada hacia tu derecha (30°–85°).'],
    ['IZQ_INDICE_IZQUIERDA', 'indice-izquierda', 'Señalar a la izquierda', 'Solo el índice, apuntando a tu izquierda.'],
    ['IZQ_INDICE_DERECHA', 'indice-derecha', 'Señalar a la derecha', 'Solo el índice, apuntando a tu derecha.'],
  ],
  der: [
    ['DER_INDICE_ARRIBA', 'indice-arriba', 'Índice arriba', 'Solo el índice apuntando hacia arriba (con la derecha o la izquierda). No tiene que estar perfecto.'],
    ['DER_INDICE_ABAJO', 'indice-abajo', 'Índice abajo', 'Solo el índice apuntando hacia abajo (con cualquier mano).'],
    ['DER_VICTORIA', 'victoria', 'Seña V', 'Índice y medio extendidos; anular y meñique doblados.'],
    ['DER_PINZA_OK', 'pinza-ok', 'Seña OK', 'Pulgar e índice juntos; los otros tres dedos extendidos.'],
    ['DER_PULGAR_ARRIBA', 'pulgar-arriba', 'Pulgar arriba', 'Puño con el pulgar hacia arriba.'],
  ],
  alto: [
    ['AMBOS_PUNOS', 'ambos-punos', 'Dos puños', 'Cierra ambas manos: DETENER inmediato.'],
  ],
};
const CONSEJOS = [
  'Primero pulsa «Habilitar envío»: en modo local solo se simula y no llega nada al WebSocket.',
  'Puedes usar una sola mano. Puño izquierdo, o puño o palma abierta derecha = no hacer nada.',
  'Mantén el gesto ¼ de segundo. Para cambiar de movimiento, haz directamente el gesto nuevo.',
  'Si la mano sale de cuadro o el gesto no se reconoce por 0.2 s, se envía DETENER.',
  'Mover las dos manos a la vez es un conflicto: se envía DETENER.',
  'Buena luz, de frente y a 40–80 cm de la cámara. Esc o ALTO detienen siempre.',
];
const NOTAS = {
  DESARMADO: 'Inicia la cámara para interpretar gestos.',
  LOCAL: 'Modo local: los gestos se interpretan y simulan; no se envía nada.',
  ARMADO: 'Envío habilitado: cada gesto estable genera UNA solicitud HTTP.',
  ENVIANDO: 'Solicitud en curso…',
  ERROR: 'Error: el envío quedó deshabilitado. Revisa la bitácora y vuelve a habilitarlo.',
};

/**
 * Adaptador de comandos: nombre del catálogo → id_comando real → POST /vehiculos/{id}/movimientos
 * con el cliente REST de CONTROL (pedir/post). Un 200 es el ACUSE del backend, no la ejecución física.
 */
export function crearAdaptadorComandos({ idV, catalogo, alEnviar = () => {} }) {
  const porNombre = new Map(catalogo.filter((c) => c.activo !== false).map((c) => [c.nombre, c]));
  const enviar = async (nombre) => {
    const c = porNombre.get(nombre);
    if (!c) throw new Error(`${nombre} no existe o está inactivo en el catálogo`);
    const t0 = performance.now();
    alEnviar({ nombre, id_comando: c.id_comando, enviadoEn: Date.now() });
    const datos = await post(rutas.movimientos(idV),
      { id_comando: c.id_comando, origen: CONFIG_CV.ORIGEN, modo: CONFIG_CV.MODO_MOVIMIENTO });
    if (!datos || datos.id_comando !== c.id_comando) throw new Error('Respuesta de movimiento inconsistente');
    return { status: 200, datos, latenciaMs: Math.round(performance.now() - t0) };
  };
  enviar.comando = (n) => porNombre.get(n) ?? null;
  return enviar;
}

export function iniciarGestos() {
  const B = document.body;
  const el = {
    video: $('#gx-video'), capa: $('#gx-capa'), aviso: $('#gx-aviso'),
    camara: $('#gx-btn-camara'), calibrar: $('#gx-btn-calibrar'), armar: $('#gx-btn-armar'), lado: $('#gx-btn-lado'),
    alto: $('#gx-alto'), nota: $('#gx-nota'),
  };
  const s = {
    camara: new Camara({ ancho: CONFIG_CV.CAMARA.ANCHO, alto: CONFIG_CV.CAMARA.ALTO }),
    rastreador: new RastreadorManos(CONFIG_CV.MEDIAPIPE),
    catalogo: null, ultimoEnvio: null, raf: 0, simbolo: null,
    neutro: { ...NEUTRO_POR_DEFECTO }, previos: { Left: null, Right: null },
    invertir: CONFIG_CV.INVERTIR_LATERALIDAD, calibrando: null,
  };
  const activo = () => B.dataset.control === 'gestos' && B.dataset.pantalla === 'control';
  const txt = (id, t) => { $(id).textContent = t ?? '—'; };
  const horaAhora = () => new Date().toLocaleTimeString('es-MX', { hour12: false });

  function log(t, nivel = '') {
    const li = document.createElement('li');
    const h = document.createElement('time'); h.textContent = horaAhora();
    li.append(h, document.createTextNode(t)); if (nivel) li.className = nivel;
    const ol = $('#gx-consola'); ol.prepend(li);
    while (ol.children.length > 8) ol.lastElementChild.remove();
  }

  // ---------- Guía de gestos (ventana con pestañas, sin desplazamiento) ----------
  const guia = $('#gx-guia');
  let grupo = 'izq';
  const tarjeta = ([simbolo, img, titulo, como]) => {
    const art = document.createElement('article'); art.className = 'gx-tarjeta'; art.dataset.simbolo = simbolo;
    const im = document.createElement('img'); im.src = `assets/img/gestos/${img}.svg`; im.alt = `${titulo}: ${como}`; im.width = 120; im.height = 120; im.loading = 'lazy';
    const h = document.createElement('h3'); h.textContent = titulo;
    const cmd = MAPA_GESTOS[simbolo]; const real = s.catalogo?.find((c) => c.nombre === cmd);
    const chip = document.createElement('span'); chip.className = 'gx-cmd'; chip.textContent = real ? `${cmd} · #${real.codigo}` : cmd;
    if (s.catalogo && !real) { chip.classList.add('falta'); chip.title = 'No existe en el catálogo de este vehículo'; }
    const p = document.createElement('p'); p.textContent = como;
    art.append(im, h, chip, p);
    return art;
  };
  function leyenda() {
    const cuerpo = $('#gx-guia-cuerpo');
    cuerpo.dataset.grupo = grupo;
    const nodos = GUIA[grupo].map(tarjeta);
    if (grupo === 'alto') {
      const ul = document.createElement('ul'); ul.className = 'gx-consejos';
      CONSEJOS.forEach((c) => { const li = document.createElement('li'); li.textContent = c; ul.append(li); });
      nodos.push(ul);
    }
    cuerpo.replaceChildren(...nodos);
    marcarActivo();
  }
  function marcarActivo() {
    document.querySelectorAll('.gx-tarjeta').forEach((t) => t.classList.toggle('activa', t.dataset.simbolo === s.simbolo));
  }
  $('#gx-btn-guia').addEventListener('click', () => { leyenda(); guia.showModal(); });
  guia.addEventListener('click', (e) => {
    if (e.target === guia || e.target.closest('[data-cerrar-guia]')) { guia.close(); return; }
    const tab = e.target.closest('[data-grupo]'); if (!tab) return;
    grupo = tab.dataset.grupo;
    guia.querySelectorAll('[data-grupo]').forEach((b) => b.setAttribute('aria-selected', String(b === tab)));
    leyenda();
  });

  // ---------- Controlador (filtro temporal, arbitraje, estados) ----------
  const ctl = new ControladorComandos({
    mapa: MAPA_GESTOS, tiempos: TIEMPOS, parada: COMANDO_PARADA,
    alEvento: (e) => {
      if (e.tipo === 'estado') {
        txt('#gx-estado', e.estado); el.nota.textContent = NOTAS[e.estado] ?? '';
        const armado = e.estado === ESTADOS.ARMADO || e.estado === ESTADOS.ENVIANDO;
        el.armar.textContent = armado ? 'Deshabilitar envío' : e.estado === ESTADOS.ERROR ? 'Reconocer error' : 'Habilitar envío';
        el.armar.setAttribute('aria-pressed', String(armado));
        log(`Estado → ${e.estado}${e.motivo ? ` (${e.motivo})` : ''}`, e.estado === 'ERROR' ? 'error' : '');
      } else if (e.tipo === 'simulado') {
        txt('#gx-cmd', e.comando); txt('#gx-http', 'LOCAL · SIN ENVÍO'); txt('#gx-hora', horaAhora().slice(0, 5));
        log(`Simulado: ${e.comando}${e.motivo ? ` · ${e.motivo}` : ''}`);
      } else if (e.tipo === 'solicitud') {
        txt('#gx-cmd', e.comando); txt('#gx-http', 'HTTP …');
        log(`POST ${e.comando}${e.motivo ? ` · ${e.motivo}` : ''}`, e.prioritario ? 'aviso' : '');
      } else if (e.tipo === 'aceptado') {
        const r = e.respuesta;
        txt('#gx-http', `HTTP ${r?.status ?? '?'} · ${r?.latenciaMs ?? '?'} MS`); txt('#gx-hora', horaAhora().slice(0, 5));
        log(`Aceptado ${e.comando} (código ${r?.datos?.codigo ?? '?'}, notificados ${r?.datos?.clientes_notificados ?? '?'}): acuse, no ejecución física`, 'ok');
      } else if (e.tipo === 'error') {
        txt('#gx-http', e.error?.status ? `HTTP ${e.error.status}` : 'SIN RESPUESTA');
        log(`Error ${e.comando}: ${e.error?.message ?? e.error}${e.motivo ? ` · ${e.motivo}` : ''}`, 'error');
      } else if (e.tipo === 'ignorado_tardio') {
        log(`Respuesta tardía de ${e.comando} ignorada`, 'aviso');
      }
    },
  });

  // ---------- Catálogo del vehículo elegido (mismo selector que CONTROL) ----------
  async function cargarCatalogo() {
    s.catalogo = null; ctl.enviar = null;
    const idV = idVehiculo(); if (!idV || !sesion.token()) { leyenda(); return; }
    try {
      s.catalogo = await get(rutas.comandos(idV));
      ctl.enviar = crearAdaptadorComandos({ idV, catalogo: s.catalogo, alEnviar: (u) => { s.ultimoEnvio = u; } });
      const faltan = Object.values(MAPA_GESTOS).filter((n) => !s.catalogo.some((c) => c.nombre === n));
      log(`Catálogo del vehículo #${idV}: ${s.catalogo.length} comandos`, 'ok');
      if (faltan.length) log(`Sin comando en el catálogo: ${faltan.join(', ')}`, 'aviso');
    } catch (err) { log(`Catálogo: ${err.message}`, 'error'); }
    leyenda();
  }

  // ---------- Cámara y ciclo de inferencia ----------
  async function encender() {
    el.camara.disabled = true;
    try {
      if (!s.rastreador.detector) {
        txt('#gx-cmd', 'CARGANDO MODELO');
        const d = await s.rastreador.cargar();
        log(`Hand Landmarker ${CONFIG_CV.MEDIAPIPE.VERSION} listo (${d}, 2 manos)`, 'ok');
      }
      const { ancho, alto } = await s.camara.iniciar(el.video);
      el.capa.width = ancho; el.capa.height = alto;
      el.video.classList.toggle('espejo', CONFIG_CV.CAMARA.ESPEJO);
      el.aviso.hidden = true; el.camara.textContent = 'Cerrar cámara'; el.calibrar.disabled = false;
      s.rastreador.reiniciarSecuencia();
      if (!s.catalogo) await cargarCatalogo();
      ctl.iniciar();
      txt('#gx-cmd', 'LISTO');
      s.raf = requestAnimationFrame(ciclo);
    } catch (err) {
      log(`Cámara/modelo: ${err.name === 'NotAllowedError' ? 'permiso denegado' : err.message}`, 'error');
      s.camara.detener(el.video);
      txt('#gx-cmd', '—');
    } finally { el.camara.disabled = false; }
  }

  function apagar(motivo = 'cámara cerrada') {
    cancelAnimationFrame(s.raf); s.raf = 0;
    if (ctl.estado !== ESTADOS.DESARMADO) ctl.apagar(motivo);
    s.camara.detener(el.video);
    el.capa.getContext('2d').clearRect(0, 0, el.capa.width, el.capa.height);
    el.aviso.hidden = false; el.camara.textContent = 'Iniciar cámara'; el.calibrar.disabled = true;
    s.previos = { Left: null, Right: null };
  }

  function ciclo() {
    s.raf = requestAnimationFrame(ciclo);
    const r = s.rastreador.detectar(el.video);
    if (!r) return;
    const aspecto = el.video.videoWidth / el.video.videoHeight || 1;
    const manos = r.manos.map((m) => {
      const lado = m.etiqueta === 'Left' || m.etiqueta === 'Right'
        ? (s.invertir ? (m.etiqueta === 'Left' ? 'Right' : 'Left') : m.etiqueta) : '?';
      return { ...m, lado };
    });
    const duplicada = manos.length === 2 && manos[0].lado === manos[1].lado;
    const porLado = {};
    for (const m of manos) {
      const lado = duplicada ? '?' : m.lado;
      m.res = clasificarMano(m.landmarks, lado, { umbrales: UMBRALES, neutro: s.neutro, aspecto, espejo: CONFIG_CV.CAMARA.ESPEJO, previo: s.previos[lado] ?? null });
      m.gesto = m.res.gesto;
      if (lado === 'Left' || lado === 'Right') porLado[lado] = m.res;
    }
    s.previos = { Left: porLado.Left?.gesto ?? null, Right: porLado.Right?.gesto ?? null };
    dibujar(manos);

    const comb = duplicada ? { simbolo: 'AMBIGUO', tipo: 'perdida' } : combinarManos(porLado.Left, porLado.Right);
    ctl.actualizar(comb, r.marca);
    const t = (x) => (x ? `${x.gesto} · ${x.score.toFixed(2)}` : 'no detectada');
    txt('#gx-izq', t(porLado.Left)); txt('#gx-der', t(porLado.Right)); txt('#gx-simbolo', comb.simbolo);
    $('#gx-barra').style.width = `${Math.round(ctl.progreso(r.marca) * 100)}%`;
    if (comb.simbolo !== s.simbolo) { s.simbolo = comb.simbolo; marcarActivo(); }

    if (s.calibrando && porLado.Left?.metricas && !!['PALMA_ARRIBA', 'INCLINADA_IZQUIERDA', 'INCLINADA_DERECHA'].includes(porLado.Left.gesto)) {
      s.calibrando.push(porLado.Left.metricas);
      if (s.calibrando.length >= 20) {
        s.neutro = calcularNeutro(s.calibrando); s.calibrando = null; el.calibrar.textContent = 'Calibrar neutro';
        log(`Neutro: inclinación ${s.neutro.inclinacion.toFixed(1)}°, cabeceo ${s.neutro.cabeceo.toFixed(2)}`, 'ok');
      }
    }
  }

  /** 21 puntos + conexiones por mano; coordenadas espejadas a mano para que el texto no quede invertido. */
  function dibujar(manos) {
    const c = el.capa, ctx = c.getContext('2d'), W = c.width, H = c.height, esp = CONFIG_CV.CAMARA.ESPEJO;
    ctx.clearRect(0, 0, W, H);
    const px = (p) => [(esp ? 1 - p.x : p.x) * W, p.y * H];
    const k = Math.max(1, W / 640);
    for (const m of manos) {
      const color = m.lado === 'Left' ? '#5B86FF' : m.lado === 'Right' ? '#EEF0F4' : '#9AA1AD';
      ctx.strokeStyle = color; ctx.lineWidth = 2.5 * k; ctx.beginPath();
      for (const [a, b] of CONEXIONES_MANO) { const [x1, y1] = px(m.landmarks[a]); const [x2, y2] = px(m.landmarks[b]); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); }
      ctx.stroke();
      m.landmarks.forEach((p, i) => { const [x, y] = px(p); ctx.fillStyle = i === 0 || i === 9 ? '#A9C1FF' : color; ctx.beginPath(); ctx.arc(x, y, (i === 0 ? 5 : 3.5) * k, 0, Math.PI * 2); ctx.fill(); });
      const [wx, wy] = px(m.landmarks[0]);
      const t = `${m.lado === 'Left' ? 'IZQ' : m.lado === 'Right' ? 'DER' : '?'} · ${m.gesto}`;
      ctx.font = `700 ${13 * k}px Orbitron, system-ui, sans-serif`; ctx.textAlign = 'center';
      const w = ctx.measureText(t).width + 14 * k;
      ctx.fillStyle = 'rgba(5,7,12,.82)'; ctx.fillRect(wx - w / 2, wy + 10 * k, w, 22 * k);
      ctx.fillStyle = color; ctx.fillText(t, wx, wy + 26 * k);
    }
  }

  // ---------- Botones y teclado ----------
  function detenerManual() {
    const armado = ctl.puedeEnviar;
    ctl.detener('botón ALTO');
    if (armado) ctl.desarmar('ALTO manual: rearme requerido');
  }
  el.alto.addEventListener('click', detenerManual);
  document.addEventListener('keydown', (e) => { if (activo() && e.key === 'Escape') { e.preventDefault(); detenerManual(); } });
  el.camara.addEventListener('click', () => (s.camara.activa ? apagar() : encender()));
  el.calibrar.addEventListener('click', () => { s.calibrando = []; el.calibrar.textContent = 'Calibrando…'; log('Calibración: muestra la mano IZQUIERDA abierta con los dedos hacia arriba'); });
  el.lado.addEventListener('click', () => {
    s.invertir = !s.invertir; el.lado.textContent = `Invertir manos: ${s.invertir ? 'sí' : 'no'}`;
    el.lado.setAttribute('aria-pressed', String(s.invertir)); ctl.detener('cambio de lateralidad');
  });
  el.armar.addEventListener('click', () => {
    if (ctl.puedeEnviar) { ctl.desarmar('envío deshabilitado'); return; }
    if (ctl.estado === ESTADOS.ERROR) { ctl.reconocerError(); return; }
    const faltas = [];
    if (ctl.estado !== ESTADOS.LOCAL) faltas.push('inicia la cámara');
    if (!sesion.token() || !ctl.enviar) faltas.push('sin sesión o sin catálogo');
    if ($('#est-api')?.dataset.nivel !== 'ok') faltas.push('API no disponible');
    if (!socket.abierto()) faltas.push('WSS no conectado');
    if (s.catalogo && !s.catalogo.some((c) => c.nombre === COMANDO_PARADA)) faltas.push('el catálogo no tiene DETENER');
    if (faltas.length) { log(`No se habilita el envío: ${faltas.join(', ')}`, 'error'); return; }
    ctl.armar();
  });

  // ---------- WSS compartido con CONTROL y MONITOREO ----------
  socket.alMensaje((m) => {
    if (!m || m.evento === 'pong' || typeof m.evento !== 'string') return;
    const hora = m.timestamp ? new Date(m.timestamp).toLocaleTimeString('es-MX', { hour12: false }) : '';
    txt('#gx-wss', [m.evento, m.comando, m.origen, hora].filter(Boolean).join(' · '));
    if (!activo() || !s.camara.activa) return;
    const u = s.ultimoEnvio;
    if (m.evento === 'movimiento' && u && m.id_comando === u.id_comando && Date.now() - u.enviadoEn <= CONFIG_CV.CORRELACION_MS) {
      log(`WSS movimiento ${m.comando} ↔ solicitud (Δ ${Date.now() - u.enviadoEn} ms; evento ≠ ejecución física)`, 'ok');
    } else if (m.evento === 'error') log(`WSS error: ${m.detalle ?? ''}`, 'error');
  });
  socket.alCambiarEstado((e) => { if (e.fase !== 'en_linea' && ctl.puedeEnviar) ctl.fallo('WSS desconectado'); });

  // Fuente exclusiva: otra vista, otro vehículo, pestaña oculta o fin de sesión ⇒ DETENER + cámara apagada
  alCambiarVista((vista, anterior) => { if (anterior === 'control' && vista !== 'control' && s.camara.activa) apagar('cambio de vista'); });
  alCambiarVehiculo((_, cambio) => { if (cambio) { if (s.camara.activa) apagar('cambio de vehículo'); cargarCatalogo(); } });
  document.addEventListener('visibilitychange', () => { if (document.hidden && s.camara.activa) apagar('pestaña oculta'); });
  sesion.alCambiarSesion((ses) => { if (!ses) { if (s.camara.activa) apagar('sesión cerrada'); s.catalogo = null; ctl.enviar = null; leyenda(); } });

  leyenda();
  txt('#gx-estado', ctl.estado);

  return {
    /** Se elige «Gestos» en el selector: prepara catálogo (la cámara se inicia con su botón, permiso explícito). */
    activar() { cargarCatalogo(); },
    /** Se elige otro control: STOP + cámara apagada. */
    apagar(motivo = 'cambio de control') { if (s.camara.activa || ctl.estado !== ESTADOS.DESARMADO) apagar(motivo); },
  };
}
