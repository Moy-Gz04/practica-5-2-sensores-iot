// Motor de sacudidas: funciones PURAS (sin DOM ni red). El estado se pasa y se devuelve.
// Proyecta la aceleración lineal al eje vertical del mundo con la orientación válida y reconoce
// la PRIMERA fase del gesto seguida de su frenado contrario. El frenado nunca cuenta como otra orden.

const finito = (v) => typeof v === 'number' && Number.isFinite(v);
const vectorValido = (v) => !!v && finito(v.x) && finito(v.y) && finito(v.z);
const rad = (g) => g * Math.PI / 180;
const punto = (a, b) => a.x * b.x + a.y * b.y + a.z * b.z;

/**
 * "Arriba" del mundo expresado en ejes del teléfono (convenio W3C, R = Rz(α)·Rx(β)·Ry(γ)).
 * Plano boca arriba → (0,0,1); de pie (β = 90°) → (0,1,0). No depende de alpha.
 */
export function vectorArriba(beta, gamma) {
  const b = rad(beta), g = rad(gamma);
  return { x: -Math.cos(b) * Math.sin(g), y: Math.sin(b), z: Math.cos(b) * Math.cos(g) };
}

/**
 * Aceleración lineal vertical (m/s², + = hacia arriba).
 * - Con `acc` (sin gravedad) se proyecta directo.
 * - Si `acc` es null y la gravedad estimada es fiable: accG·arriba − g.
 * @returns {{valor: number|null, fuente: 'lineal'|'estimada'|null}}
 */
export function aceleracionVertical(mov, orient, { G = 9.81 } = {}, gravedad = { fiable: false, signo: 1 }) {
  if (!orient || !finito(orient.beta) || !finito(orient.gamma)) return { valor: null, fuente: null };
  const arriba = vectorArriba(orient.beta, orient.gamma);
  const signo = gravedad?.signo === -1 ? -1 : 1;     // algunos navegadores (iOS antiguos) invierten los ejes
  if (vectorValido(mov?.acc)) return { valor: signo * punto(mov.acc, arriba), fuente: 'lineal' };
  if (gravedad?.fiable && vectorValido(mov?.accG)) return { valor: signo * punto(mov.accG, arriba) - G, fuente: 'estimada' };
  return { valor: null, fuente: null };
}

/**
 * Valida, con el teléfono en reposo, que accelerationIncludingGravity coincide con la gravedad que
 * predice la orientación (|accG| ≈ g y accG·arriba ≈ g). Solo así se usa como estimación.
 */
export function validarGravedad(pares, { G = 9.81, TOLERANCIA_G = 1.2 } = {}) {
  const ok = pares.filter(([m, o]) => vectorValido(m?.accG) && o && finito(o.beta) && finito(o.gamma));
  if (ok.length < 5) return { fiable: false, motivo: 'Sin accelerationIncludingGravity suficiente' };
  let peor = 0, suma = 0;
  for (const [m, o] of ok) {
    const modulo = Math.hypot(m.accG.x, m.accG.y, m.accG.z);
    const proy = punto(m.accG, vectorArriba(o.beta, o.gamma));
    suma += proy;
    peor = Math.max(peor, Math.abs(modulo - G), Math.abs(Math.abs(proy) - G));
  }
  // signo −1: el navegador reporta la gravedad invertida (accG·arriba ≈ −g); se corrige en ambos vectores.
  const signo = suma < 0 ? -1 : 1;
  return peor <= TOLERANCIA_G
    ? { fiable: true, signo, error: peor }
    : { fiable: false, signo, error: peor, motivo: `La gravedad no coincide con la orientación (error ${peor.toFixed(2)} m/s²)` };
}

export const estadoInicial = () => ({ fase: 'REPOSO', t0: 0, signo: 0, bloqueoHasta: -Infinity });

/**
 * Procesa una muestra de aceleración vertical.
 * @param {object} estado   devuelto por la llamada anterior (o estadoInicial())
 * @param {number} t        tiempo monotónico en ms
 * @param {number|null} av  aceleración vertical lineal (m/s²)
 * @returns {{estado, gesto: null|'SACUDIDA_ARRIBA'|'SACUDIDA_ABAJO', ocupado: boolean, descartada?: string}}
 *   ocupado = hay una sacudida en reconocimiento o en bloqueo: la orientación debe suspenderse.
 */
export function procesar(estado, t, av, cfg) {
  const s = { ...estado };
  const ocupado = () => s.fase !== 'REPOSO' || t < s.bloqueoHasta;
  if (!finito(av)) { s.fase = 'REPOSO'; return { estado: s, gesto: null, ocupado: t < s.bloqueoHasta, invalida: true }; }
  if (t < s.bloqueoHasta) return { estado: s, gesto: null, ocupado: true };

  if (s.fase === 'REPOSO') {
    if (Math.abs(av) >= cfg.UMBRAL) { s.fase = 'PRIMERA'; s.signo = Math.sign(av); s.t0 = t; }
    return { estado: s, gesto: null, ocupado: ocupado() };
  }

  // fase PRIMERA: esperando el frenado contrario
  const dt = t - s.t0;
  if (dt > cfg.VENTANA_MAX_MS) {
    s.fase = 'REPOSO'; s.bloqueoHasta = t + cfg.VENTANA_MAX_MS;
    return { estado: s, gesto: null, ocupado: true, descartada: 'sin frenado dentro de la ventana' };
  }
  if (Math.sign(av) === -s.signo && Math.abs(av) >= cfg.UMBRAL * cfg.FRENADO) {
    s.fase = 'REPOSO';
    if (dt < cfg.VENTANA_MIN_MS) {
      s.bloqueoHasta = t + cfg.VENTANA_MAX_MS;
      return { estado: s, gesto: null, ocupado: true, descartada: 'demasiado rápida (vibración o golpe)' };
    }
    s.bloqueoHasta = t + cfg.BLOQUEO_MS;
    return { estado: s, gesto: s.signo > 0 ? 'SACUDIDA_ARRIBA' : 'SACUDIDA_ABAJO', ocupado: true };
  }
  return { estado: s, gesto: null, ocupado: true };
}
