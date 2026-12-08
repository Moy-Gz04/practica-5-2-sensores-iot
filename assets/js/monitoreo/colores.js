// Familia de color de cada comando: se usa en la tabla de 10 movimientos y en la tarjeta del último movimiento,
// para que de un vistazo se distinga avanzar (verde), reversa (ámbar), giros (azul), cabina (violeta),
// brazo y pala (cian), ALTO (rojo), luces (amarillo), claxon (rosa) y motor (naranja).
const FAMILIAS = {
  AVANZAR: 'avance', RETROCEDER: 'reversa',
  GIRAR_IZQUIERDA: 'giro', GIRAR_DERECHA: 'giro',
  ROTAR_IZQUIERDA: 'cabina', ROTAR_DERECHA: 'cabina',
  SUBIR_BRAZO: 'brazo', BAJAR_BRAZO: 'brazo', ABRIR_PALA: 'brazo', CERRAR_PALA: 'brazo',
  DETENER: 'alto', LUCES: 'luz', SONIDO: 'sonido', ENCENDER: 'motor',
};
export const familia = (comando) => FAMILIAS[String(comando || '').toUpperCase()] || 'otro';
