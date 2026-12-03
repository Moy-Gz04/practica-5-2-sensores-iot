// Capa de presentación: solo toca el DOM. Todo texto (también el que llega de la API o del WSS)
// se escribe con textContent: nunca innerHTML con datos remotos.
import { NOMBRE_GESTO } from './config.js';

export const $ = (s, r = document) => r.querySelector(s);
const texto = (sel, v) => { const el = typeof sel === 'string' ? $(sel) : sel; if (el && el.textContent !== v) el.textContent = v; };
const f1 = (v, u = '') => (typeof v === 'number' && Number.isFinite(v) ? `${v.toFixed(1)}${u}` : '—');
const f2 = (v) => (typeof v === 'number' && Number.isFinite(v) ? v.toFixed(2) : '—');
const firma = (v) => (typeof v === 'number' && Number.isFinite(v) ? `${v > 0 ? '+' : ''}${v.toFixed(1)}°` : '—');
const limitar = (v, m) => Math.max(-m, Math.min(m, v));

export function hora(d = new Date()) {
  return d.toLocaleTimeString('es-MX', { hour12: false }) + '.' + String(d.getMilliseconds()).padStart(3, '0');
}

// ---------- estado e indicadores ----------
export function estado(nombre, detalle = '') {
  const el = $('#estado');
  el.dataset.estado = nombre;
  texto('#estado-texto', detalle ? `${nombre} · ${detalle}` : nombre);
}
export function indicador(id, e, valor) {
  const li = $(`#ind-${id}`);
  li.dataset.e = e;
  texto(li.querySelector('b'), valor);
}

// ---------- pestañas ----------
export function pestana(nombre) {
  document.querySelectorAll('[role="tab"]').forEach((t) => {
    const sel = t.dataset.pestana === nombre;
    t.setAttribute('aria-selected', String(sel));
    t.tabIndex = sel ? 0 : -1;
    $(`#p-${t.dataset.pestana}`).hidden = !sel;
  });
}

// ---------- visor ----------
export function visor({ ejes, av, umbralAv, gesto }) {
  const a = ejes?.avance?.valor ?? 0, o = ejes?.orugas?.valor ?? 0, c = ejes?.cabina?.valor ?? 0;
  $('#telefono').style.transform = `rotateZ(${limitar(-c, 90)}deg) rotateX(${limitar(a, 60)}deg) rotateY(${limitar(o, 60)}deg)`;
  $('#aguja').style.transform = `rotate(${limitar(-c, 180)}deg)`;
  texto('#giro-texto', `giro ${firma(c)}`);
  const p = $('#nivel-punto');
  // 2 % del lado por grado: la zona muerta de 10° ocupa el 40 % central
  p.style.left = `${50 + limitar(o, 23) * 2}%`;
  p.style.top = `${50 - limitar(a, 23) * 2}%`;
  p.classList.toggle('fuera', gesto && gesto !== 'NEUTRAL' && gesto !== 'CONFLICTO' && gesto !== 'INVALIDO');
  p.classList.toggle('conflicto', gesto === 'CONFLICTO');
  const barra = $('#av-barra');
  if (typeof av === 'number' && Number.isFinite(av)) {
    const h = Math.min(Math.abs(av), 15) / 15 * 50;
    barra.style.height = `${h}%`;
    barra.style.top = av >= 0 ? `${50 - h}%` : '50%';
    barra.classList.toggle('disparo', Math.abs(av) >= umbralAv);
  } else { barra.style.height = '0'; }
}

// ---------- cadena gesto → solicitud → HTTP → WSS ----------
export function eslabon(id, valor, e = '') {
  const li = $(`#c-${id}`);
  texto(li.querySelector('b'), valor);
  li.title = valor;
  if (e) li.dataset.e = e; else delete li.dataset.e;
}
export const nombreGesto = (g) => NOMBRE_GESTO[g] || g || '—';

// ---------- lecturas ----------
export function lecturas({ o, rel, m, av, hz, edad }) {
  texto('#l-alpha', f1(o?.alpha, '°')); texto('#l-beta', f1(o?.beta, '°')); texto('#l-gamma', f1(o?.gamma, '°'));
  texto('#r-alpha', rel ? `Δ ${firma(rel.giro)}` : 'Δ —');
  texto('#r-beta', rel ? `Δ ${firma(rel.cabeceo)}` : 'Δ —');
  texto('#r-gamma', rel ? `Δ ${firma(rel.alabeo)}` : 'Δ —');
  texto('#l-ax', m?.acc ? f2(m.acc.x) : 'null'); texto('#l-ay', m?.acc ? f2(m.acc.y) : 'null'); texto('#l-az', m?.acc ? f2(m.acc.z) : 'null');
  texto('#l-gx', `g ${m?.accG ? f2(m.accG.x) : 'null'}`); texto('#l-gy', `g ${m?.accG ? f2(m.accG.y) : 'null'}`); texto('#l-gz', `g ${m?.accG ? f2(m.accG.z) : 'null'}`);
  texto('#l-av', typeof av === 'number' ? `${av > 0 ? '+' : ''}${av.toFixed(2)}` : '—');
  const r = m?.rot;
  texto('#l-rot', r && typeof r.alpha === 'number' ? `${Math.round(Math.hypot(r.alpha, r.beta ?? 0, r.gamma ?? 0))}` : '—');
  texto('#l-hz', hz ? `${Math.round(hz)} Hz` : '—');
  texto('#l-edad', typeof edad === 'number' ? `${Math.round(edad)} ms` : '—');
}
export const diag = (id, valor) => texto(`#d-${id}`, valor);

// ---------- consola ----------
const MAX_LOG = 60;
export function log(mensaje, tipo = '') {
  const ol = $('#log');
  const li = document.createElement('li');
  if (tipo) li.className = tipo;
  const t = document.createElement('time'); t.textContent = hora();
  const s = document.createElement('span'); s.textContent = mensaje; li.title = mensaje;
  li.append(t, s);
  ol.prepend(li);                                   // el más nuevo arriba; los que no caben se ocultan
  while (ol.children.length > MAX_LOG) ol.lastElementChild.remove();
  console.info(`[5.2 ${t.textContent}] ${mensaje}`);
}
export const limpiarLog = () => { $('#log').replaceChildren(); };
export const ultimo = (id, valor) => texto(`#u-${id}`, valor);

export function ayuda(mensaje, alerta = false) {
  const p = $('#ayuda');
  texto(p, mensaje);
  p.classList.toggle('alerta', alerta);
}

// ---------- controles ----------
export function modo(m) {
  document.querySelectorAll('[data-modo]').forEach((b) => b.setAttribute('aria-checked', String(b.dataset.modo === m)));
}
export function habilitacion({ presionado, habilitado, sub }) {
  const b = $('#b-hab');
  b.classList.toggle('presionado', presionado);
  b.disabled = !habilitado;
  texto('#hab-sub', sub);
}
export function botonesMecanismos(botones, catalogo) {
  const cont = $('#mecanismos');
  cont.replaceChildren(...botones.map((b) => {
    const el = document.createElement('button');
    el.type = 'button'; el.className = 'btn-iot'; el.dataset.comando = b.nombre; el.dataset.tipo = b.tipo;
    el.textContent = b.texto;
    const c = catalogo?.get(b.nombre);
    el.title = c ? `${b.nombre} · código ${c.codigo}${b.tipo === 'mantener' ? ' · mantén presionado' : ''}` : `${b.nombre} (catálogo sin cargar)`;
    el.setAttribute('aria-label', `${b.texto}${b.tipo === 'mantener' ? ' (mantener presionado)' : ''}`);
    return el;
  }));
}
export function sesion(datos) {
  $('#f-login').hidden = !!datos;
  $('#sesion').hidden = !datos;
  if (!datos) return;
  texto('#s-usuario', datos.usuario?.nombre || datos.usuario?.correo || '—');
  texto('#s-rol', datos.usuario?.rol || '—');
}
export function vehiculos(lista, seleccionado) {
  const sel = $('#s-vehiculo');
  sel.replaceChildren(...lista.map((v) => {
    const o = document.createElement('option');
    o.value = String(v.id_vehiculo);
    o.textContent = `#${v.id_vehiculo} · ${v.nombre}`;
    o.selected = Number(v.id_vehiculo) === Number(seleccionado);
    return o;
  }));
}
export { texto };
