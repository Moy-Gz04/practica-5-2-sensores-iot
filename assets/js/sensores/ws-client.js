// Canal WSS del módulo de sensores: se monta sobre el WebSocket ÚNICO de la plataforma (servicios/socket.js),
// el mismo que usan CONTROL, GESTOS y MONITOREO. No abre otra conexión: solo filtra lo que le importa.
// Eventos reales: estado_actual · movimiento · mantener · soltar · demo_* · error · prueba_finalizada · acceso_revocado.

const FASES = { en_linea: 'abierto', conectando: 'conectando', reconectando: 'reconectando', desconectado: 'cerrado' };

/**
 * @param {object} p
 * @param {object} p.socket       módulo servicios/socket.js (inyectado para no acoplarse)
 * @param {() => number} p.idVehiculo
 * @param {Function} p.alEvento   (evento) solo de la unidad elegida, sin pong
 * @param {Function} p.alEstado   (fase, detalle) — abierto · conectando · reconectando · cerrado
 */
export function crearCanalSensores({ socket, idVehiculo, alEvento, alEstado }) {
  const quitar = [
    socket.alMensaje((m) => {
      if (!m || typeof m !== 'object' || typeof m.evento !== 'string' || m.evento === 'pong') return;
      if (m.id_vehiculo !== undefined && Number(m.id_vehiculo) !== Number(idVehiculo())) return;
      alEvento(m);
    }),
    socket.alCambiarEstado((e) => alEstado(FASES[e.fase] ?? e.fase, e.detalle)),
  ];
  return Object.freeze({
    abierto: () => socket.abierto(),
    /** Prueba D: corta el canal y deja actuar la reconexión automática de la plataforma. */
    simularCaida: () => socket.forzarReconexion(),
    cerrar: () => quitar.forEach((f) => f()),
  });
}
