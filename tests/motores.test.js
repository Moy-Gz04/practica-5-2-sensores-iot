// Pruebas unitarias con muestras sintéticas (node --test). No necesitan navegador, red ni teléfono.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../assets/js/sensores/config.js';
import * as O from '../assets/js/sensores/orientation-engine.js';
import * as S from '../assets/js/sensores/shake-engine.js';

const OR = CONFIG.ORIENTACION;
const cal = { alpha: 0, beta: 30, gamma: 0 };
const gesto = (m, previo) => O.interpretar(O.relativo(m, cal), OR, previo).gesto;

test('normalización circular y cruce 359°/0°', () => {
  assert.equal(O.normalizar(190), -170);
  assert.equal(O.normalizar(-180), 180);
  assert.equal(O.diferenciaCircular(1, 359), 2);
  assert.equal(O.diferenciaCircular(359, 1), -2);
  assert.ok(Math.abs(O.mediaCircular([358, 2, 0]) - 0) < 1e-9);
});

test('neutral, ruido dentro de la zona muerta y límites', () => {
  assert.equal(gesto({ alpha: 0, beta: 30, gamma: 0 }), 'NEUTRAL');
  assert.equal(gesto({ alpha: 5, beta: 25, gamma: -6 }), 'NEUTRAL');       // ruido
  assert.equal(gesto({ alpha: 0, beta: 20, gamma: 0 }), 'NEUTRAL');        // justo 10°: no supera
  assert.equal(gesto({ alpha: 0, beta: 19.9, gamma: 0 }), 'ADELANTE');
});

test('mapa de ejes: avance, orugas y cabina', () => {
  assert.equal(gesto({ alpha: 0, beta: 15, gamma: 0 }), 'ADELANTE');
  assert.equal(gesto({ alpha: 0, beta: 45, gamma: 0 }), 'ATRAS');
  assert.equal(gesto({ alpha: 0, beta: 30, gamma: 20 }), 'DERECHA');
  assert.equal(gesto({ alpha: 0, beta: 30, gamma: -20 }), 'IZQUIERDA');
  assert.equal(gesto({ alpha: 20, beta: 30, gamma: 0 }), 'CABINA_IZQ');
  assert.equal(gesto({ alpha: 340, beta: 30, gamma: 0 }), 'CABINA_DER');  // −20° pasando por 0°
});

test('cruce 359°/0° no dispara cabina', () => {
  const c = { alpha: 359, beta: 30, gamma: 0 };
  assert.equal(O.interpretar(O.relativo({ alpha: 3, beta: 30, gamma: 0 }, c), OR).gesto, 'NEUTRAL');
});

test('histéresis: se suelta 3° antes', () => {
  assert.equal(gesto({ alpha: 0, beta: 30, gamma: 8 }, 'DERECHA'), 'DERECHA');
  assert.equal(gesto({ alpha: 0, beta: 30, gamma: 8 }, 'NEUTRAL'), 'NEUTRAL');
  assert.equal(gesto({ alpha: 0, beta: 30, gamma: 6.9 }, 'DERECHA'), 'NEUTRAL');
});

test('conflicto e inválidos', () => {
  assert.equal(gesto({ alpha: 0, beta: 10, gamma: 20 }), 'CONFLICTO');
  assert.equal(gesto({ alpha: null, beta: null, gamma: 0 }), 'INVALIDO');
  assert.equal(gesto({ alpha: null, beta: 30, gamma: 0 }), 'NEUTRAL');     // sin alpha: solo se pierde la cabina
});

test('calibración: promedia y rechaza movimiento', () => {
  const q = Array.from({ length: 10 }, (_, i) => ({ alpha: i % 2 ? 359.5 : 0.5, beta: 30 + (i % 3) * 0.2, gamma: 1 }));
  const r = O.calibrar(q);
  assert.ok(r.ok);
  assert.ok(Math.abs(r.calibracion.alpha) < 1);
  const mov = q.map((m, i) => ({ ...m, beta: 30 + i * 2 }));
  assert.equal(O.calibrar(mov).ok, false);
  assert.equal(O.calibrar([{ beta: null, gamma: null }, { beta: null, gamma: null }, { beta: null, gamma: null }]).ok, false);
});

test('filtro paso bajo respeta el cruce circular', () => {
  const f = O.filtrar({ cabeceo: 0, alabeo: 0, giro: 179 }, { cabeceo: 10, alabeo: 0, giro: -179 }, 0.5);
  assert.equal(f.cabeceo, 5);
  assert.ok(Math.abs(Math.abs(f.giro) - 180) < 1e-9);                         // a medio camino por el lado corto
});

// ---------- sacudidas ----------
const SC = CONFIG.SACUDIDA;
function correr(serie) {                // serie: [[t, av], ...]
  let e = S.estadoInicial(); const gestos = [];
  for (const [t, av] of serie) { const r = S.procesar(e, t, av, SC); e = r.estado; if (r.gesto) gestos.push([t, r.gesto]); }
  return gestos;
}
const perfil = (signo, picoMs = 140, inicio = 0) => {
  const s = [];
  for (let t = 0; t <= 600; t += 16) {
    const x = t - inicio;
    const av = x < 0 ? 0 : x < picoMs ? 8 * signo : x < 2 * picoMs ? -6 * signo : 0;
    s.push([t, av]);
  }
  return s;
};

test('vector arriba: plano y de pie', () => {
  const p = S.vectorArriba(0, 0), d = S.vectorArriba(90, 0);
  assert.ok(Math.abs(p.z - 1) < 1e-9 && Math.abs(d.y - 1) < 1e-9);
});

test('sacudida arriba y abajo se reconocen una sola vez (el frenado no cuenta)', () => {
  assert.deepEqual(correr(perfil(1)).map((g) => g[1]), ['SACUDIDA_ARRIBA']);
  assert.deepEqual(correr(perfil(-1)).map((g) => g[1]), ['SACUDIDA_ABAJO']);
});

test('vibración demasiado rápida o sin frenado no dispara', () => {
  assert.equal(correr(perfil(1, 40)).length, 0);                               // frenado a 40 ms
  const lenta = []; for (let t = 0; t <= 800; t += 16) lenta.push([t, t < 500 ? 6 : 0]);
  assert.equal(correr(lenta).length, 0);
  const quieto = []; for (let t = 0; t <= 800; t += 16) quieto.push([t, (Math.sin(t) * 1.5)]);
  assert.equal(correr(quieto).length, 0);                                     // ruido de mano < umbral
});

test('bloqueo de 800 ms entre sacudidas', () => {
  const dos = perfil(1).concat(perfil(1, 140, 0).map(([t, a]) => [t + 400, a]));
  assert.equal(correr(dos).length, 1);
  const lejos = perfil(1).concat(perfil(1).map(([t, a]) => [t + 1200, a]));
  assert.equal(correr(lejos).length, 2);
});

test('aceleración vertical con gravedad estimada y validación', () => {
  const o = { beta: 90, gamma: 0 };
  const reposo = Array.from({ length: 8 }, () => [{ accG: { x: 0, y: 9.8, z: 0 } }, o]);
  const v = S.validarGravedad(reposo, SC);
  assert.ok(v.fiable && v.signo === 1);
  const r = S.aceleracionVertical({ acc: null, accG: { x: 0, y: 15.8, z: 0 } }, o, SC, v);
  assert.equal(r.fuente, 'estimada'); assert.ok(Math.abs(r.valor - 5.99) < 0.01);
  const inv = Array.from({ length: 8 }, () => [{ accG: { x: 0, y: -9.8, z: 0 } }, o]);
  assert.equal(S.validarGravedad(inv, SC).signo, -1);                         // ejes invertidos (iOS antiguos)
  assert.equal(S.validarGravedad([[{ accG: { x: 3, y: 3, z: 3 } }, o]], SC).fiable, false);
  assert.equal(S.aceleracionVertical({ acc: null, accG: null }, o, SC, v).valor, null);
});
