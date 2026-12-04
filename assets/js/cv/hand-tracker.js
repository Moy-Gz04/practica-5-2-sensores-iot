/**
 * hand-tracker.js — MediaPipe Tasks Vision · Hand Landmarker en modo VIDEO (versión fijada en config.js).
 * Solo procesa fotogramas nuevos y con marca de tiempo monotónica.
 */
export const CONEXIONES_MANO = Object.freeze([
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7], [7, 8], [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18], [18, 19], [19, 20],
]);

export class RastreadorManos {
  constructor(cfg) {
    this.cfg = cfg;
    this.detector = null;
    this.ultimoTiempoVideo = -1;
    this.ultimaMarca = 0;
    this.delegado = null;
  }

  async cargar() {
    const { HandLandmarker, FilesetResolver } = await import(/* @vite-ignore */ this.cfg.BUNDLE);
    const fileset = await FilesetResolver.forVisionTasks(this.cfg.WASM);
    const opciones = (delegate) => ({
      baseOptions: { modelAssetPath: this.cfg.MODELO, delegate },
      runningMode: 'VIDEO',
      numHands: this.cfg.NUM_MANOS,
      minHandDetectionConfidence: this.cfg.MIN_DETECCION,
      minHandPresenceConfidence: this.cfg.MIN_PRESENCIA,
      minTrackingConfidence: this.cfg.MIN_SEGUIMIENTO,
    });
    try {
      this.detector = await HandLandmarker.createFromOptions(fileset, opciones('GPU'));
      this.delegado = 'GPU';
    } catch {
      this.detector = await HandLandmarker.createFromOptions(fileset, opciones('CPU'));
      this.delegado = 'CPU';
    }
    return this.delegado;
  }

  /**
   * Detecta si hay un fotograma nuevo; si no, devuelve null (evita inferencias duplicadas).
   * @returns {null | {marca:number, manos:Array<{landmarks:Array, etiqueta:string, confianza:number}>}}
   */
  detectar(video) {
    if (!this.detector || video.readyState < 2 || video.currentTime === this.ultimoTiempoVideo) return null;
    this.ultimoTiempoVideo = video.currentTime;
    const marca = Math.max(performance.now(), this.ultimaMarca + 1); // estrictamente creciente
    this.ultimaMarca = marca;
    const r = this.detector.detectForVideo(video, marca);
    const manos = (r.landmarks ?? []).map((landmarks, i) => {
      const cat = r.handedness?.[i]?.[0] ?? r.handednesses?.[i]?.[0];
      return { landmarks, etiqueta: cat?.categoryName ?? '?', confianza: cat?.score ?? 0 };
    });
    return { marca, manos };
  }

  reiniciarSecuencia() { this.ultimoTiempoVideo = -1; }

  cerrar() {
    this.detector?.close();
    this.detector = null;
  }
}
