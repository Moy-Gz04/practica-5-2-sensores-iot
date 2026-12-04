/**
 * gesture-engine.js — Motor de gestos PURO (sin DOM, red ni tiempo).
 * Entrada: 21 landmarks {x,y,z} normalizados, lateralidad ('Left'|'Right' ya corregida = mano REAL del usuario),
 * opciones {umbrales, neutro, aspecto, espejo, previo}. Salida: gesto candidato + métricas.
 * Índices MediaPipe: 0 muñeca · 1–4 pulgar · 5–8 índice · 9–12 medio · 13–16 anular · 17–20 meñique.
 */
export const DEDOS = Object.freeze({
  pulgar: [1, 2, 3, 4], indice: [5, 6, 7, 8], medio: [9, 10, 11, 12], anular: [13, 14, 15, 16], menique: [17, 18, 19, 20],
});

export const NEUTRO_POR_DEFECTO = Object.freeze({ inclinacion: 0, cabeceo: 0 });

const grados = (r) => (r * 180) / Math.PI;

/** Punto en espacio "del usuario": x corregido por aspecto y espejo; y hacia abajo como la imagen. */
function punto(lm, i, aspecto, espejo) {
  const p = lm[i];
  return { x: (espejo ? 1 - p.x : p.x) * aspecto, y: p.y, z: (p.z ?? 0) * aspecto };
}

export function distancia(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/** Ángulo ABC en grados (3D). */
export function angulo(a, b, c) {
  const u = { x: a.x - b.x, y: a.y - b.y, z: a.z - b.z };
  const v = { x: c.x - b.x, y: c.y - b.y, z: c.z - b.z };
  const nu = Math.hypot(u.x, u.y, u.z), nv = Math.hypot(v.x, v.y, v.z);
  if (!nu || !nv) return 0;
  const cos = (u.x * v.x + u.y * v.y + u.z * v.z) / (nu * nv);
  return grados(Math.acos(Math.min(1, Math.max(-1, cos))));
}

export function validarLandmarks(lm) {
  return Array.isArray(lm) && lm.length === 21 &&
    lm.every((p) => p && Number.isFinite(p.x) && Number.isFinite(p.y));
}

/** Métricas geométricas de una mano. */
export function medirMano(lm, { aspecto = 1, espejo = false, umbrales }) {
  const P = (i) => punto(lm, i, aspecto, espejo);
  const muneca = P(0), mcpMedio = P(9);
  const palma = distancia(muneca, mcpMedio) || 1e-6;
  // Vector 0→9: 0° = dedos hacia arriba; positivo = inclinado a la derecha del usuario
  const dx = mcpMedio.x - muneca.x, dy = mcpMedio.y - muneca.y;
  const inclinacion = grados(Math.atan2(dx, -dy));
  // Cabeceo: profundidad relativa de 9 respecto a 0 (negativo = dedos hacia la cámara)
  const cabeceo = -(mcpMedio.z - muneca.z) / palma;

  const estadoDedo = (ang) => (ang >= umbrales.DEDO_EXTENDIDO_GRADOS ? 'ext'
    : ang <= umbrales.DEDO_DOBLADO_GRADOS ? 'dob' : 'duda');
  const dedos = {};
  const angulos = {};
  const largos = {};   // distancia MCP→punta / palma: un dedo estirado mide ~0.8, uno doblado ~0.3-0.45
  for (const nombre of ['indice', 'medio', 'anular', 'menique']) {
    const [mcp, pip, , tip] = DEDOS[nombre];
    angulos[nombre] = angulo(P(mcp), P(pip), P(tip));
    dedos[nombre] = estadoDedo(angulos[nombre]);
    largos[nombre] = distancia(P(mcp), P(tip)) / palma;
  }
  angulos.pulgar = angulo(P(2), P(3), P(4));
  const separacionPulgar = distancia(P(4), P(5)) / palma;
  dedos.pulgar = separacionPulgar >= umbrales.PULGAR_EXTENDIDO && angulos.pulgar >= 140 ? 'ext'
    : separacionPulgar < umbrales.PULGAR_EXTENDIDO * 0.8 ? 'dob' : 'duda';

  const pinza = distancia(P(4), P(8)) / palma;
  const vista = (a, b) => grados(Math.atan2(b.x - a.x, -(b.y - a.y)));   // 0° = arriba, + = a la derecha del usuario
  return { palma, inclinacion, cabeceo, dedos, angulos, largos, pinza, indiceAngulo: vista(P(5), P(8)), pulgarAngulo: vista(P(2), P(4)) };
}

const extendidos = (d, nombres) => nombres.every((n) => d[n] === 'ext');
const doblados = (d, nombres) => nombres.every((n) => d[n] === 'dob');
const CUATRO = ['indice', 'medio', 'anular', 'menique'];
const RESTO = ['medio', 'anular', 'menique'];
/**
 * Solo el índice señalando, tolerante a manos reales: el índice no está doblado, ningún otro dedo está
 * estirado y la punta del índice sobresale claramente de las demás (los dedos "dudosos" ya no lo anulan).
 */
function indiceDominante(m, u) {
  const d = m.dedos, l = m.largos;
  if (d.indice === 'ext' && doblados(d, RESTO)) return true;
  return d.indice !== 'dob' && RESTO.every((n) => d[n] !== 'ext') &&
    l.indice >= u.INDICE_LARGO_MIN && RESTO.every((n) => l.indice >= l[n] * u.INDICE_VENTAJA);
}

/** Índice vertical → brazo (sirve con cualquier mano: la izquierda no usa el índice vertical para nada más). */
function indiceVertical(m, u) {
  const a = Math.abs(m.indiceAngulo);
  if (a <= u.INDICE_VERTICAL) return 'INDICE_ARRIBA';
  if (a >= 180 - u.INDICE_VERTICAL) return 'INDICE_ABAJO';
  return null;
}

const norm = (a) => ((((a + 180) % 360) + 360) % 360) - 180;

function resultado(gesto, m, score, extra = {}) {
  return { gesto, score: Math.max(0, Math.min(1, score)), metricas: m, ...extra };
}

/** Sector angular con histéresis: el gesto previo se conserva mientras no salga de su sector + margen. */
function sector(angulo, sectores, previo, h) {
  if (previo && sectores.some(([g, min, max]) => g === previo && angulo >= min - h && angulo <= max + h)) return previo;
  return sectores.find(([, min, max]) => angulo >= min && angulo <= max)?.[0] ?? null;
}

/** Mano IZQUIERDA → desplazamiento: dirección de la palma abierta o del índice. Puño = sin desplazamiento. */
function clasificarIzquierda(m, u, neutro, previo) {
  const d = m.dedos;
  if (doblados(d, CUATRO)) return resultado('PUNO', m, 1);
  if (extendidos(d, CUATRO)) {
    const a = norm(m.inclinacion - neutro.inclinacion);
    const g = sector(a, [
      ['PALMA_ARRIBA', -u.AVANZAR_MAX, u.AVANZAR_MAX],
      ['INCLINADA_DERECHA', u.GIRO_MIN, u.GIRO_MAX], ['INCLINADA_IZQUIERDA', -u.GIRO_MAX, -u.GIRO_MIN],
      ['PALMA_ABAJO', u.RETROCEDER_MIN, 180], ['PALMA_ABAJO', -180, -u.RETROCEDER_MIN],
    ], previo, u.HISTERESIS_GRADOS);
    return g ? resultado(g, m, 0.9) : resultado('AMBIGUO', m, 0.3, { motivo: 'palma entre dos sectores' });
  }
  if (indiceDominante(m, u)) {
    const v = indiceVertical(m, u);
    if (v) return resultado(v, m, 0.85);
    const g = sector(norm(m.indiceAngulo - neutro.inclinacion), [
      ['INDICE_DERECHA', u.SENALAR_MIN, u.SENALAR_MAX], ['INDICE_IZQUIERDA', -u.SENALAR_MAX, -u.SENALAR_MIN],
    ], previo, u.HISTERESIS_GRADOS);
    return g ? resultado(g, m, 0.9) : resultado('AMBIGUO', m, 0.3, { motivo: 'índice sin dirección lateral' });
  }
  return resultado('AMBIGUO', m, 0.2, { motivo: 'forma no reconocida' });
}

/** Mano DERECHA → mecanismos por forma de la mano. Palma abierta o puño = sin mecanismo. */
function clasificarDerecha(m, u, previo) {
  const d = m.dedos;
  const limite = previo === 'PINZA_OK' ? u.PINZA_SALIR : u.PINZA_ENTRAR;
  if (m.pinza < limite && extendidos(d, RESTO)) return resultado('PINZA_OK', m, 1 - m.pinza);
  if (doblados(d, CUATRO)) {
    if (d.pulgar === 'ext' && Math.abs(m.pulgarAngulo) <= u.PULGAR_ARRIBA) return resultado('PULGAR_ARRIBA', m, 0.9);
    return resultado('PUNO', m, 1);
  }
  if (extendidos(d, CUATRO)) return resultado('PALMA_ABIERTA', m, 0.9);
  if (extendidos(d, ['indice', 'medio']) && doblados(d, ['anular', 'menique'])) return resultado('VICTORIA', m, 0.9);
  if (indiceDominante(m, u)) {
    const v = indiceVertical(m, u);
    return v ? resultado(v, m, 0.9) : resultado('AMBIGUO', m, 0.3, { motivo: 'índice horizontal' });
  }
  return resultado('AMBIGUO', m, 0.2, { motivo: 'forma no reconocida' });
}

/**
 * Clasifica una mano. Función pura: mismos argumentos ⇒ mismo resultado.
 * @returns {{gesto:string, score:number, metricas:object, motivo?:string}}
 */
export function clasificarMano(landmarks, lateralidad, opciones) {
  const { umbrales, neutro = NEUTRO_POR_DEFECTO, aspecto = 1, espejo = false, previo = null } = opciones;
  if (!validarLandmarks(landmarks)) return { gesto: 'INVALIDO', score: 0, metricas: null, motivo: 'landmarks inválidos' };
  const m = medirMano(landmarks, { aspecto, espejo, umbrales });
  if (lateralidad === 'Left') return clasificarIzquierda(m, umbrales, neutro, previo);
  if (lateralidad === 'Right') return clasificarDerecha(m, umbrales, previo);
  return resultado('AMBIGUO', m, 0, { motivo: 'lateralidad desconocida' });
}

/** Neutro de calibración: promedio del ángulo de la palma izquierda abierta y relajada (dedos arriba). */
export function calcularNeutro(muestras) {
  if (!muestras.length) return { ...NEUTRO_POR_DEFECTO };
  return { inclinacion: muestras.reduce((a, m) => a + m.inclinacion, 0) / muestras.length, cabeceo: 0 };
}

const NEUTRAS = { Left: ['PUNO'], Right: ['PUNO', 'PALMA_ABIERTA'] };

/**
 * Combina ambas manos en un SÍMBOLO único para el controlador (sin tiempo).
 * Cada mano puede usarse sola; si ninguna está a la vista es pérdida de seguimiento.
 */
export function combinarManos(izq, der) {
  const gi = izq?.gesto ?? 'AUSENTE', gd = der?.gesto ?? 'AUSENTE';
  if (gi === 'PUNO' && gd === 'PUNO') return { simbolo: 'AMBOS_PUNOS', tipo: 'parada' };
  if (gi === 'AUSENTE' && gd === 'AUSENTE') return { simbolo: 'SIN_MANOS', tipo: 'perdida' };
  if ([gi, gd].some((g) => g === 'AMBIGUO' || g === 'INVALIDO')) return { simbolo: 'AMBIGUO', tipo: 'perdida' };
  const accI = gi !== 'AUSENTE' && !NEUTRAS.Left.includes(gi) ? `IZQ_${gi}` : null;
  const accD = gd !== 'AUSENTE' && !NEUTRAS.Right.includes(gd) ? `DER_${gd}` : null;
  if (accI && accD) return { simbolo: 'CONFLICTO', tipo: 'conflicto' };
  if (accI || accD) return { simbolo: accI || accD, tipo: 'accion' };
  return { simbolo: 'NEUTRO', tipo: 'neutro' };
}
