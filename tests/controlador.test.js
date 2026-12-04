// Pruebas del controlador de comandos con reloj y adaptador falsos (deterministas, sin red).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG } from '../assets/js/sensores/config.js';
import { crearControlador } from '../assets/js/sensores/command-controller.js';

const cfg = { ...CONFIG.CONTROL, PULSO_MS: CONFIG.SACUDIDA.PULSO_MS };

function montar({ falla = () => false, demora = 0 } = {}) {
  let t = 0; const timers = [];
  const reloj = {
    ahora: () => t,
    programar: (f, ms) => { const h = { at: t + ms, f }; timers.push(h); return h; },
    cancelar: (h) => { const i = timers.indexOf(h); if (i >= 0) timers.splice(i, 1); },
  };
  const enviados = []; const eventos = []; const pendientes = [];
  const adaptador = {
    tipo: 'falso',
    enviar: (nombre, modo) => {
      enviados.push([nombre, modo]);
      if (falla(nombre)) return Promise.reject(Object.assign(new Error('HTTP 500'), { status: 500 }));
      if (!demora) return Promise.resolve({ status: 200 });
      return new Promise((ok) => pendientes.push(() => ok({ status: 200 })));
    },
  };
  const c = crearControlador({ config: cfg, gestos: CONFIG.GESTOS, adaptador, reloj, notificar: (tipo, d) => eventos.push([tipo, d]) });
  const avanzar = async (ms) => {
    t += ms;
    for (const h of [...timers].sort((a, b) => a.at - b.at)) if (h.at <= t) { reloj.cancelar(h); h.f(); }
    await new Promise((r) => setImmediate(r));
  };
  const muestra = async (gesto, ms = 50, extra = {}) => { await avanzar(ms); c.actualizar({ t, gesto, ...extra }); await new Promise((r) => setImmediate(r)); };
  const soltarRespuestas = async () => { while (pendientes.length) pendientes.shift()(); await new Promise((r) => setImmediate(r)); };
  return { c, enviados, eventos, avanzar, muestra, soltarRespuestas, t: () => t };
}

test('desarmado no envía nada', async () => {
  const m = montar();
  for (let i = 0; i < 10; i++) await m.muestra('ADELANTE');
  assert.equal(m.enviados.length, 0);
});

test('armar exige neutral', async () => {
  const m = montar();
  await m.muestra('ADELANTE');
  assert.equal(m.c.armar().ok, false);
  await m.muestra('NEUTRAL');
  assert.equal(m.c.armar().ok, true);
});

test('envío por transición con estabilidad de 250 ms (sin ráfagas)', async () => {
  const m = montar();
  await m.muestra('NEUTRAL'); m.c.armar();
  for (let i = 0; i < 4; i++) await m.muestra('ADELANTE', 50);    // 200 ms: aún no estable
  assert.equal(m.enviados.length, 0);
  for (let i = 0; i < 10; i++) await m.muestra('ADELANTE', 50);
  assert.deepEqual(m.enviados, [['AVANZAR', 'continuo']]);           // una sola vez
  await m.muestra('NEUTRAL');
  assert.deepEqual(m.enviados.at(-1), ['DETENER', 'toque']);         // neutral detiene al instante
  assert.equal(m.enviados.length, 2);
});

test('conflicto y datos inválidos detienen; inválido además desarma', async () => {
  const m = montar();
  await m.muestra('NEUTRAL'); m.c.armar();
  for (let i = 0; i < 8; i++) await m.muestra('DERECHA');
  await m.muestra('CONFLICTO');
  assert.deepEqual(m.enviados.map((e) => e[0]), ['GIRAR_DERECHA', 'DETENER']);
  for (let i = 0; i < 8; i++) await m.muestra('DERECHA');
  await m.muestra(null, 50, { valido: false });
  assert.equal(m.c.estado().armado, false);
  assert.deepEqual(m.enviados.map((e) => e[0]), ['GIRAR_DERECHA', 'DETENER', 'GIRAR_DERECHA', 'DETENER']);
});

test('sacudida: pulso + DETENER a 500 ms, suspende orientación y exige neutral', async () => {
  const m = montar();
  await m.muestra('NEUTRAL'); m.c.armar();
  m.c.sacudida('SACUDIDA_ARRIBA', m.t());
  await m.avanzar(0);
  assert.deepEqual(m.enviados, [['SUBIR_BRAZO', 'toque']]);
  for (let i = 0; i < 8; i++) await m.muestra('ADELANTE');           // 400 ms: suspendida por el pulso
  assert.equal(m.enviados.length, 1);
  await m.avanzar(150);
  assert.deepEqual(m.enviados.at(-1), ['DETENER', 'toque']);
  for (let i = 0; i < 10; i++) await m.muestra('ADELANTE');          // sin neutral no rearma la inclinación
  assert.equal(m.enviados.length, 2);
  for (let i = 0; i < 6; i++) await m.muestra('NEUTRAL');
  for (let i = 0; i < 8; i++) await m.muestra('ADELANTE');
  assert.deepEqual(m.enviados.at(-1), ['AVANZAR', 'continuo']);
});

test('soltar habilitación desarma y pide DETENER; no reanuda', async () => {
  const m = montar();
  await m.muestra('NEUTRAL'); m.c.armar();
  for (let i = 0; i < 8; i++) await m.muestra('ATRAS');
  m.c.desarmar('Se soltó la habilitación');
  await m.avanzar(0);
  for (let i = 0; i < 8; i++) await m.muestra('ATRAS');
  assert.deepEqual(m.enviados.map((e) => e[0]), ['RETROCEDER', 'DETENER']);
});

test('DETENER tiene prioridad sobre una orden en curso y la cola se descarta', async () => {
  const m = montar({ demora: 1 });
  await m.muestra('NEUTRAL'); m.c.armar();
  for (let i = 0; i < 8; i++) await m.muestra('ADELANTE');           // AVANZAR en vuelo (sin respuesta)
  for (let i = 0; i < 8; i++) await m.muestra('NEUTRAL');           // DETENER sale aunque AVANZAR no responda
  assert.deepEqual(m.enviados.map((e) => e[0]), ['AVANZAR', 'DETENER']);
  await m.soltarRespuestas();
  // AVANZAR se acusó después del DETENER: se repite DETENER una vez por posible desorden en el servidor.
  assert.deepEqual(m.enviados.map((e) => e[0]), ['AVANZAR', 'DETENER', 'DETENER']);
  assert.ok(m.eventos.some(([t, d]) => t === 'tardia' && d.nombre === 'AVANZAR'));
});

test('error HTTP: ERROR, desarma, intenta DETENER una vez y exige rearme manual', async () => {
  const m = montar({ falla: (n) => n === 'AVANZAR' });
  await m.muestra('NEUTRAL'); m.c.armar();
  for (let i = 0; i < 8; i++) await m.muestra('ADELANTE');
  await m.avanzar(0);
  const e = m.c.estado();
  assert.equal(e.armado, false); assert.ok(e.error);
  assert.deepEqual(m.enviados.map((x) => x[0]), ['AVANZAR', 'DETENER']);
  assert.equal(m.c.armar().ok, false);                                // no rearma solo
  m.c.reconocerError();
  await m.muestra('NEUTRAL');
  assert.equal(m.c.armar().ok, true);
});

test('si también falla el DETENER no hay bucle de reintentos', async () => {
  const m = montar({ falla: () => true });
  await m.muestra('NEUTRAL'); m.c.armar();
  for (let i = 0; i < 8; i++) await m.muestra('IZQUIERDA');
  await m.avanzar(10); await m.avanzar(10);
  assert.deepEqual(m.enviados.map((x) => x[0]), ['GIRAR_IZQUIERDA', 'DETENER']);
});

test('botones táctiles: mantener envía continuo y DETENER al soltar; bloqueados si está armado', async () => {
  const m = montar();
  await m.muestra('NEUTRAL');
  assert.ok(m.c.pulsarBoton('ABRIR_PALA', 'mantener').ok);
  await m.avanzar(0);
  m.c.soltarBoton();
  await m.avanzar(0);
  assert.ok(m.c.pulsarBoton('LUCES', 'toque').ok);
  await m.avanzar(0);
  assert.deepEqual(m.enviados, [['ABRIR_PALA', 'continuo'], ['DETENER', 'toque'], ['LUCES', 'toque']]);
  m.c.armar();
  assert.equal(m.c.pulsarBoton('SONIDO', 'toque').ok, false);
});
