// Motor de orientación: funciones PURAS (sin DOM, sin red, sin estado global).
// Recibe muestras {alpha, beta, gamma}, una calibración y la configuración; devuelve un gesto candidato.
// Reutilizable tal cual en CONTROL (4.1) o en pruebas unitarias con muestras sintéticas.

const finito = (v) => typeof v === 'number' && Number.isFinite(v);

/** Lleva un ángulo a (−180°, 180°]. */
export function normalizar(a) {
  const x = (((a + 180) % 360) + 360) % 360 - 180;
  return x === -180 ? 180 : x;
}

/** Diferencia circular a − b en (−180°, 180°]: 1° − 359° = +2°, no −358°. */
export const diferenciaCircular = (a, b) => normalizar(a - b);

/** ¿La muestra sirve para interpretar inclinación? (alpha puede faltar: entonces no hay giro de cabina). */
export const muestraValida = (m) => !!m && finito(m.beta) && finito(m.gamma);

/** Media circular de ángulos (para calibrar alpha cerca de 0°/360°). */
export function mediaCircular(angulos) {
  let s = 0, c = 0;
  for (const a of angulos) { s += Math.sin(a * Math.PI / 180); c += Math.cos(a * Math.PI / 180); }
  return normalizar(Math.atan2(s, c) * 180 / Math.PI);
}

/**
 * Calibración neutral a partir de varias muestras con el teléfono quieto.
 * Devuelve { ok, calibracion | motivo }.
 */
export function calibrar(muestras, { QUIETO_MAX_GRADOS = 3 } = {}) {
  const validas = muestras.filter(muestraValida);
  if (validas.length < Math.max(3, muestras.length / 2)) return { ok: false, motivo: 'Muestras inválidas o insuficientes' };
  const beta = mediaCircular(validas.map((m) => m.beta));
  const gamma = validas.reduce((s, m) => s + m.gamma, 0) / validas.length;
  const conAlpha = validas.filter((m) => finito(m.alpha));
  const alpha = conAlpha.length === validas.length ? mediaCircular(conAlpha.map((m) => m.alpha)) : null;
  const desvio = Math.max(...validas.map((m) => Math.max(
    Math.abs(diferenciaCircular(m.beta, beta)), Math.abs(m.gamma - gamma),
    alpha === null ? 0 : Math.abs(diferenciaCircular(m.alpha, alpha)))));
  if (desvio > QUIETO_MAX_GRADOS) return { ok: false, motivo: `El teléfono se movió ${desvio.toFixed(1)}° durante la calibración` };
  return { ok: true, calibracion: { alpha, beta, gamma, desvio } };
}

/** Ángulos relativos a la neutral: cabeceo (beta), alabeo (gamma) y giro (alpha, circular). */
export function relativo(m, cal) {
  if (!muestraValida(m) || !cal) return null;
  return {
    cabeceo: diferenciaCircular(m.beta, cal.beta),
    alabeo: m.gamma - cal.gamma,
    giro: cal.alpha !== null && finito(m.alpha) ? diferenciaCircular(m.alpha, cal.alpha) : null,
  };
}

/** Filtro paso bajo exponencial sobre ángulos relativos (circular en el giro). */
export function filtrar(previo, actual, k = 0.35) {
  if (!actual) return null;
  if (!previo) return { ...actual };
  const p = (a, b) => a + k * (b - a);
  return {
    cabeceo: p(previo.cabeceo, actual.cabeceo),
    alabeo: p(previo.alabeo, actual.alabeo),
    giro: actual.giro === null ? null
      : previo.giro === null ? actual.giro
        : normalizar(previo.giro + k * diferenciaCircular(actual.giro, previo.giro)),
  };
}

/**
 * Gesto candidato a partir de ángulos relativos (ya filtrados).
 * Zona muerta por eje + histéresis: el eje que ya estaba activo se suelta HISTERESIS grados antes.
 * Más de un eje fuera de su zona muerta = CONFLICTO (se trata como DETENER).
 * @returns {{gesto: string, ejes: object}}
 */
export function interpretar(rel, cfg, previo = 'NEUTRAL') {
  if (!rel) return { gesto: 'INVALIDO', ejes: {} };
  const ejes = [
    { id: 'avance', v: rel.cabeceo * cfg.SIGNO_AVANCE, zona: cfg.ZONA_AVANCE, pos: 'ADELANTE', neg: 'ATRAS' },
    { id: 'orugas', v: rel.alabeo * cfg.SIGNO_ORUGAS, zona: cfg.ZONA_ORUGAS, pos: 'DERECHA', neg: 'IZQUIERDA' },
    { id: 'cabina', v: rel.giro === null ? 0 : rel.giro * cfg.SIGNO_CABINA, zona: cfg.ZONA_CABINA, pos: 'CABINA_IZQ', neg: 'CABINA_DER' },
  ];
  const estado = {};
  const activos = [];
  for (const e of ejes) {
    const eraEste = previo === e.pos || previo === e.neg;
    const umbral = eraEste ? e.zona - cfg.HISTERESIS : e.zona;
    const activo = Math.abs(e.v) > umbral;
    estado[e.id] = { valor: e.v, umbral, activo };
    if (activo) activos.push(e.v > 0 ? e.pos : e.neg);
  }
  if (activos.length === 0) return { gesto: 'NEUTRAL', ejes: estado };
  if (activos.length > 1) return { gesto: 'CONFLICTO', ejes: estado };
  return { gesto: activos[0], ejes: estado };
}
