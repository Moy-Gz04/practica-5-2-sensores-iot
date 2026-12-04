import { test } from 'node:test';
import assert from 'node:assert/strict';
import { UMBRALES } from '../assets/js/cv/config-cv.js';
import { clasificarMano, combinarManos, calcularNeutro, medirMano, angulo } from '../assets/js/cv/gesture-engine.js';
import { manoSintetica, sinEspejo } from './sinteticos.js';

const op = (extra = {}) => ({ umbrales: UMBRALES, aspecto: 1, espejo: false, ...extra });
const izq = (o, extra) => clasificarMano(manoSintetica(o), 'Left', op(extra)).gesto;
const der = (o, extra) => clasificarMano(manoSintetica(o), 'Right', op(extra)).gesto;
const SOLO_INDICE = { extendidos: ['indice'], pulgar: 'dob' };
const PUNO = { extendidos: [], pulgar: 'dob' };

test('geometría base: ángulo recto y llano', () => {
  assert.equal(Math.round(angulo({ x: 1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })), 90);
  assert.equal(Math.round(angulo({ x: -1, y: 0, z: 0 }, { x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })), 180);
});

test('medirMano: palma abierta, vector 0→9 vertical y ángulo del índice', () => {
  const m = medirMano(manoSintetica(), { umbrales: UMBRALES });
  assert.deepEqual(Object.values(m.dedos), ['ext', 'ext', 'ext', 'ext', 'ext']);
  assert.ok(Math.abs(m.inclinacion) < 0.5);
  assert.ok(Math.abs(m.indiceAngulo) < 1);
  assert.ok(Math.abs(m.palma - 0.2) < 1e-9);
});

test('mano izquierda: palma arriba/abajo y ladeada', () => {
  assert.equal(izq({}), 'PALMA_ARRIBA');
  assert.equal(izq({ inclinacion: 180 }), 'PALMA_ABAJO');
  assert.equal(izq({ inclinacion: -155 }), 'PALMA_ABAJO');
  assert.equal(izq({ inclinacion: -55 }), 'INCLINADA_IZQUIERDA');
  assert.equal(izq({ inclinacion: 55 }), 'INCLINADA_DERECHA');
  assert.equal(izq(PUNO), 'PUNO');
});

test('mano izquierda: índice señalando a un lado', () => {
  assert.equal(izq({ ...SOLO_INDICE, inclinacion: 90 }), 'INDICE_DERECHA');
  assert.equal(izq({ ...SOLO_INDICE, inclinacion: -90 }), 'INDICE_IZQUIERDA');
  assert.equal(izq(SOLO_INDICE), 'INDICE_ARRIBA'); // índice vertical = brazo, con cualquier mano
});

test('zona entre sectores es ambigua y la histéresis conserva el previo', () => {
  assert.equal(izq({ inclinacion: 26 }), 'AMBIGUO');
  assert.equal(izq({ inclinacion: 26 }, { previo: 'PALMA_ARRIBA' }), 'PALMA_ARRIBA');
  assert.equal(izq({ inclinacion: 26 }, { previo: 'INCLINADA_DERECHA' }), 'INCLINADA_DERECHA');
});

test('calibración: el neutro desplaza los sectores', () => {
  const muestras = [10, 12, 8].map((g) => medirMano(manoSintetica({ inclinacion: g }), { umbrales: UMBRALES }));
  const neutro = calcularNeutro(muestras);
  assert.ok(Math.abs(neutro.inclinacion - 10) < 0.5);
  assert.equal(izq({ inclinacion: 30 }, { neutro }), 'PALMA_ARRIBA');     // solo 20° sobre el neutro
  assert.equal(izq({ inclinacion: 50 }, { neutro }), 'INCLINADA_DERECHA');
});

test('mano derecha: mecanismos por forma', () => {
  assert.equal(der(SOLO_INDICE), 'INDICE_ARRIBA');
  assert.equal(der({ ...SOLO_INDICE, inclinacion: 180 }), 'INDICE_ABAJO');
  assert.equal(der({ ...SOLO_INDICE, inclinacion: 90 }), 'AMBIGUO');
  assert.equal(der({ extendidos: ['indice', 'medio'], pulgar: 'dob' }), 'VICTORIA');
  assert.equal(der({ pulgar: 'pinza', extendidos: ['medio', 'anular', 'menique'] }), 'PINZA_OK');
  assert.equal(der({ extendidos: [], pulgar: 'ext', inclinacion: 60 }), 'PULGAR_ARRIBA');
  assert.equal(der({}), 'PALMA_ABIERTA');
  assert.equal(der(PUNO), 'PUNO');
  assert.equal(der({ extendidos: ['anular'], pulgar: 'dob' }), 'AMBIGUO');
});

test('espejo: el fotograma original se interpreta desde la perspectiva del usuario', () => {
  const raw = sinEspejo(manoSintetica({ inclinacion: 55 }));
  assert.equal(clasificarMano(raw, 'Left', op({ espejo: true })).gesto, 'INCLINADA_DERECHA');
  assert.equal(clasificarMano(raw, 'Left', op({ espejo: false })).gesto, 'INCLINADA_IZQUIERDA');
});

test('escala: el mismo gesto a distinta distancia de la cámara', () => {
  for (const L of [0.08, 0.2, 0.35]) {
    assert.equal(clasificarMano(manoSintetica({ L, inclinacion: 55 }), 'Left', op()).gesto, 'INCLINADA_DERECHA');
    assert.equal(clasificarMano(manoSintetica({ L, pulgar: 'pinza', extendidos: ['medio', 'anular', 'menique'] }), 'Right', op()).gesto, 'PINZA_OK');
  }
});

test('entradas inválidas y lateralidad desconocida', () => {
  assert.equal(clasificarMano([], 'Left', op()).gesto, 'INVALIDO');
  assert.equal(clasificarMano(manoSintetica().map((p, i) => (i === 3 ? { x: NaN, y: 0 } : p)), 'Left', op()).gesto, 'INVALIDO');
  assert.equal(clasificarMano(manoSintetica(), '?', op()).gesto, 'AMBIGUO');
});

test('combinarManos: prioridades y una sola mano', () => {
  const g = (gesto) => ({ gesto });
  assert.deepEqual(combinarManos(g('PUNO'), g('PUNO')), { simbolo: 'AMBOS_PUNOS', tipo: 'parada' });
  assert.equal(combinarManos(undefined, undefined).tipo, 'perdida');
  assert.equal(combinarManos(g('PALMA_ARRIBA'), undefined).simbolo, 'IZQ_PALMA_ARRIBA');   // basta una mano
  assert.equal(combinarManos(undefined, g('VICTORIA')).simbolo, 'DER_VICTORIA');
  assert.equal(combinarManos(g('PALMA_ARRIBA'), g('PINZA_OK')).simbolo, 'CONFLICTO');
  assert.equal(combinarManos(g('PALMA_ARRIBA'), g('PALMA_ABIERTA')).simbolo, 'IZQ_PALMA_ARRIBA');
  assert.equal(combinarManos(g('PUNO'), g('INDICE_ARRIBA')).simbolo, 'DER_INDICE_ARRIBA');
  assert.equal(combinarManos(g('PUNO'), g('PALMA_ABIERTA')).simbolo, 'NEUTRO');
  assert.equal(combinarManos(g('AMBIGUO'), g('PUNO')).tipo, 'perdida');
});

// Mano real: el índice un poco curvo y el medio medio cerrado ("dudosos") deben seguir contando como índice.
function indiceImperfecto(inclinacionAbajo = false) {
  const lm = manoSintetica(SOLO_INDICE);
  const P = (u, v) => ({ x: 0.5 + 0.2 * u, y: 0.75 - 0.2 * v, z: 0 });
  lm[8] = P(0.0, 1.68);                         // punta del índice desviada: ángulo PIP ≈ 140° (dudoso)
  lm[10] = P(0, 1.3); lm[11] = P(0.1, 1.4); lm[12] = P(0.21, 1.51);   // medio a medio cerrar (dudoso)
  if (inclinacionAbajo) lm.forEach((p) => { p.x = 1 - p.x; p.y = 1.5 - p.y; });
  return lm;
}

test('brazo: índice imperfecto de una mano real se reconoce', () => {
  const m = medirMano(indiceImperfecto(), { umbrales: UMBRALES });
  assert.notEqual(m.dedos.indice, 'ext');
  assert.notEqual(m.dedos.medio, 'dob');
  assert.equal(clasificarMano(indiceImperfecto(), 'Right', op()).gesto, 'INDICE_ARRIBA');
  assert.equal(clasificarMano(indiceImperfecto(true), 'Right', op()).gesto, 'INDICE_ABAJO');
});

test('brazo: si la cámara etiqueta la mano como izquierda, el índice vertical también mueve el brazo', () => {
  assert.equal(izq(SOLO_INDICE), 'INDICE_ARRIBA');
  assert.equal(izq({ ...SOLO_INDICE, inclinacion: 180 }), 'INDICE_ABAJO');
  assert.equal(combinarManos({ gesto: 'INDICE_ARRIBA' }, null).simbolo, 'IZQ_INDICE_ARRIBA');
  assert.equal(izq({ ...SOLO_INDICE, inclinacion: 90 }), 'INDICE_DERECHA');   // de lado sigue siendo rotar
});
