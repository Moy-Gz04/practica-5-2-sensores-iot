/**
 * Generador de landmarks sintéticos (21 puntos) para probar la geometría sin cámara.
 * Marco local: u = a lo ancho de la palma, v = de la muñeca hacia los dedos (unidades de palma 0→9).
 */
const MCP = { indice: [-0.3, 0.95], medio: [0, 1], anular: [0.25, 0.95], menique: [0.45, 0.85] };
const BASE = { indice: 5, medio: 9, anular: 13, menique: 17 };

/**
 * @param {object} o
 * @param {string[]} o.extendidos dedos extendidos (indice, medio, anular, menique)
 * @param {'ext'|'dob'|'pinza'} o.pulgar
 * @param {number} o.inclinacion grados (positivo = hacia la derecha del usuario)
 * @param {number} o.cabeceo (z9 - z0) normalizado; positivo = dedos hacia la cámara
 * @param {boolean} o.reflejar refleja la forma en u (pulgar hacia el otro lado)
 */
export function manoSintetica({ extendidos = ['indice', 'medio', 'anular', 'menique'], pulgar = 'ext',
  inclinacion = 0, cabeceo = 0, reflejar = false, L = 0.2, centro = [0.5, 0.75] } = {}) {
  const loc = new Array(21);
  loc[0] = [0, 0];
  loc[1] = [-0.25, 0.2];
  loc[2] = [-0.45, 0.35];
  if (pulgar === 'ext') { loc[3] = [-0.65, 0.47]; loc[4] = [-0.9, 0.6]; }
  else if (pulgar === 'pinza') { loc[3] = [-0.55, 0.6]; loc[4] = [-0.5, 0.75]; }
  else { loc[3] = [-0.3, 0.55]; loc[4] = [-0.2, 0.75]; }
  for (const [dedo, [u, v]] of Object.entries(MCP)) {
    const i = BASE[dedo];
    loc[i] = [u, v];
    if (extendidos.includes(dedo)) { loc[i + 1] = [u, v + 0.4]; loc[i + 2] = [u, v + 0.65]; loc[i + 3] = [u, v + 0.85]; }
    else { loc[i + 1] = [u, v + 0.35]; loc[i + 2] = [u, v + 0.15]; loc[i + 3] = [u, v + 0.05]; }
  }
  if (pulgar === 'pinza') loc[8] = [-0.48, 0.8]; // la punta del índice toca la del pulgar
  const t = (inclinacion * Math.PI) / 180;
  const der = [Math.cos(t), Math.sin(t)], arriba = [Math.sin(t), -Math.cos(t)];
  return loc.map(([u0, v]) => {
    const u = reflejar ? -u0 : u0;
    return {
      x: centro[0] + L * (u * der[0] + v * arriba[0]),
      y: centro[1] + L * (u * der[1] + v * arriba[1]),
      z: -cabeceo * v * L,
    };
  });
}

/** Simula el fotograma original de la cámara (sin espejo) a partir de la vista del usuario. */
export const sinEspejo = (lm) => lm.map((p) => ({ ...p, x: 1 - p.x }));
