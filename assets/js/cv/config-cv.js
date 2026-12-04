/**
 * config-cv.js — Configuración SOLO de visión por computadora (sin secretos).
 * API, WSS, sesión y timeouts se reutilizan de CONTROL (assets/js/config.js y servicios/): no se duplican contratos.
 */
export const CONFIG_CV = Object.freeze({
  ORIGEN: 'WEB-CV',            // campo "origen" del movimiento (máx. 30 caracteres)
  MODO_MOVIMIENTO: 'continuo', // toque | continuo | mantener (el backend lo fuerza a "toque" para invitados)
  CORRELACION_MS: 4000,        // ventana para emparejar HTTP aceptado ↔ evento WSS "movimiento"

  MEDIAPIPE: Object.freeze({
    VERSION: '0.10.14',
    BUNDLE: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/vision_bundle.mjs',
    WASM: 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm',
    MODELO: 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
    NUM_MANOS: 2,
    MIN_DETECCION: 0.6,
    MIN_PRESENCIA: 0.5,
    MIN_SEGUIMIENTO: 0.5,
  }),

  CAMARA: Object.freeze({ ANCHO: 1280, ALTO: 720, ESPEJO: true }),

  // MediaPipe asume imagen espejo (selfie); como le pasamos el fotograma original, invierte la etiqueta.
  INVERTIR_LATERALIDAD: true,
});

/** Umbrales del motor de gestos (ajustables; ver tabla en README). */
export const UMBRALES = Object.freeze({
  DEDO_EXTENDIDO_GRADOS: 150,  // ángulo MCP-PIP-TIP mayor ⇒ dedo extendido
  DEDO_DOBLADO_GRADOS: 120,    // menor ⇒ doblado; entre ambos ⇒ dudoso
  PULGAR_EXTENDIDO: 0.55,      // distancia 4→5 / palma
  // Mano izquierda (palma abierta): ángulo del vector 0→9 respecto al neutro calibrado
  AVANZAR_MAX: 22,             // |a| ≤ 22° ⇒ dedos hacia arriba ⇒ AVANZAR
  GIRO_MIN: 30, GIRO_MAX: 85,  // 30°–85° ⇒ palma ladeada ⇒ GIRAR
  RETROCEDER_MIN: 140,         // |a| ≥ 140° ⇒ dedos hacia abajo ⇒ RETROCEDER
  SENALAR_MIN: 45, SENALAR_MAX: 135, // solo índice señalando a un lado (ángulo 5→8)
  HISTERESIS_GRADOS: 7,        // un sector elegido se conserva hasta salir de él más este margen
  // Mano derecha
  INDICE_VERTICAL: 50,         // índice hacia arriba (|a| ≤ 50) o hacia abajo (|a| ≥ 130)
  INDICE_LARGO_MIN: 0.55,      // punta del índice a ≥ 0.55 palmas de su nudillo
  INDICE_VENTAJA: 1.3,         // y al menos 1.3 veces más lejos que la punta de los otros dedos
  PULGAR_ARRIBA: 40,           // pulgar arriba: |ángulo 2→4| ≤ 40
  PINZA_ENTRAR: 0.33,          // distancia 4→8 / palma (con histéresis)
  PINZA_SALIR: 0.45,
});

export const TIEMPOS = Object.freeze({ ESTABLE_MS: 250, PERDIDA_MS: 200 });

/** Gesto → nombre real del catálogo (GET /vehiculos/{id}/comandos). id_comando/codigo se resuelven en vivo. */
export const MAPA_GESTOS = Object.freeze({
  IZQ_PALMA_ARRIBA: 'AVANZAR',
  IZQ_PALMA_ABAJO: 'RETROCEDER',
  IZQ_INCLINADA_IZQUIERDA: 'GIRAR_IZQUIERDA',
  IZQ_INCLINADA_DERECHA: 'GIRAR_DERECHA',
  IZQ_INDICE_IZQUIERDA: 'ROTAR_IZQUIERDA',
  IZQ_INDICE_DERECHA: 'ROTAR_DERECHA',
  DER_INDICE_ARRIBA: 'SUBIR_BRAZO',
  DER_INDICE_ABAJO: 'BAJAR_BRAZO',
  IZQ_INDICE_ARRIBA: 'SUBIR_BRAZO',  // por si la cámara confunde qué mano es
  IZQ_INDICE_ABAJO: 'BAJAR_BRAZO',
  DER_VICTORIA: 'ABRIR_PALA',
  DER_PINZA_OK: 'CERRAR_PALA',
  DER_PULGAR_ARRIBA: 'LUCES',
  AMBOS_PUNOS: 'DETENER',
});

export const COMANDO_PARADA = 'DETENER';
