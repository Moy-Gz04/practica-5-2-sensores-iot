/**
 * camera.js — Acceso a la cámara. El video se procesa SOLO en el navegador: no se graba ni se transmite.
 */
export class Camara {
  constructor({ ancho = 1280, alto = 720 } = {}) {
    this.ancho = ancho;
    this.alto = alto;
    this.stream = null;
  }

  static compatible() {
    return Boolean(window.isSecureContext && navigator.mediaDevices?.getUserMedia);
  }

  /** Solicita permiso explícito, vincula el MediaStream y espera los metadatos. */
  async iniciar(video) {
    if (!Camara.compatible()) throw new Error('Se requiere contexto seguro (HTTPS o localhost) y un navegador con getUserMedia');
    this.stream = await navigator.mediaDevices.getUserMedia({
      video: { width: { ideal: this.ancho }, height: { ideal: this.alto }, facingMode: 'user' },
      audio: false,
    });
    video.srcObject = this.stream;
    if (video.readyState < 1) {
      await new Promise((ok, mal) => {
        video.addEventListener('loadedmetadata', ok, { once: true });
        video.addEventListener('error', () => mal(new Error('No se pudo leer el video')), { once: true });
      });
    }
    await video.play();
    return { ancho: video.videoWidth, alto: video.videoHeight };
  }

  /** Libera los tracks (apaga el indicador de cámara del sistema). */
  detener(video) {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (video) { video.pause(); video.srcObject = null; }
  }

  get activa() { return Boolean(this.stream?.active); }
}
