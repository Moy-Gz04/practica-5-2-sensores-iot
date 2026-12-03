// Configuración única de la práctica 5.2 (sin secretos: no hay claves de AWS, RDS ni X-API-Key).
// Contratos tomados del backend real (Swagger: https://13-218-5-111.sslip.io/docs), verificados el 2026-12-03.
export const CONFIG = Object.freeze({
  API_BASE: 'https://13-218-5-111.sslip.io',     // FastAPI en AWS EC2 (HTTPS). El WSS usa el mismo host.
  SWAGGER: '/docs',
  ORIGEN: 'SENSORES-5.2',                        // origen con el que se registran los movimientos (invitado: el backend pone INVITADO)
  ID_MODELO_PRUEBA: 1,                           // modelo público "Excavadora IoT" para la prueba de invitado
  TIEMPO_LIMITE_MS: 8000,                        // timeout de cada petición REST
  REVISAR_CADA_MS: 20000,                        // indicadores API / RDS

  WS: Object.freeze({ PING_MS: 25000, REINTENTOS: 6, ESPERA_BASE_MS: 1000, ESPERA_MAX_MS: 16000 }),

  SENSORES: Object.freeze({
    DATO_VIEJO_MS: 500,          // una muestra más vieja que esto ya no sirve para mandar
    SIN_DATOS_MS: 1500,          // si al activar no llega nada válido en este tiempo: sensor no disponible
    MUESTRAS_CALIBRACION: 12,    // muestras promediadas para la posición neutral
    QUIETO_MAX_GRADOS: 3,        // desviación máxima permitida mientras se calibra
    FILTRO: 0.35,                // paso bajo exponencial (0 = no cambia, 1 = sin filtro)
  }),

  // Ángulos relativos a la neutral. Signos verificados con el convenio W3C:
  // beta crece al acercar el borde superior hacia ti → inclinar ADELANTE baja beta (signo -1).
  // gamma crece al bajar el borde derecho → DERECHA (+1). alpha crece al girar en sentido antihorario → CABINA IZQ (+1).
  ORIENTACION: Object.freeze({
    ZONA_AVANCE: 10, ZONA_ORUGAS: 10, ZONA_CABINA: 15, HISTERESIS: 3,
    SIGNO_AVANCE: -1, SIGNO_ORUGAS: 1, SIGNO_CABINA: 1,
  }),

  SACUDIDA: Object.freeze({
    UMBRAL: 5,                   // m/s² de aceleración lineal vertical para la primera fase
    FRENADO: 0.6,                // el frenado contrario debe llegar a UMBRAL × FRENADO
    VENTANA_MIN_MS: 100, VENTANA_MAX_MS: 300,
    BLOQUEO_MS: 800,             // tras reconocer una sacudida no se reconoce otra
    PULSO_MS: 500,               // pulso simulado: comando y DETENER 500 ms después
    G: 9.81, TOLERANCIA_G: 1.2,  // validación de la estimación de gravedad
  }),

  CONTROL: Object.freeze({ ESTABILIDAD_MS: 250, MODO_MOVIMIENTO: 'continuo' }),

  // Gesto → nombre del comando en el catálogo real de la unidad.
  GESTOS: Object.freeze({
    ADELANTE: 'AVANZAR', ATRAS: 'RETROCEDER',
    IZQUIERDA: 'GIRAR_IZQUIERDA', DERECHA: 'GIRAR_DERECHA',
    CABINA_IZQ: 'ROTAR_IZQUIERDA', CABINA_DER: 'ROTAR_DERECHA',
    SACUDIDA_ARRIBA: 'SUBIR_BRAZO', SACUDIDA_ABAJO: 'BAJAR_BRAZO',
    NEUTRAL: 'DETENER', CONFLICTO: 'DETENER', INVALIDO: 'DETENER',
  }),

  // Mecanismos restantes del catálogo (botones táctiles). mantener = se mueve mientras lo presionas.
  BOTONES: Object.freeze([
    { nombre: 'ABRIR_PALA', texto: 'Abrir pala', tipo: 'mantener' },
    { nombre: 'CERRAR_PALA', texto: 'Cerrar pala', tipo: 'mantener' },
    { nombre: 'LUCES', texto: 'Luces', tipo: 'toque' },
    { nombre: 'SONIDO', texto: 'Sonido', tipo: 'toque' },
  ]),
});

export const NOMBRE_GESTO = Object.freeze({
  NEUTRAL: 'Neutral', CONFLICTO: 'Conflicto', INVALIDO: 'Datos inválidos',
  ADELANTE: 'Inclinar adelante', ATRAS: 'Inclinar atrás',
  IZQUIERDA: 'Inclinar izquierda', DERECHA: 'Inclinar derecha',
  CABINA_IZQ: 'Rotar a la izquierda', CABINA_DER: 'Rotar a la derecha',
  SACUDIDA_ARRIBA: 'Sacudida arriba', SACUDIDA_ABAJO: 'Sacudida abajo',
});
