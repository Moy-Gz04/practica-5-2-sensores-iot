/**
 * command-controller.js — Filtro temporal + arbitraje + máquina de estados. Sin DOM ni red:
 * recibe símbolos de combinarManos() y una función enviar(nombreComando) inyectada (adaptador REST).
 * El tiempo llega como argumento ⇒ comportamiento determinista y probable con landmarks sintéticos.
 */
export const ESTADOS = Object.freeze({
  DESARMADO: 'DESARMADO', LOCAL: 'LOCAL', ARMADO: 'ARMADO', ENVIANDO: 'ENVIANDO', ERROR: 'ERROR',
});

export class ControladorComandos {
  /**
   * @param {{mapa:object, tiempos:{ESTABLE_MS:number, PERDIDA_MS:number}, parada?:string,
   *          enviar?:(cmd:string)=>Promise<any>, alEvento?:(e:object)=>void}} opciones
   */
  constructor({ mapa, tiempos, parada = 'DETENER', enviar = null, alEvento = () => {} }) {
    this.mapa = mapa;
    this.tiempos = tiempos;
    this.parada = parada;
    this.enviar = enviar;
    this.alEvento = alEvento;
    this.estado = ESTADOS.DESARMADO;
    this._reiniciarSeguimiento();
    this.activo = null;          // último comando solicitado (simulado o aceptado por HTTP)
    this.generacion = 0;         // cambia con cada STOP: invalida respuestas tardías
    this.pendiente = null;
  }

  _reiniciarSeguimiento() {
    this.candidato = null;       // {simbolo, desde}
    this.perdidaDesde = null;
    this.requiereNeutro = true;  // tras iniciar o tras un STOP hay que volver a NEUTRO antes de actuar
  }

  _emitir(tipo, datos = {}) { this.alEvento({ tipo, estado: this.estado, ...datos }); }

  _cambiar(estado, motivo) {
    if (this.estado === estado) return;
    this.estado = estado;
    this._emitir('estado', { motivo });
  }

  get puedeEnviar() { return this.estado === ESTADOS.ARMADO || this.estado === ESTADOS.ENVIANDO; }

  /** Cámara lista: interpreta gestos en simulación local. */
  iniciar() {
    this._reiniciarSeguimiento();
    this.activo = null;
    this._cambiar(ESTADOS.LOCAL, 'interpretación local');
  }

  /** Habilita el envío real. Solo desde LOCAL y con adaptador presente (el rearme tras ERROR pasa por LOCAL). */
  armar() {
    if (this.estado !== ESTADOS.LOCAL) throw new Error(`No se puede armar desde ${this.estado}`);
    if (!this.enviar) throw new Error('Sin adaptador de comandos (inicia sesión y carga el catálogo)');
    this._reiniciarSeguimiento();
    this.activo = null;
    this._cambiar(ESTADOS.ARMADO, 'envío habilitado');
  }

  /** Vuelve a simulación local sin enviar nada más. */
  desarmar(motivo = 'envío deshabilitado') {
    this.generacion++;
    this.pendiente = null;
    this._reiniciarSeguimiento();
    if (this.estado !== ESTADOS.DESARMADO) this._cambiar(ESTADOS.LOCAL, motivo);
  }

  /** Cámara cerrada: STOP (si hay canal) y DESARMADO. */
  async apagar(motivo = 'cámara cerrada') {
    const p = this.detener(motivo);
    this._cambiar(ESTADOS.DESARMADO, motivo);
    return p;
  }

  /** Fallo de WSS/HTTP/red: ERROR, invalida pendientes, intenta STOP por REST y exige rearme manual. */
  async fallo(motivo) {
    const habiaCanal = this.puedeEnviar;
    this.generacion++;
    this.pendiente = null;
    this._cambiar(ESTADOS.ERROR, motivo);
    this._reiniciarSeguimiento();
    if (habiaCanal) return this._enviarParada(motivo, this.generacion);
    return null;
  }

  /** Desde ERROR solo se sale a LOCAL por acción explícita del usuario. */
  reconocerError() {
    if (this.estado === ESTADOS.ERROR) { this.activo = null; this._cambiar(ESTADOS.LOCAL, 'error reconocido; rearme manual requerido'); }
  }

  /** DETENER prioritario (botón, ambos puños, conflicto, pérdida). No espera a otras solicitudes. */
  detener(motivo) {
    this.generacion++;
    this.candidato = null;
    this.requiereNeutro = true;
    if (this.activo === this.parada) { this._emitir('stop_repetido', { motivo }); return Promise.resolve(null); }
    if (this.puedeEnviar) return this._enviarParada(motivo, this.generacion);
    this.activo = this.parada;
    this._emitir('simulado', { comando: this.parada, motivo });
    return Promise.resolve(null);
  }

  async _enviarParada(motivo, gen) {
    this.activo = this.parada;
    this._emitir('solicitud', { comando: this.parada, motivo, prioritario: true });
    try {
      const r = await this.enviar(this.parada);
      this._emitir('aceptado', { comando: this.parada, respuesta: r, vigente: gen === this.generacion });
      return r;
    } catch (err) {
      // No se afirma detención: el STOP no llegó al servidor.
      this._emitir('error', { comando: this.parada, error: err, motivo: 'STOP no confirmado por HTTP' });
      if (this.estado !== ESTADOS.ERROR && this.estado !== ESTADOS.DESARMADO) {
        this.generacion++;
        this._cambiar(ESTADOS.ERROR, 'falló el envío de DETENER');
      }
      return null;
    }
  }

  async _solicitar(comando, motivo) {
    if (this.estado === ESTADOS.LOCAL) {
      this.activo = comando;
      this._emitir('simulado', { comando, motivo });
      return;
    }
    if (!this.puedeEnviar || this.pendiente) return; // un movimiento a la vez; se reevalúa en el siguiente fotograma
    const gen = this.generacion;
    this.pendiente = { comando, gen };
    this._cambiar(ESTADOS.ENVIANDO, comando);
    this._emitir('solicitud', { comando, motivo });
    try {
      const r = await this.enviar(comando);
      if (gen !== this.generacion) { this._emitir('ignorado_tardio', { comando }); return; }
      this.activo = comando;
      this.pendiente = null;
      this._cambiar(ESTADOS.ARMADO, 'aceptado');
      this._emitir('aceptado', { comando, respuesta: r, vigente: true });
    } catch (err) {
      if (gen !== this.generacion) { this._emitir('ignorado_tardio', { comando, error: err }); return; }
      this.pendiente = null;
      this._emitir('error', { comando, error: err });
      await this.fallo(`HTTP: ${err?.message ?? err}`);
    }
  }

  /**
   * Procesa el símbolo del fotograma actual.
   * @param {{simbolo:string, tipo:'accion'|'neutro'|'perdida'|'conflicto'|'parada'}} combinado
   * @param {number} t tiempo monotónico en ms
   */
  actualizar(combinado, t) {
    if (this.estado === ESTADOS.DESARMADO || this.estado === ESTADOS.ERROR) return;
    const { simbolo, tipo } = combinado;

    if (tipo === 'parada' || tipo === 'conflicto') {
      this.perdidaDesde = null;
      if (this.activo !== this.parada) this.detener(tipo === 'parada' ? 'ambos puños' : 'conflicto entre manos');
      return;
    }
    if (tipo === 'perdida') {
      this.candidato = null;
      this.perdidaDesde ??= t;
      if (t - this.perdidaDesde >= this.tiempos.PERDIDA_MS && this.activo && this.activo !== this.parada) {
        this.detener(simbolo === 'AMBIGUO' ? 'gesto ambiguo' : 'pérdida de seguimiento');
      }
      return;
    }
    this.perdidaDesde = null;
    if (!this.candidato || this.candidato.simbolo !== simbolo) { this.candidato = { simbolo, desde: t }; return; }
    if (t - this.candidato.desde < this.tiempos.ESTABLE_MS) return;

    if (tipo === 'neutro') {
      this.requiereNeutro = false;
      if (this.activo && this.activo !== this.parada) this.detener('mano en neutro');
      return;
    }
    const comando = this.mapa[simbolo];
    if (!comando || comando === this.activo) return; // sin mapeo o duplicado
    // Un solo movimiento activo: el nuevo comando reemplaza al anterior (el backend guarda solo el último).
    this._solicitar(comando, `gesto ${simbolo}`);
  }

  /** Progreso 0..1 del candidato actual (para la UI). */
  progreso(t) {
    if (!this.candidato) return 0;
    return Math.min(1, (t - this.candidato.desde) / this.tiempos.ESTABLE_MS);
  }
}
