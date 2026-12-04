// Presentación de la escena «Sensores · Teléfono» dentro de CONTROL. Solo toca el DOM.
// Todo texto (también el que llega de la API o del WSS) se escribe con textContent: nunca innerHTML con datos remotos.
import { NOMBRE_GESTO } from './config.js';

const $ = (s) => document.querySelector(s);
const limitar = (v, m) => Math.max(-m, Math.min(m, v));
const num = (v) => typeof v === 'number' && Number.isFinite(v);
const f1 = (v) => (num(v) ? v.toFixed(1) : '—');
const f2 = (v) => (num(v) ? v.toFixed(2) : 'null');
const firma = (v) => (num(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}` : '—');

export function texto(sel, v) {
  const el = typeof sel === 'string' ? $(sel) : sel;
  if (el && el.textContent !== v) el.textContent = v ?? '—';
}
export const hora = (d = new Date()) => d.toLocaleTimeString('es-MX', { hour12: false });
export const horaMs = (d = new Date()) => `${hora(d)}.${String(d.getMilliseconds()).padStart(3, '0')}`;
export const nombreGesto = (g) => NOMBRE_GESTO[g] || g || '—';

// ---------- LCD ----------
export function lcd({ estado, modo, cmd, http, hora: h }) {
  if (estado !== undefined) texto('#sx-estado', estado);
  if (modo !== undefined) texto('#sx-modo', modo);
  if (cmd !== undefined) texto('#sx-cmd', cmd);
  if (http !== undefined) texto('#sx-http', http);
  if (h !== undefined) texto('#sx-hora', h);
}

// ---------- visor: teléfono 3D, brújula relativa, nivel y aceleración vertical ----------
export function visor({ ejes, av, umbralAv, gesto, encendido, progreso = 0 }) {
  $('#sx-aviso').hidden = encendido;
  const a = ejes?.avance?.valor ?? 0, o = ejes?.orugas?.valor ?? 0, c = ejes?.cabina?.valor ?? 0;
  $('#sx-telefono').style.transform = `rotateZ(${limitar(-c, 90)}deg) rotateX(${limitar(a, 60)}deg) rotateY(${limitar(o, 60)}deg)`;
  $('#sx-aguja').style.transform = `rotate(${limitar(-c, 180)}deg)`;
  texto('#sx-giro', `giro ${firma(c)}°`);
  const p = $('#sx-punto');
  p.style.left = `${50 + limitar(o, 23) * 2}%`;            // 2 % por grado: la zona muerta de 10° ocupa el 40 % central
  p.style.top = `${50 - limitar(a, 23) * 2}%`;
  p.classList.toggle('fuera', !!gesto && !['NEUTRAL', 'CONFLICTO', 'INVALIDO'].includes(gesto));
  p.classList.toggle('conflicto', gesto === 'CONFLICTO');
  const barra = $('#sx-av');
  if (num(av)) {
    const h = Math.min(Math.abs(av), 15) / 15 * 50;
    barra.style.height = `${h}%`; barra.style.top = av >= 0 ? `${50 - h}%` : '50%';
    barra.classList.toggle('disparo', Math.abs(av) >= umbralAv);
  } else barra.style.height = '0';
  $('#sx-barra').style.width = `${Math.round(Math.max(0, Math.min(1, progreso)) * 100)}%`;
}

// ---------- lecturas ----------
export function lecturas({ o, rel, m, av, hz, edad, gesto, calibrado }) {
  texto('#sx-ang', o ? `${f1(o.alpha)} · ${f1(o.beta)} · ${f1(o.gamma)}` : '—');
  texto('#sx-rel', !calibrado ? 'sin calibrar' : rel ? `${firma(rel.giro)} · ${firma(rel.cabeceo)} · ${firma(rel.alabeo)}` : '—');
  texto('#sx-acc', m ? (m.acc ? `${f2(m.acc.x)} · ${f2(m.acc.y)} · ${f2(m.acc.z)}` : 'null (sin gravedad)') : '—');
  texto('#sx-gesto', gesto);
  texto('#sx-d-ang', `${$('#sx-ang').textContent}  ·  Δ ${$('#sx-rel').textContent}`);
  texto('#sx-d-acc', `${$('#sx-acc').textContent} m/s²  ·  ${gesto}`);
  texto('#sx-d-accg', m?.accG ? `${f2(m.accG.x)} · ${f2(m.accG.y)} · ${f2(m.accG.z)} m/s²` : 'null');
  const r = m?.rot;
  const giro = r && num(r.alpha) ? Math.round(Math.hypot(r.alpha, r.beta ?? 0, r.gamma ?? 0)) : null;
  texto('#sx-d-tiempo', `${num(av) ? `${av > 0 ? '+' : ''}${av.toFixed(2)} m/s²` : '—'} · ${giro ?? '—'} °/s · ${hz ? Math.round(hz) : '—'} Hz · ${num(edad) ? Math.round(edad) : '—'} ms`);
}
export const diag = (id, valor) => texto(`#sx-d-${id}`, valor);

// ---------- bitácora ----------
const MAX = 8;
// Se escribe en la bitácora del panel (laptop) y en la de la ventana «Guía · Diagnóstico › Bitácora» (teléfono)
export function log(mensaje, nivel = '') {
  const h = hora();
  document.querySelectorAll('[data-sx-consola]').forEach((ol) => {
    const li = document.createElement('li');
    const t = document.createElement('time'); t.textContent = h;
    li.append(t, document.createTextNode(mensaje)); li.title = mensaje;
    if (nivel) li.className = nivel;
    ol.prepend(li);
    const max = ol.classList.contains('sx-bitacora') ? 14 : MAX;
    while (ol.children.length > max) ol.lastElementChild.remove();
  });
  console.info(`[SENSORES ${horaMs()}] ${mensaje}`);
}
export function nota(mensaje, alerta = false) {
  const p = $('#sx-nota'); texto(p, mensaje); p.classList.toggle('alerta', alerta);
}

// ---------- controles ----------
export function habilitacion({ presionado, habilitado, titulo, sub }) {
  const b = $('#sx-hab');
  b.classList.toggle('presionado', presionado);
  b.disabled = !habilitado;
  texto('#sx-hab-titulo', titulo); texto('#sx-hab-sub', sub);
}
export function modo(aws) {
  const b = $('#sx-btn-modo');
  b.setAttribute('aria-pressed', String(aws));
  texto(b, aws ? 'Envío: AWS' : 'Envío: LOCAL');
}
export function botonesMecanismos(botones, catalogo) {
  $('#sx-mecanismos').replaceChildren(...botones.map((b) => {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'btn-contorno'; el.dataset.comando = b.nombre; el.dataset.tipo = b.tipo;
    el.textContent = b.texto;
    const c = catalogo?.get(b.nombre);
    el.title = c ? `${b.nombre} · código ${c.codigo}${b.tipo === 'mantener' ? ' · mantén presionado' : ''}` : `${b.nombre} (catálogo sin cargar)`;
    el.setAttribute('aria-label', `${b.texto}${b.tipo === 'mantener' ? ' (mantener presionado)' : ''}`);
    return el;
  }));
}

/** Tabla de la guía: movimiento → variable → comando real del catálogo (con código). */
export function tablaMovimientos(filas, gestos, catalogo) {
  $('#sx-tabla').replaceChildren(...filas.map(([gesto, movimiento, variable]) => {
    const tr = document.createElement('tr'); tr.dataset.gesto = gesto;
    const nombre = gestos[gesto]; const c = catalogo?.get(nombre);
    for (const t of [movimiento, variable, c ? `${nombre} · #${c.codigo}` : nombre]) {
      const td = document.createElement('td'); td.textContent = t; tr.append(td);
    }
    if (catalogo && !c) tr.classList.add('falta');
    return tr;
  }));
}
export function marcarMovimiento(gesto) {
  document.querySelectorAll('#sx-tabla tr').forEach((tr) => tr.classList.toggle('activo', tr.dataset.gesto === gesto));
}
