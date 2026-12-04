// Controlador de comandos: filtro temporal (estabilidad), arbitraje y seguridad. SIN DOM y SIN red:
// el envío real lo hace un ADAPTADOR inyectado ({ tipo, enviar(nombre, modo) → Promise }), así que el mismo
// controlador sirve en modo local, con el cliente REST de esta app o con el de CONTROL (DIP).
//
// Reglas:
//  - Envío por TRANSICIÓN (nunca por muestra de sensor); un solo movimiento activo.
//  - DETENER tiene prioridad: sale al instante aunque haya otra solicitud en curso y la cola se descarta.
//  - Respuestas que llegan después de un DETENER no reactivan nada (no se reanuda solo). Si una orden de
//    movimiento se acusa DESPUÉS de un DETENER, se repite DETENER una vez (el servidor pudo procesarlas en desorden).
//  - Error de envío → ERROR: desarma, intenta DETENER una vez y exige rearme manual.
//  - Tras una sacudida o al armar, la inclinación solo vuelve a mandar después de una neutral estable.

export const relojSistema = Object.freeze({
  ahora: () => performance.now(),
  programar: (f, ms) => setTimeout(f, ms),
  cancelar: (h) => clearTimeout(h),
});

/** Adaptador para el modo LOCAL: interpreta y registra, nunca sale a la red. */
export function crearAdaptadorLocal() {
  return Object.freeze({ tipo: 'local', enviar: async (nombre, modo) => ({ simulado: true, nombre, modo }) });
}

/**
 * @param {object} p
 * @param {object} p.config    { ESTABILIDAD_MS, MODO_MOVIMIENTO, PULSO_MS }
 * @param {object} p.gestos    gesto → nombre de comando del catálogo
 * @param {object} p.adaptador { tipo, enviar(nombre, modo) }
 * @param {object} [p.reloj]   { ahora, programar, cancelar } (inyectable en pruebas)
 * @param {Function} [p.notificar] (tipo, datos) — solicitud · respuesta · tardia · error · desarmado · estado
 */
export function crearControlador({ config, gestos, adaptador, reloj = relojSistema, notificar = () => {} }) {
  let ad = adaptador;
  let seq = 0;
  let enVuelo = 0;
  const st = {
    armado: false, error: null,
    candidato: 'NEUTRAL', desde: 0, efectivo: 'NEUTRAL',
    requiereNeutral: true,
    ultimoSolicitado: 'DETENER', cola: null, gen: 0,
    pulso: null, boton: null, stopPendiente: false,
  };

  const instantanea = () => ({
    armado: st.armado, enviando: enVuelo > 0, error: st.error, candidato: st.candidato, efectivo: st.efectivo,
    requiereNeutral: st.requiereNeutral, pulso: st.pulso !== null, boton: st.boton,
    ultimoSolicitado: st.ultimoSolicitado, adaptador: ad.tipo,
  });
  const emitir = (tipo, datos = {}) => { try { notificar(tipo, datos, instantanea()); } catch { /* la UI no rompe el control */ } };

  function despachar(nombre, modo) {
    const gen = st.gen, id = ++seq, t0 = reloj.ahora();
    const adaptadorUsado = ad;                    // fijo al despachar: cambiar de modo no desvía una orden ya pedida
    st.ultimoSolicitado = nombre;
    enVuelo++;
    emitir('solicitud', { id, nombre, modo });
    Promise.resolve()
      .then(() => adaptadorUsado.enviar(nombre, modo))
      .then((resultado) => {
        enVuelo--;
        const ms = Math.round(reloj.ahora() - t0);
        if (nombre === 'DETENER') st.stopPendiente = false;
        if (gen !== st.gen && nombre !== 'DETENER') {
          emitir('tardia', { id, nombre, ms, resultado });
          // Pudo procesarse DESPUÉS del DETENER: se repite DETENER para que el último estado sea "detenido".
          if (st.ultimoSolicitado === 'DETENER') despachar('DETENER', 'toque');
          return;
        }
        emitir('respuesta', { id, nombre, ms, resultado });
        if (st.cola && (st.armado || st.boton)) { const c = st.cola; st.cola = null; solicitar(c.nombre, c.modo); }
        else emitir('estado');
      }, (err) => {
        enVuelo--;
        const ms = Math.round(reloj.ahora() - t0);
        if (gen !== st.gen && nombre !== 'DETENER') { emitir('tardia', { id, nombre, ms, error: err }); return; }
        fallo(err, nombre, id, ms);
      });
  }

  function solicitar(nombre, modo, { forzar = false } = {}) {
    if (nombre === 'DETENER') {
      if (!forzar && st.ultimoSolicitado === 'DETENER') return;
      st.gen++; st.cola = null;                   // invalida respuestas y colas anteriores
      return despachar('DETENER', 'toque');
    }
    if (!forzar && nombre === st.ultimoSolicitado) return;
    if (enVuelo > 0) { st.cola = { nombre, modo }; st.ultimoSolicitado = nombre; return; }
    despachar(nombre, modo);
  }

  function cancelarPulso() { if (st.pulso !== null) { reloj.cancelar(st.pulso); st.pulso = null; } }

  function fallo(err, nombre, id, ms) {
    const mensaje = err?.message || String(err);
    const yaEraStop = nombre === 'DETENER';
    st.armado = false; st.boton = null; st.cola = null; st.requiereNeutral = true;
    cancelarPulso();
    st.error = mensaje;
    if (yaEraStop) st.stopPendiente = true;
    emitir('error', { id, nombre, ms, mensaje, tipo: err?.tipo, status: err?.status });
    if (!yaEraStop) { st.gen++; st.stopPendiente = true; despachar('DETENER', 'toque'); }   // un solo intento
  }

  function aplicar(t) {
    if (!st.armado) return;
    const nombre = gestos[st.efectivo];
    if (!nombre) return;
    solicitar(nombre, nombre === 'DETENER' ? 'toque' : config.MODO_MOVIMIENTO);
  }

  return Object.freeze({
    estado: instantanea,

    /** Cambia el adaptador (local ↔ REST). Solo desarmado y sin solicitudes en curso. */
    usarAdaptador(nuevo) {
      if (st.armado || st.boton) throw new Error('Desarma antes de cambiar de modo');
      ad = nuevo; st.ultimoSolicitado = 'DETENER'; st.cola = null; st.gen++;
      emitir('estado');
    },

    /** Muestra de orientación interpretada. valido=false → INVALIDO (desarma). */
    actualizar({ t, gesto, valido = true, sacudidaOcupada = false }) {
      const g = valido ? gesto : 'INVALIDO';
      if (g !== st.candidato) { st.candidato = g; st.desde = t; }
      const estable = t - st.desde >= config.ESTABILIDAD_MS;
      if (g === 'INVALIDO') {
        st.efectivo = 'INVALIDO';
        if (st.armado) this.desarmar('Datos de sensor inválidos u obsoletos');
        return instantanea();
      }
      if (st.pulso !== null || sacudidaOcupada) return instantanea();   // orientación suspendida
      if (g === 'NEUTRAL') { st.efectivo = 'NEUTRAL'; if (estable) st.requiereNeutral = false; }
      else if (g === 'CONFLICTO') st.efectivo = 'CONFLICTO';
      else if (estable && !st.requiereNeutral) st.efectivo = g;
      aplicar(t);
      return instantanea();
    },

    /** Sacudida confirmada por el motor: pulso (comando + DETENER a los PULSO_MS). */
    sacudida(gesto, t) {
      st.requiereNeutral = true; st.efectivo = 'NEUTRAL'; st.candidato = gesto; st.desde = t;
      if (!st.armado || st.pulso !== null) return instantanea();
      const nombre = gestos[gesto];
      if (!nombre) return instantanea();
      solicitar(nombre, 'toque', { forzar: true });
      st.pulso = reloj.programar(() => {
        st.pulso = null;
        solicitar('DETENER', 'toque', { forzar: true });
      }, config.PULSO_MS);
      return instantanea();
    },

    /** Habilitación mantenida: arma solo en neutral y sin error. */
    armar() {
      if (st.error) return { ok: false, motivo: 'Hay un error: reconócelo antes de rearmar' };
      if (st.boton) return { ok: false, motivo: 'Suelta el botón del mecanismo' };
      if (st.candidato !== 'NEUTRAL') return { ok: false, motivo: 'Regresa el teléfono a la posición neutral' };
      st.armado = true; st.requiereNeutral = false; st.efectivo = 'NEUTRAL'; st.cola = null;
      if (st.stopPendiente) solicitar('DETENER', 'toque', { forzar: true });
      else st.ultimoSolicitado = 'DETENER';
      emitir('estado');
      return { ok: true };
    },

    /** Soltar habilitación, ocultar pantalla, perder sensores o cambiar de modo. */
    desarmar(motivo = 'Desarmado') {
      const estaba = st.armado || st.boton !== null || st.pulso !== null;
      st.armado = false; st.boton = null; st.cola = null; st.requiereNeutral = true;
      cancelarPulso();
      if (estaba) {
        if (st.ultimoSolicitado !== 'DETENER' || enVuelo > 0) solicitar('DETENER', 'toque', { forzar: true });
        emitir('desarmado', { motivo });
      }
      emitir('estado');
    },

    /** Botón DETENER: siempre envía, aunque lo último ya fuera DETENER. */
    detenerTodo(motivo = 'DETENER') {
      st.armado = false; st.boton = null; st.cola = null; st.requiereNeutral = true;
      cancelarPulso();
      solicitar('DETENER', 'toque', { forzar: true });
      emitir('desarmado', { motivo });
    },

    /** Botones táctiles de mecanismos restantes. tipo: 'toque' (un pulso) | 'mantener' (DETENER al soltar). */
    pulsarBoton(nombre, tipo = 'mantener') {
      if (st.error) return { ok: false, motivo: 'Hay un error: reconócelo antes de usar los botones' };
      if (st.armado) return { ok: false, motivo: 'Suelta la habilitación de gestos para usar los botones' };
      st.boton = tipo === 'mantener' ? nombre : null;
      solicitar(nombre, tipo === 'mantener' ? 'continuo' : 'toque', { forzar: true });
      return { ok: true };
    },
    soltarBoton() {
      if (!st.boton) return;
      st.boton = null;
      solicitar('DETENER', 'toque', { forzar: true });
      emitir('estado');
    },

    /** Falla externa (WSS caído, sesión revocada): ERROR + desarme + un intento de DETENER si estaba activo. */
    fallarExterno(motivo) {
      const estaba = st.armado || st.boton !== null || st.pulso !== null || st.ultimoSolicitado !== 'DETENER';
      st.armado = false; st.boton = null; st.cola = null; st.requiereNeutral = true;
      cancelarPulso();
      st.error = motivo;
      if (estaba) solicitar('DETENER', 'toque', { forzar: true });
      emitir('error', { nombre: null, mensaje: motivo, tipo: 'externo' });
    },

    reconocerError() { st.error = null; st.requiereNeutral = true; emitir('estado'); },
  });
}
