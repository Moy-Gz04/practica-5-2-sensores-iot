// Cliente WSS del backend: wss://<host>/ws/vehiculos/{id}?token=<Bearer>. Sin DOM.
// Eventos reales (todos traen evento, id_vehiculo, timestamp): estado_actual · movimiento · mantener · soltar ·
// demo_* · error · pong · prueba_finalizada · acceso_revocado.
// Cierres del servidor: 4401 sin sesión · 4403 sin permiso · 4404 no existe → no se reintenta.
// La reconexión NO rearma el control ni reenvía órdenes: solo vuelve a escuchar.

const CIERRES_DEFINITIVOS = new Set([4401, 4403, 4404]);

/**
 * @param {object} p
 * @param {() => string} p.url          construye la URL (lee el token vigente en cada intento)
 * @param {number} p.idVehiculo         se descartan eventos de otras unidades
 * @param {Function} p.alEvento         (evento) para mensajes válidos de esta unidad
 * @param {Function} p.alEstado         (estado, detalle) — conectando · abierto · reconectando · cerrado · fallido
 * @param {object} p.opciones           { PING_MS, REINTENTOS, ESPERA_BASE_MS, ESPERA_MAX_MS }
 */
export function crearClienteWs({ url, idVehiculo, alEvento, alEstado, opciones, WebSocketImpl = globalThis.WebSocket }) {
  let ws = null, estado = 'cerrado', intentos = 0, temporizador = null, ping = null, manual = false;

  const cambiar = (e, detalle = '') => { estado = e; alEstado?.(e, detalle); };
  const limpiar = () => { clearTimeout(temporizador); clearInterval(ping); temporizador = null; ping = null; };

  function abrir() {
    limpiar();
    cambiar(intentos === 0 ? 'conectando' : 'reconectando', intentos ? `intento ${intentos}/${opciones.REINTENTOS}` : '');
    let socket;
    try { socket = new WebSocketImpl(url()); } catch (e) { return programar(`No se pudo abrir: ${e.message}`); }
    ws = socket;
    socket.onopen = () => {
      if (ws !== socket) return;
      intentos = 0;
      cambiar('abierto');
      ping = setInterval(() => { try { socket.send('ping'); } catch { /* se detecta en onclose */ } }, opciones.PING_MS);
    };
    socket.onmessage = (m) => {
      if (ws !== socket) return;
      let ev;
      try { ev = JSON.parse(m.data); } catch { return; }
      if (!ev || typeof ev !== 'object' || typeof ev.evento !== 'string') return;
      if (ev.id_vehiculo !== undefined && Number(ev.id_vehiculo) !== Number(idVehiculo)) return;
      alEvento?.(ev);
    };
    socket.onerror = () => { /* el navegador no da detalle; se resuelve en onclose */ };
    socket.onclose = (c) => {
      if (ws !== socket) return;
      ws = null; clearInterval(ping); ping = null;
      if (manual) return cambiar('cerrado');
      if (CIERRES_DEFINITIVOS.has(c.code)) return cambiar('fallido', `cierre ${c.code}${c.reason ? `: ${c.reason}` : ''}`);
      programar(`cierre ${c.code || 'sin código'}`);
    };
  }

  function programar(detalle) {
    if (intentos >= opciones.REINTENTOS) return cambiar('fallido', `${detalle}; sin más reintentos`);
    const espera = Math.min(opciones.ESPERA_BASE_MS * 2 ** intentos, opciones.ESPERA_MAX_MS);
    intentos++;
    cambiar('reconectando', `${detalle}; reintento en ${Math.round(espera / 1000)} s (${intentos}/${opciones.REINTENTOS})`);
    temporizador = setTimeout(abrir, espera);
  }

  return Object.freeze({
    conectar() { manual = false; intentos = 0; if (ws) { const v = ws; ws = null; try { v.close(1000); } catch { /* nada */ } } abrir(); },
    desconectar() { manual = true; limpiar(); const v = ws; ws = null; try { v?.close(1000, 'cierre manual'); } catch { /* nada */ } cambiar('cerrado'); },
    /** Solo para la prueba D: cierra el socket como si se cayera la red (dispara la reconexión). */
    simularCaida() { try { ws?.close(4000, 'caída simulada'); } catch { /* nada */ } },
    estado: () => estado,
  });
}
