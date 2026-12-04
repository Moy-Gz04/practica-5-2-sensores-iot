// Lectura de sensores inerciales del navegador (DeviceOrientationEvent + DeviceMotionEvent). Sin DOM de la UI.
// - Orientación angular en grados: alpha (eje Z), beta (eje X), gamma (eje Y).
// - Aceleración en m/s²: acceleration (sin gravedad) y accelerationIncludingGravity.
// - Velocidad angular en grados/s: rotationRate (solo informativa).
// Cada muestra lleva tiempo MONOTÓNICO (performance.now) y su fuente: 'sensor' o 'simulada' (solo escritorio).

const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
const vec = (v) => {
  if (!v) return null;
  const x = num(v.x), y = num(v.y), z = num(v.z);
  return x === null || y === null || z === null ? null : { x, y, z };
};

export function disponibilidad(w = globalThis) {
  const DOE = w.DeviceOrientationEvent, DME = w.DeviceMotionEvent;
  return {
    seguro: !!w.isSecureContext,
    orientacion: typeof DOE === 'function',
    movimiento: typeof DME === 'function',
    requierePermiso: typeof DOE?.requestPermission === 'function' || typeof DME?.requestPermission === 'function',
  };
}

/** Ángulo de la pantalla (0 = vertical). */
export function anguloPantalla(w = globalThis) {
  const a = w.screen?.orientation?.angle ?? w.orientation ?? 0;
  return ((Math.round(Number(a) / 90) * 90) % 360 + 360) % 360;
}

export function crearGestorSensores({ ahora = () => performance.now(), w = globalThis } = {}) {
  const oyentes = { orientacion: new Set(), movimiento: new Set() };
  const ultima = { orientacion: null, movimiento: null };
  let activo = false, fuente = null;

  const emitir = (tipo, m) => { ultima[tipo] = m; oyentes[tipo].forEach((f) => f(m)); };

  function alOrientar(e) {
    emitir('orientacion', { t: ahora(), alpha: num(e.alpha), beta: num(e.beta), gamma: num(e.gamma), absoluta: !!e.absolute, fuente: 'sensor' });
  }
  function alMover(e) {
    const r = e.rotationRate;
    emitir('movimiento', {
      t: ahora(), acc: vec(e.acceleration), accG: vec(e.accelerationIncludingGravity),
      rot: r ? { alpha: num(r.alpha), beta: num(r.beta), gamma: num(r.gamma) } : null,
      intervalo: num(e.interval), fuente: 'sensor',
    });
  }

  return Object.freeze({
    /**
     * Debe llamarse DENTRO del gesto del usuario (clic). Pide los dos permisos a la vez (iOS 13+),
     * registra los listeners y devuelve { ok, motivo }.
     */
    async activar() {
      const d = disponibilidad(w);
      if (!d.seguro) return { ok: false, motivo: 'Se requiere HTTPS (contexto seguro) para leer sensores' };
      if (!d.orientacion && !d.movimiento) return { ok: false, motivo: 'Este navegador no expone DeviceOrientationEvent ni DeviceMotionEvent' };
      if (d.requierePermiso) {
        const pedidos = [w.DeviceOrientationEvent?.requestPermission?.(), w.DeviceMotionEvent?.requestPermission?.()];
        let r;
        try { r = await Promise.all(pedidos.map((p) => p ?? 'granted')); } catch (e) {
          return { ok: false, motivo: `No se pudo pedir permiso: ${e.message || e}` };
        }
        if (r.some((x) => x !== 'granted')) return { ok: false, motivo: 'Permiso de movimiento y orientación DENEGADO (Ajustes › Safari › Movimiento y orientación)' };
      }
      if (activo && fuente === 'sensor') return { ok: true };
      this.desactivar();
      w.addEventListener('deviceorientation', alOrientar);
      w.addEventListener('devicemotion', alMover);
      activo = true; fuente = 'sensor';
      return { ok: true };
    },

    /** Retira los listeners: no quedan lecturas viejas. */
    desactivar() {
      w.removeEventListener('deviceorientation', alOrientar);
      w.removeEventListener('devicemotion', alMover);
      activo = false; fuente = null;
      ultima.orientacion = null; ultima.movimiento = null;
    },

    /** Simulación de escritorio: inyecta muestras marcadas como 'simulada'. */
    iniciarSimulacion() { this.desactivar(); activo = true; fuente = 'simulada'; },
    inyectar(tipo, datos) { if (activo && fuente === 'simulada') emitir(tipo, { ...datos, t: ahora(), fuente: 'simulada' }); },

    alOrientacion(f) { oyentes.orientacion.add(f); return () => oyentes.orientacion.delete(f); },
    alMovimiento(f) { oyentes.movimiento.add(f); return () => oyentes.movimiento.delete(f); },

    /** ¿Las últimas muestras son recientes? (no se manda con datos obsoletos) */
    fresca(tipo, maxMs) { const m = ultima[tipo]; return !!m && ahora() - m.t <= maxMs; },
    ultima: (tipo) => ultima[tipo],
    activo: () => activo,
    fuente: () => fuente,
  });
}
