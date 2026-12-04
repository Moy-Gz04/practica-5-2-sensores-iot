// Adaptador REST del módulo de sensores. NO es otro cliente HTTP: recibe el post() y las rutas del cliente
// de CONTROL (servicios/api.js), así que los contratos, el token y el manejo de errores son los mismos.
//   POST /vehiculos/{id}/movimientos {id_comando, origen, modo} → 200 (ACUSE del backend, no ejecución física)

/** Convierte la respuesta de GET /vehiculos/{id}/comandos en un Map nombre → comando (solo activos). */
export function indexarCatalogo(lista) {
  if (!Array.isArray(lista)) throw new Error('El catálogo no es una lista');
  const mapa = new Map();
  for (const c of lista) {
    if (!c || typeof c.nombre !== 'string' || !Number.isInteger(c.id_comando) || c.activo === false) continue;
    mapa.set(c.nombre, Object.freeze({ id_comando: c.id_comando, codigo: c.codigo, nombre: c.nombre }));
  }
  return mapa;
}

/**
 * Adaptador de comandos para el controlador. post puede devolver los datos directamente (api.js de CONTROL)
 * o {status, datos}. Lanza el mismo ErrorApi del cliente (con status y tipo) si la petición falla.
 */
export function crearAdaptadorRest({ post, rutaMovimientos, idVehiculo, catalogo, origen }) {
  return Object.freeze({
    tipo: 'rest',
    async enviar(nombre, modo) {
      const c = catalogo.get(nombre);
      if (!c) throw Object.assign(new Error(`El catálogo de la unidad no tiene ${nombre}`), { tipo: 'catalogo' });
      const r = await post(rutaMovimientos(idVehiculo), { id_comando: c.id_comando, origen, modo });
      const datos = r && typeof r === 'object' && 'datos' in r ? r.datos : r;
      if (!datos || datos.id_comando !== c.id_comando) throw Object.assign(new Error('Respuesta de movimiento inconsistente'), { tipo: 'json' });
      return { status: r?.status ?? 200, id_comando: c.id_comando, codigo: c.codigo, datos };
    },
  });
}
