import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ControladorComandos, ESTADOS } from '../assets/js/cv/command-controller.js';
import { MAPA_GESTOS, TIEMPOS } from '../assets/js/cv/config-cv.js';

const flush = () => new Promise((r) => setImmediate(r));
const S = {
  neutro: { simbolo: 'NEUTRO', tipo: 'neutro' },
  avanzar: { simbolo: 'IZQ_PALMA_ARRIBA', tipo: 'accion' },
  atras: { simbolo: 'IZQ_PALMA_ABAJO', tipo: 'accion' },
  puños: { simbolo: 'AMBOS_PUNOS', tipo: 'parada' },
  conflicto: { simbolo: 'CONFLICTO', tipo: 'conflicto' },
  perdida: { simbolo: 'MANO_PERDIDA', tipo: 'perdida' },
};

function crear({ falla = () => false, diferir = false } = {}) {
  const enviados = [], eventos = [], pendientes = [];
  const enviar = (cmd) => {
    enviados.push(cmd);
    if (diferir) return new Promise((ok, mal) => pendientes.push({ cmd, ok, mal }));
    return falla(cmd) ? Promise.reject(new Error('HTTP 500')) : Promise.resolve({ status: 200, datos: {} });
  };
  const c = new ControladorComandos({ mapa: MAPA_GESTOS, tiempos: TIEMPOS, enviar, alEvento: (e) => eventos.push(e) });
  return { c, enviados, eventos, pendientes };
}

/** Repite un símbolo cada 33 ms (≈30 FPS) desde t0 hasta t1. */
async function mantener(c, simbolo, t0, t1) {
  for (let t = t0; t <= t1; t += 33) c.actualizar(simbolo, t);
  await flush();
  return t1 + 33;
}

async function armado(opciones) {
  const x = crear(opciones);
  x.c.iniciar();
  x.c.armar();
  const t = await mantener(x.c, S.neutro, 0, 300); // pasa por neutro
  return { ...x, t };
}

test('inicia DESARMADO e ignora gestos; armar exige LOCAL', () => {
  const { c, enviados } = crear();
  assert.equal(c.estado, ESTADOS.DESARMADO);
  c.actualizar(S.avanzar, 0); c.actualizar(S.avanzar, 1000);
  assert.equal(enviados.length, 0);
  assert.throws(() => c.armar());
});

test('modo local simula y no envía', async () => {
  const { c, enviados, eventos } = crear();
  c.iniciar();
  let t = await mantener(c, S.neutro, 0, 300);
  t = await mantener(c, S.avanzar, t, t + 600);
  assert.equal(enviados.length, 0);
  assert.equal(eventos.filter((e) => e.tipo === 'simulado' && e.comando === 'AVANZAR').length, 1);
});

test('filtro de 250 ms y sin ráfagas: un gesto sostenido = una solicitud', async () => {
  const { c, enviados, t } = await armado();
  c.actualizar(S.avanzar, t); c.actualizar(S.avanzar, t + 200);
  await flush();
  assert.equal(enviados.length, 0, 'antes de 250 ms no se envía');
  await mantener(c, S.avanzar, t + 233, t + 3000);
  assert.deepEqual(enviados, ['AVANZAR']);
});

test('un gesto estable se envía directo al habilitar (sin pasar por neutro)', async () => {
  const { c, enviados } = crear();
  c.iniciar(); c.armar();
  await mantener(c, S.avanzar, 0, 1000);
  assert.deepEqual(enviados, ['AVANZAR']);
});

test('pérdida de una mano 200 ms → DETENER una sola vez', async () => {
  const { c, enviados, t } = await armado();
  let u = await mantener(c, S.avanzar, t, t + 400);
  c.actualizar(S.perdida, u); c.actualizar(S.perdida, u + 150);
  await flush();
  assert.deepEqual(enviados, ['AVANZAR']);
  u = await mantener(c, S.perdida, u + 200, u + 2000);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('ambos puños → DETENER inmediato y sin repetir', async () => {
  const { c, enviados, t } = await armado();
  const u = await mantener(c, S.avanzar, t, t + 400);
  c.actualizar(S.puños, u);
  await flush();
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
  await mantener(c, S.puños, u + 33, u + 1000);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('conflicto entre manos → DETENER', async () => {
  const { c, enviados, t } = await armado();
  const u = await mantener(c, S.avanzar, t, t + 400);
  c.actualizar(S.conflicto, u);
  await flush();
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('cambio de dirección: el nuevo comando reemplaza al anterior, una sola vez', async () => {
  const { c, enviados, t } = await armado();
  const u = await mantener(c, S.avanzar, t, t + 400);
  await mantener(c, S.atras, u, u + 1000);
  assert.deepEqual(enviados, ['AVANZAR', 'RETROCEDER']);
});

test('volver a neutro detiene el movimiento activo', async () => {
  const { c, enviados, t } = await armado();
  const u = await mantener(c, S.avanzar, t, t + 400);
  await mantener(c, S.neutro, u, u + 400);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});

test('respuesta tardía tras STOP se ignora y no se reanuda', async () => {
  const { c, enviados, eventos, pendientes, t } = await armado({ diferir: true });
  await mantener(c, S.avanzar, t, t + 400);
  assert.equal(c.estado, ESTADOS.ENVIANDO);
  c.detener('botón');
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
  pendientes[0].ok({ status: 200 });
  await flush();
  assert.ok(eventos.some((e) => e.tipo === 'ignorado_tardio' && e.comando === 'AVANZAR'));
  assert.equal(c.activo, 'DETENER');
});

test('error HTTP → ERROR, intenta STOP, no reenvía y exige rearme manual', async () => {
  const { c, enviados, t } = await armado({ falla: (cmd) => cmd === 'AVANZAR' });
  await mantener(c, S.avanzar, t, t + 400);
  await flush();
  assert.equal(c.estado, ESTADOS.ERROR);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
  await mantener(c, S.avanzar, t + 500, t + 3000);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER'], 'en ERROR no se envía nada');
  assert.throws(() => c.armar());
  c.reconocerError();
  assert.equal(c.estado, ESTADOS.LOCAL);
  c.armar();
  assert.equal(c.estado, ESTADOS.ARMADO);
});

test('fallo de WSS armado → ERROR y STOP por REST; sin canal no se afirma STOP', async () => {
  const { c, enviados, eventos } = await armado({ falla: () => true });
  await c.fallo('WSS desconectado');
  assert.equal(c.estado, ESTADOS.ERROR);
  assert.deepEqual(enviados, ['DETENER']);
  assert.ok(eventos.some((e) => e.tipo === 'error' && e.motivo === 'STOP no confirmado por HTTP'));
});

test('apagar cámara: DETENER y DESARMADO', async () => {
  const { c, enviados, t } = await armado();
  await mantener(c, S.avanzar, t, t + 400);
  await c.apagar('cámara cerrada');
  assert.equal(c.estado, ESTADOS.DESARMADO);
  assert.deepEqual(enviados, ['AVANZAR', 'DETENER']);
});
