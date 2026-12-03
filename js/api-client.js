// Cliente REST (Fetch + async/await) y adaptador de comandos. Sin DOM.
// Contratos reales del backend FastAPI (Swagger /docs):
//   POST /auth/login {correo, password}            → {token, expira_en_s, usuario}
//   POST /publico/prueba {id_modelo}               → {token, id_vehiculo, vehiculo, modelo, expira_en_s, comandos}
//   DELETE /publico/prueba · POST /auth/logout     → {mensaje}
//   GET /vehiculos · GET /vehiculos/{id}/comandos  → catálogo [{id_comando, nombre, codigo, activo, ...}]
//   POST /vehiculos/{id}/movimientos {id_comando, origen, modo: toque|continuo|mantener}
//        → 200 {mensaje, id_vehiculo, id_comando, comando, codigo, origen, estado, clientes_notificados}
//        (el 200 es el ACUSE del backend, no la confirmación física) · 401 · 403 · 404 · 409 · 422
//   GET /salud · GET /salud/rds (503 si RDS no responde)
// Autenticación: Authorization: Bearer <token>. El navegador nunca usa X-API-Key ni credenciales de AWS/RDS.

export class ErrorApi extends Error {
  /** tipo: 'http' | 'red' | 'tiempo' | 'cancelada' | 'json' | 'catalogo' */
  constructor(mensaje, { status = 0, tipo = 'http' } = {}) { super(mensaje); this.status = status; this.tipo = tipo; }
}

export const rutas = Object.freeze({
  login: () => '/auth/login',
  logout: () => '/auth/logout',
  yo: () => '/auth/yo',
  prueba: () => '/publico/prueba',
  vehiculos: () => '/vehiculos',
  comandos: (id) => `/vehiculos/${encodeURIComponent(id)}/comandos`,
  movimientos: (id) => `/vehiculos/${encodeURIComponent(id)}/movimientos`,
  salud: () => '/salud',
  saludRds: () => '/salud/rds',
  ws: (base, id, token) => `${base.replace(/^http/, 'ws')}/ws/vehiculos/${encodeURIComponent(id)}?token=${encodeURIComponent(token || '')}`,
});

/**
 * @param {object} p { base, tiempo, obtenerToken: () => string|null, alNoAutorizado: () => void, fetchImpl }
 */
export function crearClienteApi({ base, tiempo = 8000, obtenerToken = () => null, alNoAutorizado = () => {}, fetchImpl = (...a) => fetch(...a) }) {
  const API = base.replace(/\/+$/, '');

  async function pedir(ruta, { metodo = 'GET', cuerpo, limite = tiempo, signal, keepalive = false, sinSesion = false } = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort('tiempo'), limite);
    const alAbortar = () => ctl.abort('cancelada');
    signal?.addEventListener('abort', alAbortar, { once: true });
    const headers = { Accept: 'application/json' };
    if (cuerpo !== undefined) headers['Content-Type'] = 'application/json';
    const tk = sinSesion ? null : obtenerToken();
    if (tk) headers.Authorization = `Bearer ${tk}`;
    let r;
    try {
      r = await fetchImpl(API + ruta, {
        method: metodo, headers, keepalive, cache: 'no-store', signal: ctl.signal,
        body: cuerpo !== undefined ? JSON.stringify(cuerpo) : undefined,
      });
    } catch {
      if (ctl.signal.aborted && ctl.signal.reason === 'cancelada') throw new ErrorApi('Solicitud cancelada (no garantiza que el servidor no la procese)', { tipo: 'cancelada' });
      if (ctl.signal.aborted) throw new ErrorApi(`Sin respuesta en ${limite / 1000} s (timeout)`, { tipo: 'tiempo' });
      throw new ErrorApi('Sin respuesta del servidor (red, certificado o CORS)', { tipo: 'red' });
    } finally {
      clearTimeout(t); signal?.removeEventListener('abort', alAbortar);
    }
    let datos = null;
    const texto = await r.text().catch(() => '');
    if (texto) {
      try { datos = JSON.parse(texto); } catch {
        if (r.ok) throw new ErrorApi('La API respondió algo que no es JSON válido', { status: r.status, tipo: 'json' });
      }
    }
    if (!r.ok) {
      const d = datos && datos.detail;
      const msg = Array.isArray(d) ? d.map((x) => `${x.loc?.slice(-1)[0] ?? ''}: ${x.msg}`).join('; ')
        : (typeof d === 'string' ? d : `Error HTTP ${r.status}`);
      if (r.status === 401 && tk) alNoAutorizado();
      throw new ErrorApi(`HTTP ${r.status}: ${msg}`, { status: r.status });
    }
    return { status: r.status, datos };
  }

  return Object.freeze({
    base: API,
    pedir,
    get: (ruta, op = {}) => pedir(ruta, op),
    post: (ruta, cuerpo, op = {}) => pedir(ruta, { ...op, metodo: 'POST', cuerpo, keepalive: true }),
    del: (ruta, op = {}) => pedir(ruta, { ...op, metodo: 'DELETE' }),
  });
}

/** Convierte la respuesta de GET /comandos en un Map nombre → comando (solo activos). Valida el esquema. */
export function indexarCatalogo(lista) {
  if (!Array.isArray(lista)) throw new ErrorApi('El catálogo no es una lista', { tipo: 'json' });
  const mapa = new Map();
  for (const c of lista) {
    if (!c || typeof c.nombre !== 'string' || !Number.isInteger(c.id_comando)) continue;
    if (c.activo === false) continue;
    mapa.set(c.nombre, Object.freeze({ id_comando: c.id_comando, codigo: c.codigo, nombre: c.nombre, descripcion: c.descripcion ?? '' }));
  }
  return mapa;
}

/**
 * Adaptador de comandos REST. Recibe cualquier cliente con post(ruta, cuerpo) → {status, datos} o → datos
 * (el api.js de CONTROL devuelve directamente los datos), así que se puede reutilizar sin duplicar contratos.
 */
export function crearAdaptadorRest({ post, rutaMovimientos, idVehiculo, catalogo, origen }) {
  return Object.freeze({
    tipo: 'rest',
    async enviar(nombre, modo) {
      const c = catalogo.get(nombre);
      if (!c) throw new ErrorApi(`El catálogo de la unidad no tiene ${nombre}`, { tipo: 'catalogo' });
      const r = await post(rutaMovimientos(idVehiculo), { id_comando: c.id_comando, origen, modo });
      const datos = r && 'datos' in r ? r.datos : r;
      return { status: r?.status ?? 200, id_comando: c.id_comando, codigo: c.codigo, datos };
    },
  });
}
