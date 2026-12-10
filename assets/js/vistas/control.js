// Vista CONTROL (práctica 4.1, conservada). 4.3: entra con sesión (login o prueba de invitado), sin X-API-Key en el navegador.
//  - RC Clásico (pulso): un toque -> modo "continuo" (sigue hasta la siguiente orden o ALTO)
//  - Gamepad (mantener): presionar -> modo "mantener" + aviso /mantener cada 250 ms; soltar -> /soltar
//  - Joystick: un comando solo al cambiar de dirección; al soltar -> DETENER
//  - DEMO (junto a SONIDO): demo aleatoria infinita en el ESP; sigue hasta tocar otro botón o ALTO
// 4.2: misma lógica, pero usa el cliente REST (servicios/api.js) y el WebSocket compartido (servicios/socket.js)
// que también escucha MONITOREO. Los indicadores pasaron a servicios/conectividad.js.
import { CONFIG } from '../config.js';
import { get, post, rutas } from '../servicios/api.js';
import * as socket from '../servicios/socket.js';
import * as sesion from '../servicios/sesion.js';
import { idVehiculo, cargarVehiculos, alCambiarVehiculo, SinVehiculos } from '../estado/vehiculo.js';
import { vistaActual, alCambiarVista } from './navegacion.js';
import { iniciarGestos } from './gestos.js';
import { iniciarSensores } from './sensores.js';
import { $, $$, esc, bonito, guardado, esMovil, vibrar, dormir, aviso } from '../utilidades/dom.js';
import { aFecha, horaCorta } from '../utilidades/fechas.js';

export function iniciarControl() {
  const B = document.body;
  const gestos = iniciarGestos();   // 5.1: fuente de control por cámara
  const sensores = iniciarSensores();   // 5.2: fuente de control por giroscopio y acelerómetro del teléfono

  const st = {
    get idV() { return idVehiculo(); },
    comandos: new Map(), demos: [], movsDemo: new Map(),
    demoEnCurso: null,
    sostenido: null,   // { nombre, boton, timer } en el gamepad
    demoAleatoria: false,   // la demo infinita del ESP está corriendo
    esperas: [],
  };
  const origen = () => CONFIG.ORIGEN || 'WEB-CONTROL';
  const hora = (iso) => horaCorta(iso ? aFecha(iso) : new Date());
  const enControl = () => vistaActual() !== 'monitoreo' && B.dataset.pantalla === 'control';

  // ---------- Pantallas ----------
  function ir(p) { B.dataset.pantalla = p; if (vistaActual() !== 'monitoreo') window.scrollTo(0, 0); }

  // ---------- SESIÓN (4.3: login real; ya no hay X-API-Key en el navegador) ----------
  // Sin sesión se muestra el formulario. Con sesión se cargan SOLO las unidades que el servidor permite.
  function mostrarLogin(mensaje = '') {
    soltarSostenido(); joySoltar(false); cerrarHoja();
    B.dataset.login = 'form';
    $('#login-estado').textContent = 'Inicia sesión para controlar tus vehículos';
    $('#login-error').textContent = mensaje; $('#login-reintentar').hidden = true;
    $('#login-form').reset?.();
    ir('login');
  }
  $('#login-form').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const f = ev.currentTarget, b = f.querySelector('button[type="submit"]');
    if (!f.reportValidity()) return;
    b.disabled = true; $('#login-error').textContent = '';
    try {
      const r = await post(rutas.login(), { correo: f.correo.value.trim(), password: f.password.value }, { sinSesion: true });
      f.password.value = '';
      sesion.abrir(r);                                // app.js escucha el cambio y llama a entrar()
    } catch (e) {
      $('#login-error').textContent = e.status === 401 ? 'Correo o contraseña incorrectos.'
        : e.status === 429 ? e.message : `No se pudo iniciar sesión: ${e.message}`;
    } finally { b.disabled = false; }
  });

  async function entrar() {
    if (!sesion.token()) { mostrarLogin(); return; }
    B.dataset.login = 'cargando';
    $('#login-estado').textContent = 'Cargando tus vehículos…';
    $('#login-error').textContent = ''; $('#login-reintentar').hidden = true;
    ir('login');
    try {
      await cargarVehiculos();                        // compartido con MONITOREO; abre el único WebSocket
      const c = sesion.rol() === 'INVITADO' ? 'rc' : guardado('ctl.control');
      if (c) await usarControl(c); else ir('selector');
    } catch (e) {
      if (e instanceof SinVehiculos) sinConexion(`${e.message} Pide a la empresa que te asigne una unidad.`);
      else if (e.status !== 401) sinConexion(`No se pudo conectar: ${e.message}`);
    }
  }
  function sinConexion(motivo) {
    soltarSostenido(); joySoltar(false);
    // El WebSocket compartido sigue intentando por su cuenta (su indicador muestra el estado real)
    cerrarHoja();
    $('#login-estado').textContent = 'Sin conexión';
    $('#login-error').textContent = motivo; $('#login-reintentar').hidden = false;
    ir('login');
  }
  $('#login-reintentar').addEventListener('click', entrar);

  // ---------- SELECTOR ----------
  $$('[data-elegir]').forEach(b => b.addEventListener('click', () => usarControl(b.dataset.elegir)));
  async function usarControl(tipo) {
    B.dataset.control = tipo; guardado('ctl.control', tipo);
    if (tipo !== 'voz' && voz.activa) apagarVoz();
    if (tipo !== 'gestos') gestos.apagar('cambio de control'); else gestos.activar();
    if (tipo !== 'sensores') sensores.apagar('cambio de control'); else sensores.activar();
    $('#marca-control').textContent = tipo === 'rc' ? 'RC · CLÁSICO' : 'GAMEPAD';
    $('#lcd-modo').textContent = tipo === 'rc' ? 'PULSO' : 'MANTENER';
    $('#ayuda').textContent = tipo === 'rc' ? 'Toca una acción: la excavadora sigue hasta que eliges otra o presionas ALTO.'
      : 'Mantén presionado un botón para moverte; al soltarlo se detiene.';
    if (tipo === 'joy') {
      $('#marca-control').textContent = 'JOYSTICK';
      $('#lcd-modo').textContent = 'JOYSTICK';
      $('#ayuda').textContent = 'Arrastra la perilla para moverte; al soltarla vuelve al centro y se envía DETENER.';
    }
    if (tipo === 'gestos') {
      $('#marca-control').textContent = 'GESTOS';
      $('#lcd-modo').textContent = 'CÁMARA';
      $('#ayuda').textContent = 'Palma izquierda: arriba avanza, abajo retrocede, ladeada gira. Mano derecha: brazo, pala y luces. Dos puños o ALTO: detener.';
    }
    if (tipo === 'sensores') {
      $('#marca-control').textContent = 'SENSORES';
      $('#lcd-modo').textContent = 'TELÉFONO';
      $('#ayuda').textContent = 'Inclina para avanzar o girar, rota para la cabina y sacude para la pala. Suelta la habilitación o ALTO: detener.';
    }
    if (tipo === 'voz') {
      robot('reposo');
      const bv = $('.rp-voz'); if (bv) { bv.setAttribute('aria-pressed', String(voz.conVoz)); bv.textContent = voz.conVoz ? '🔊 VOZ' : '🔇 MUDO'; }
    }
    if (!guardado('ctl.orient')) B.dataset.orient = esMovil() && innerHeight > innerWidth ? 'v' : 'h';
    actualizarTextoGirar();
    ir('control');
    await cargarVehiculo(st.idV);
  }

  // ---------- Vehículos y comandos ----------
  // La lista y el selector son compartidos (estado/vehiculo.js); al cambiar de vehículo se recargan sus comandos.
  alCambiarVehiculo((id, cambio) => { if (cambio && B.dataset.pantalla === 'control') cargarVehiculo(id); });

  async function cargarVehiculo(id) {
    st.movsDemo.clear(); st.demoEnCurso = null;
    try {
      const d = await get(rutas.detalle(id));
      st.comandos = new Map(d.comandos.map(c => [c.nombre, c]));
      $$('#remoto [data-cmd]').forEach(b => {
        const c = st.comandos.get(b.dataset.cmd);
        b.disabled = !c || !c.activo;
        b.hidden = !c && (b.classList.contains('hombro') || b.classList.contains('funcion'));
      });
      $('.funciones').hidden = !$$('.funcion:not([hidden])').length;
      pintarEstado(d.estado);
      st.demos = d.demos;
    } catch (e) { aviso(e.message, true); }
  }

  // ---------- Envío de órdenes ----------
  async function enviar(nombre, modo) {
    const c = st.comandos.get(nombre); if (!c) return null;
    if (OPUESTO[nombre]) { voz.ultimoMov = nombre; voz.ultimoSeg = 0; }   // para "al revés" / "regrésate" en Demon
    // Por el WebSocket ya abierto: sin el costo de una petición HTTPS, la orden llega antes al vehículo.
    // Resuelve cuando vuelve el evento "movimiento" (o a los 3 s), para que el "soltar" del gamepad vaya después.
    if (socket.enviar({ accion: 'mover', id_comando: c.id_comando, origen: origen(), modo })) {
      return new Promise(ok => {
        const fin = (m) => { clearTimeout(t); st.esperas = st.esperas.filter(f => f !== fin); ok(m); };
        const t = setTimeout(() => fin(null), 3000);
        st.esperas.push(fin);
      });
    }
    try {
      const r = await post(rutas.movimientos(st.idV), { id_comando: c.id_comando, origen: origen(), modo });
      pintarEstado(r.estado);
      return r;
    } catch (e) {
      if (e.status !== 401) aviso(e.message, true);   // 401 = sesión vencida: app.js vuelve al login
      return null;
    }
  }

  // RC Clásico: un toque
  function pulsoRC(boton) {
    const nombre = boton.dataset.cmd;
    vibrar(18);
    boton.classList.add('presionada'); setTimeout(() => boton.classList.remove('presionada'), 140);
    $$('#remoto .activa').forEach(b => b.classList.remove('activa'));
    terminarDemoAleatoria();
    if (nombre === 'DETENER') { B.classList.remove('moviendo'); enviar('DETENER', 'toque'); return; }
    boton.classList.add('activa'); B.classList.add('moviendo');
    enviar(nombre, 'continuo');
  }

  // Aviso rápido por el WebSocket abierto (si no está abierto, por HTTP)
  function avisoRapido(accion) {
    if (socket.enviar({ accion })) return;
    post(rutas.aviso(st.idV, accion)).catch(() => {});
  }

  // Gamepad: mantener
  function presionarPad(boton) {
    const nombre = boton.dataset.cmd;
    soltarSostenido(); terminarDemoAleatoria();
    vibrar(12); boton.classList.add('presionada');
    if (nombre === 'DETENER') { enviar('DETENER', 'toque'); return; }
    B.classList.add('moviendo');
    const s = { nombre, boton, timer: null };
    st.sostenido = s;
    s.orden = enviar(nombre, 'mantener');      // promesa: el "soltar" se manda después de esta orden
    s.timer = setInterval(() => { if (st.sostenido === s) avisoRapido('mantener'); }, 250);
  }
  function soltarSostenido() {
    const s = st.sostenido; if (!s) return;
    clearInterval(s.timer); s.boton.classList.remove('presionada'); st.sostenido = null; B.classList.remove('moviendo');
    avisoRapido('soltar');                        // inmediato (por si la orden ya llegó)
    Promise.resolve(s.orden).then(() => { if (!st.sostenido) avisoRapido('soltar'); });   // y otra vez tras la orden (si no hay otro botón presionado)
  }

  // Eventos de botones (puntero: mouse, touch y pluma)
  const remoto = $('#remoto');
  remoto.addEventListener('pointerdown', (ev) => {
    const b = ev.target.closest('[data-cmd]'); if (!b || b.disabled) return;
    ev.preventDefault();
    if (b.hasAttribute('data-sostener')) { presionarPad(b); return; }   // ON/OFF: activo mientras se mantenga presionado (cualquier modo)
    if (b.dataset.cmd === 'DEMO_FISICA') { iniciarDemoAleatoria(b); return; }
    if (b.hasAttribute('data-toque')) {                // funciones: siempre un toque corto
      vibrar(15); b.classList.add('presionada'); setTimeout(() => b.classList.remove('presionada'), 220);
      terminarDemoAleatoria();
      enviar(b.dataset.cmd, 'toque'); return;
    }
    if (B.dataset.control === 'rc') { pulsoRC(b); return; }
    presionarPad(b);
  });
  const fin = (ev) => {
    if (B.dataset.control !== 'pad') { if (st.sostenido) soltarSostenido(); return; }
    botonDe('DETENER')?.classList.remove('presionada');
    if (st.sostenido) soltarSostenido();
  };
  // Se escucha en toda la ventana: el dedo puede salir del botón antes de soltar
  addEventListener('pointerup', fin);
  addEventListener('pointercancel', fin);
  remoto.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('blur', () => { if (st.sostenido) soltarSostenido(); });
  // Al salir del control (otra pantalla, Monitoreo/Administración, otra pestaña, bloquear el teléfono o cerrar la
  // página) la máquina se detiene: el RC Clásico ya no sigue en «continuo» ni el joystick queda empujado.
  // La DEMO aleatoria sí sigue: está hecha para correr sola en el ESP.
  function detenerAlSalir() {
    const movia = B.classList.contains('moviendo') && !st.demoAleatoria;   // se mide antes: soltar quita la clase
    if (st.sostenido) soltarSostenido();
    joySoltar(false);
    if (movia) {
      $$('#remoto .activa').forEach(b => b.classList.remove('activa'));
      B.classList.remove('moviendo');
      enviar('DETENER', 'toque');
    }
  }
  const alSalirDelControl = () => { if (!enControl() || ['admin'].includes(B.dataset.vista || '')) detenerAlSalir(); };
  new MutationObserver(alSalirDelControl).observe(B, { attributes: true, attributeFilter: ['data-pantalla', 'data-vista'] });
  addEventListener('hashchange', alSalirDelControl);
  document.addEventListener('visibilitychange', () => { if (document.hidden) detenerAlSalir(); });
  addEventListener('pagehide', detenerAlSalir);

  // DEMO aleatoria: el ESP elige movimientos al azar sin parar (no depende de la señal: con una sola orden basta)
  function iniciarDemoAleatoria(b) {
    vibrar([20, 40, 20]); soltarSostenido();
    $$('#remoto .activa').forEach(x => x.classList.remove('activa'));
    b.classList.add('activa'); B.classList.add('moviendo', 'demo-aleatoria'); st.demoAleatoria = true;
    $('#lcd-cmd').textContent = 'Demo ∞'; $('#lcd-info').textContent = 'ALEATORIA';
    enviar('DEMO_FISICA', 'continuo');
  }
  function terminarDemoAleatoria() {
    if (!st.demoAleatoria) return;
    st.demoAleatoria = false; B.classList.remove('demo-aleatoria');
    botonDe('DEMO_FISICA')?.classList.remove('activa'); $('#lcd-info').textContent = 'LISTO';
  }

  // Teclado (PC)
  const TECLAS = {
    ArrowUp: 'AVANZAR', ArrowDown: 'RETROCEDER', ArrowLeft: 'GIRAR_IZQUIERDA', ArrowRight: 'GIRAR_DERECHA', ' ': 'DETENER',
    w: 'SUBIR_BRAZO', s: 'BAJAR_BRAZO', a: 'ROTAR_IZQUIERDA', d: 'ROTAR_DERECHA',
  };
  const botonDe = (n) => $(`#remoto [data-cmd="${n}"]`);
  document.addEventListener('keydown', (ev) => {
    if (!enControl() || ev.repeat || ev.target.closest('input, select')) return;
    const n = TECLAS[ev.key] || TECLAS[ev.key.toLowerCase()]; const b = n && botonDe(n);
    if (!b || b.disabled) return;
    ev.preventDefault();
    B.dataset.control === 'rc' ? pulsoRC(b) : presionarPad(b);
  });
  document.addEventListener('keyup', (ev) => {
    if (!['pad', 'joy'].includes(B.dataset.control)) return;
    const n = TECLAS[ev.key] || TECLAS[ev.key.toLowerCase()];
    if (n === 'DETENER') botonDe('DETENER')?.classList.remove('presionada');
    if (st.sostenido && st.sostenido.nombre === n) soltarSostenido();
  });

  // ---------- LCD ----------
  function pintarEstado(e) {
    if (!e) return;
    if (e.comando !== undefined) $('#lcd-cmd').textContent = st.demoAleatoria ? 'Demo ∞' : (e.comando ? bonito(e.comando) : '—');
    $('#lcd-hora').textContent = hora(e.fecha_actualizacion || e.timestamp);
  }
  function pintarEnlace(on) {
    B.classList.toggle('en-linea', on);
    const re = $('#robot-enlace'); if (re) re.textContent = on ? '● EN LÍNEA' : '○ SIN ENLACE';
    $('#lcd-enlace').textContent = on ? '● EN LÍNEA' : '○ SIN ENLACE';
  }

  // ---------- WebSocket compartido (servicios/socket.js) ----------
  // CONTROL ya no abre su propia conexión: escucha la misma que MONITOREO y envía por ella.
  socket.alCambiarEstado(({ fase }) => pintarEnlace(fase === 'en_linea'));
  socket.alMensaje((m) => {
    if (!m || typeof m !== 'object' || m.id_vehiculo !== st.idV) return;   // solo eventos del vehículo elegido
    if (['pong', 'mantener'].includes(m.evento)) return;
    registrarEvento(m);
    switch (m.evento) {
      case 'estado_actual': pintarEstado(m); if (!m.demo_en_curso) demoTermina(false); break;
      case 'movimiento': if (st.demoAleatoria && m.comando && m.comando !== 'DEMO_FISICA') terminarDemoAleatoria(); pintarEstado(m); $('#lcd-info').textContent = String(m.origen || '').slice(0, 14); if (!$('#hoja').hidden) cargarHistorial();
        st.esperas.slice().forEach(f => f(m)); break;
      case 'demo_inicio': demoEnMarcha(m); if (enControl()) aviso(`DEMO "${m.demo}" en marcha`); break;
      case 'demo_movimiento': pintarEstado(m); demoPaso(m); break;
      case 'demo_fin': demoTermina(true); if (enControl()) aviso('DEMO terminada'); break;
      case 'demo_cancelada': demoTermina(true); if (enControl()) aviso('DEMO cancelada', true); break;
      case 'demo_error': case 'error': demoTermina(true); aviso(m.detalle || 'Error', true); st.esperas.slice().forEach(f => f(null)); break;
      case 'soltar': $$('#remoto .activa').forEach(b => b.classList.remove('activa')); break;
    }
  });

  // ---------- DEMO ----------
  async function pintarDemos() {
    const ul = $('#lista-demos');
    if (!st.demos.length) { ul.innerHTML = '<li class="vacio">Este vehículo no tiene rutinas DEMO.</li>'; return; }
    await Promise.all(st.demos.map(async d => {
      if (!st.movsDemo.has(d.id_demo)) {
        try { st.movsDemo.set(d.id_demo, await get(rutas.movsDemo(st.idV, d.id_demo))); } catch { st.movsDemo.set(d.id_demo, []); }
      }
    }));
    ul.innerHTML = st.demos.map(d => {
      const movs = st.movsDemo.get(d.id_demo) || []; const ms = movs.reduce((s, m) => s + m.duracion_ms + m.pausa_ms, 0);
      return `<li class="demo"><strong>${esc(d.nombre)} <span class="demo-tipo">${d.tipo === 'PRIVADA' ? 'Mía' : 'Fábrica'}</span></strong>${d.descripcion ? `<p>${esc(d.descripcion)}</p>` : ''}
        <span class="meta">${movs.length} movimientos · ${(ms / 1000).toFixed(1)} s</span>
        <button type="button" class="btn-azul" data-demo="${d.id_demo}" ${d.activo && movs.length && !st.demoEnCurso ? '' : 'disabled'}>Iniciar</button></li>`;
    }).join('');
  }
  $('#lista-demos').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-demo]'); if (!b) return;
    b.disabled = true;
    try { await post(rutas.iniciarDemo(st.idV, b.dataset.demo)); cerrarHoja(); }
    catch (e) { aviso(e.message, true); b.disabled = false; }
  });
  $('#btn-cancelar').addEventListener('click', async () => { try { await post(rutas.cancelarDemo(st.idV)); } catch (e) { aviso(e.message, true); } });
  function demoEnMarcha(m) {
    st.demoEnCurso = m.id_demo; $('#btn-cancelar').hidden = false;
    $('#lcd-info').textContent = `DEMO 0/${m.total_movimientos}`; $('#lcd-barra').style.width = '0';
  }
  function demoPaso(m) {
    if (st.demoEnCurso !== m.id_demo) demoEnMarcha(m);
    $('#lcd-info').textContent = `DEMO ${m.numero}/${m.total_movimientos}`;
    $('#lcd-barra').style.width = (m.numero / m.total_movimientos * 100) + '%';
  }
  function demoTermina(habia) {
    if (!st.demoEnCurso && !habia) return;
    st.demoEnCurso = null; $('#btn-cancelar').hidden = true; $('#lcd-info').textContent = 'LISTO';
    setTimeout(() => { $('#lcd-barra').style.width = '0'; }, 800);
    if (!$('#hoja').hidden) pintarDemos();
  }

  // ---------- Historial y eventos ----------
  async function cargarHistorial() {
    try {
      const h = await get(rutas.historial(st.idV));
      $('#lista-historial').innerHTML = h.movimientos.length
        ? h.movimientos.map(m => `<li><span class="num">#${m.id_historial}</span><span><span class="cmd">${esc(bonito(m.comando))}</span><span class="org">${esc(m.origen)}</span></span><time>${hora(m.fecha_hora)}</time></li>`).join('')
        : '<li class="vacio">Sin movimientos registrados.</li>';
    } catch (e) { $('#lista-historial').innerHTML = `<li class="vacio">${esc(e.message)}</li>`; }
  }
  function registrarEvento(m) {
    const l = $('#lista-eventos');
    const det = m.comando ? bonito(m.comando) + (m.modo ? ` · ${m.modo}` : '') + (m.duracion_ms ? ` · ${m.duracion_ms} ms` : '') : (m.demo || m.detalle || '');
    l.insertAdjacentHTML('afterbegin', `<li><span class="tipo">${esc(m.evento)}</span><span class="cmd">${esc(det)}</span><time>${hora(m.timestamp)}</time></li>`);
    while (l.children.length > 60) l.lastElementChild.remove();
  }

  // ---------- Hoja ----------
  function abrirHoja(tab) {
    $('#hoja').hidden = false; $('#hoja-fondo').hidden = false; elegirTab(tab || 'demos');
  }
  function cerrarHoja() { $('#hoja').hidden = true; $('#hoja-fondo').hidden = true; }
  function elegirTab(tab) {
    $$('.tab').forEach(t => t.setAttribute('aria-selected', String(t.dataset.tab === tab)));
    $$('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== tab; });
    if (tab === 'demos') pintarDemos();
    if (tab === 'historial') cargarHistorial();
  }
  $$('.tab').forEach(t => t.addEventListener('click', () => elegirTab(t.dataset.tab)));
  $('#hoja-fondo').addEventListener('click', cerrarHoja);

  // ---------- Girar ----------
  function actualizarTextoGirar() { $('#txt-girar').textContent = B.dataset.orient === 'h' ? 'Vertical' : 'Horizontal'; }
  async function girar() {
    B.dataset.orient = B.dataset.orient === 'h' ? 'v' : 'h'; guardado('ctl.orient', B.dataset.orient); actualizarTextoGirar();
    // En Android, si se puede, pone la pantalla completa y fija la orientación real
    if (esMovil() && document.documentElement.requestFullscreen && screen.orientation?.lock) {
      try {
        if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
        await screen.orientation.lock(B.dataset.orient === 'h' ? 'landscape' : 'portrait');
      } catch { /* iPhone u otro: se usa el giro por CSS */ }
    }
  }

  // ---------- Borrar el Wi-Fi guardado en la excavadora ----------
  // El ESP32 recibe RESET_WIFI, borra sus credenciales (WiFiManager) y abre la red
  // EXCAVADORA-XXXXXX para configurarla desde el teléfono. Si el comando aún no existe
  // en el catálogo del vehículo, se crea aquí con la misma X-API-Key de la sesión.
  async function borrarWifi() {
    if (!confirm('¿Borrar el Wi-Fi guardado en la excavadora?\n\nSe reiniciará y abrirá la red EXCAVADORA-XXXXXX (clave Excavadora2026). Desde el teléfono entra a http://192.168.4.1 para elegir la nueva red. Mientras tanto se desconecta de este panel.')) return;
    try {
      if (!st.comandos.has('RESET_WIFI')) {
        await post(rutas.comandos(st.idV), { nombre: 'RESET_WIFI', codigo: 99, descripcion: 'Borra el Wi-Fi guardado en el ESP32 y abre su portal de configuración' });
        const d = await get(rutas.detalle(st.idV));
        st.comandos = new Map(d.comandos.map(c => [c.nombre, c]));
      }
      await enviar('RESET_WIFI', 'toque');
      $('#lcd-info').textContent = 'WIFI BORRADO';
      aviso('Listo: la excavadora borró su Wi-Fi. Conéctate a la red EXCAVADORA-… para configurarla.');
    } catch (e) { aviso(e.message, true); }
  }

  // ---------- Control por voz ----------
  // El navegador transcribe (Web Speech API, es-MX) y la API interpreta con Gemini (POST /voz/interpretar).
  // "Alto / para / frena" se resuelve aquí mismo, sin esperar a Gemini.
  const Reconocedor = window.SpeechRecognition || window.webkitSpeechRecognition;
  const FUNCIONES_TOQUE = new Set(['LUCES', 'SONIDO']);
  const MANTENER_ENCENDER_MS = 2000;     // el botón de encendido del control se mantiene presionado

  // Ejecuta una orden de voz igual que si se tocara el botón del panel
  function ordenVoz(comando, modo) {
    if (comando === 'ENCENDER') {
      const b = botonDe('ENCENDER');
      if (b) { presionarPad(b); setTimeout(() => { if (st.sostenido && st.sostenido.nombre === 'ENCENDER') soltarSostenido(); }, MANTENER_ENCENDER_MS); }
      return dormir(MANTENER_ENCENDER_MS);
    }
    return enviar(comando, modo);
  }
  const voz = { activa: false, rec: null, turno: 0, ultimaInmediata: '', ultimaInmediataEn: 0,
    conVoz: guardado('ctl.vozSimon') !== 'no', hablando: false, silencioHasta: 0, ultimoMov: '', ultimoSeg: 0, historial: [], esperaT: null, atentoHasta: 0 };
  // Plática reciente (lo que dijo el operador, lo que contestó Demon y lo que hizo la máquina):
  // Gemini la usa para entender "otra vez", "lo mismo pero más tiempo", "¿y ahora?"…
  function recordar(operador, demon, acciones = []) {
    voz.historial.push({ operador: operador.slice(0, 300), demon: (demon || '').slice(0, 300),
      acciones: acciones.map(a => a.segundos ? `${a.comando} ${a.segundos}s` : a.comando).join(', ').slice(0, 400) });
    if (voz.historial.length > 6) voz.historial.shift();
  }

  function textoVoz(t, clase = '') {
    const e = $('#voz-texto'); e.textContent = t; e.className = clase;
    const g = $('#robot-dice'); if (g) { g.textContent = t; g.className = clase; }
    if (clase === 'parcial') robot('escucha');
    else if (clase === 'mal') robot('confundido');
    else if (/pensando/.test(t)) robot('piensa');
  }

  // ---------- Robot Demon (control por voz) ----------
  // Estados: reposo · escucha · piensa · mueve · feliz · confundido. Los ojos miran hacia el movimiento
  // y en la ventana se enciende el optoacoplador de esa salida.
  const MIRADA = { AVANZAR: 'arriba', SUBIR_BRAZO: 'arriba', RETROCEDER: 'abajo', BAJAR_BRAZO: 'abajo',
    GIRAR_IZQUIERDA: 'izq', ROTAR_IZQUIERDA: 'izq', GIRAR_DERECHA: 'der', ROTAR_DERECHA: 'der' };
  let robotT;
  function robot(estado, comando = '') {
    const r = $('#robot'); if (!r) return;
    clearTimeout(robotT);
    r.dataset.estado = estado;
    r.dataset.mira = MIRADA[comando] || '';
    const e = $('#robot-estado');
    if (e) e.textContent = estado === 'mueve' || (estado === 'feliz' && comando) ? bonito(comando).toUpperCase()
      : ({ reposo: 'EN ESPERA', escucha: 'ESCUCHANDO', piensa: 'PENSANDO', feliz: 'LISTO', confundido: 'NO ENTENDÍ' }[estado] || '');
    $$('#robot .opto').forEach(o => o.classList.toggle('on', o.dataset.opto === comando));
    if (estado === 'feliz' || estado === 'confundido') robotT = setTimeout(() => robot(voz.activa ? 'escucha' : 'reposo'), 2200);
  }
  function robotMueve(comando, decir = true) {
    if (comando === 'DETENER') robot('feliz');
    else if (MIRADA[comando]) robot('mueve', comando);
    else robot('feliz', comando);
    if (decir) hablar(comando === 'DETENER' ? 'Okey, me detengo' : CONFIRMAR[Math.floor(Math.random() * CONFIRMAR.length)]);
  }

  // ---------- Voz de Demon (síntesis del navegador: gratis y sin internet) ----------
  // Mientras habla (y un momento después) se ignora el micrófono, para que no se escuche a sí mismo
  // y tome "avanzando" como una orden nueva.
  // Demon no narra cada movimiento: solo confirma, saluda y se presenta.
  const CONFIRMAR = ['Okey, lo haré', 'Enseguida', 'Va, lo hago', 'Claro que sí'];
  const sintesis = window.speechSynthesis;
  let vozSimon = null;
  function elegirVoz() {
    const vs = sintesis ? sintesis.getVoices().filter(v => /^es/i.test(v.lang)) : [];
    llenarVoces(vs);
    const elegida = guardado('ctl.vozNombre');
    if (elegida) { const v = vs.find(x => x.name === elegida); if (v) { vozSimon = v; return; } }
    // Preferencia: voces naturales masculinas en español (iPhone: Juan; Chrome: Google; Windows: Raúl/Jorge)
    const PREF = [/juan/i, /jorge/i, /ra[uú]l/i, /diego/i, /google espa[nñ]ol de estados unidos/i, /google espa[nñ]ol/i, /enhanced|premium|mejorad/i];
    const mx = vs.filter(v => /es-(MX|US)/i.test(v.lang));
    vozSimon = PREF.map(re => mx.find(v => re.test(v.name)) || vs.find(v => re.test(v.name))).find(Boolean)
      || mx[0] || vs[0] || null;
  }
  // Catálogo: todas las voces en español que trae este aparato (iPhone, Chrome o Windows tienen distintas)
  function llenarVoces(vs) {
    const sel = $('#robot-voces'); if (!sel) return;
    const actual = guardado('ctl.vozNombre') || '';
    sel.innerHTML = '<option value="">Automática</option>' + vs
      .sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name))
      .map(v => `<option value="${esc(v.name)}" ${v.name === actual ? 'selected' : ''}>${esc(v.name.replace(/^(Microsoft|Google) /, ''))} · ${esc(v.lang)}</option>`).join('');
  }
  $('#robot-voces')?.addEventListener('change', (e) => {
    guardado('ctl.vozNombre', e.target.value || null);
    elegirVoz();
    hablar('Hola, soy Demon. ¿Te gusta esta voz?');
  });
  if (sintesis) { elegirVoz(); sintesis.onvoiceschanged = elegirVoz; }
  function hablar(texto) {
    if (!sintesis || !voz.conVoz || B.dataset.control !== 'voz' || !texto) return;
    sintesis.cancel();
    const u = new SpeechSynthesisUtterance(texto.replace(/[“”✋→]/g, ''));
    u.lang = 'es-MX'; if (vozSimon) u.voice = vozSimon;
    u.pitch = 0.95; u.rate = 1; u.volume = 1;
    voz.hablando = true;
    const fin = () => { clearTimeout(voz.hablaT); voz.silencioHasta = Date.now() + 700; voz.hablando = false; };
    u.onend = u.onerror = fin;
    clearTimeout(voz.hablaT);
    voz.hablaT = setTimeout(fin, 1200 + texto.length * 65);   // iPhone a veces no dispara onend: no quedarse sordo
    sintesis.speak(u);
  }
  const escuchandoseASiMismo = () => voz.hablando || Date.now() < voz.silencioHasta;

  // Pares contrarios: "ve al lado opuesto de adelante" = RETROCEDER; "ahora al rev\u00e9s" = contrario del \u00faltimo movimiento
  const OPUESTO = { AVANZAR: 'RETROCEDER', RETROCEDER: 'AVANZAR', GIRAR_IZQUIERDA: 'GIRAR_DERECHA', GIRAR_DERECHA: 'GIRAR_IZQUIERDA',
    SUBIR_BRAZO: 'BAJAR_BRAZO', BAJAR_BRAZO: 'SUBIR_BRAZO', ROTAR_IZQUIERDA: 'ROTAR_DERECHA', ROTAR_DERECHA: 'ROTAR_IZQUIERDA',
    ABRIR_PALA: 'CERRAR_PALA', CERRAR_PALA: 'ABRIR_PALA' };
  const PIDE_CONTRARIO = /(opuest|contrari|al reves|inverso|invierte|otro lado|deshaz|regresate)/;

  function interpretarUno(t) {        // un solo pedazo de frase -> un comando
    const n = t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    const reglas = [
      [/^(alto|para|frena|detente|quieto|stop)\b(?!\s+(atras|adelante|enfrente|arriba|abajo|la izq|la der))|\b(alto|frena|detente|stop)\b|\bno (avances|te muevas|sigas)\b/, 'DETENER'],
      [/(abre|abrir).*pala|pala.*abiert/, 'ABRIR_PALA'], [/(cierra|cerrar).*pala|pala.*cerrad/, 'CERRAR_PALA'],
      [/(adelante|avanza|enfrente|al frente)/, 'AVANZAR'], [/(atras|retrocede|reversa|regresa\b)/, 'RETROCEDER'],
      [/(sube|subir|levanta).*(brazo|pala)|(brazo|pala).*(arriba|sube)|\b(subelo|levantalo)\b/, 'SUBIR_BRAZO'], [/(baja).*(brazo|pala)|(brazo|pala).*(abajo|baja)|\bbajalo\b/, 'BAJAR_BRAZO'],
      [/(cabina|torre|rota).*izquierda/, 'ROTAR_IZQUIERDA'], [/(cabina|torre|rota).*derecha/, 'ROTAR_DERECHA'],
      [/izquierda/, 'GIRAR_IZQUIERDA'], [/derecha|(un|otro|al otro|el otro) lado|gira|vuelta|voltea/, 'GIRAR_DERECHA'], [/(luz|luces)/, 'LUCES'], [/(claxon|sonido|pita)/, 'SONIDO'],
      [/(encend|enciend|prend|apag)/, 'ENCENDER'], [/demo/, 'DEMO_FISICA'],
    ];
    const contrario = PIDE_CONTRARIO.test(n);
    const r = reglas.find(([re]) => re.test(n));
    if (contrario) {
      // "lo opuesto de adelante" -> RETROCEDER; "ahora al revés" (sin decir de qué) -> contrario del último movimiento
      const base = r && OPUESTO[r[1]] ? r[1] : voz.ultimoMov;
      if (OPUESTO[base]) return [{ comando: OPUESTO[base], segundos: 0 }];
      return /regresate/.test(n) ? [{ comando: 'RETROCEDER', segundos: 0 }] : [];
    }
    return r ? [{ comando: r[1], segundos: 0 }] : [];
  }

  // Respaldo sin Gemini que también entiende secuencias: parte la frase en pasos ("luego", "y", "después", comas),
  // interpreta cada uno y respeta "dos veces", "otra vez" y duraciones ("tres segundos", "un poquito").
  const NUMEROS = { un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
  function interpretarLocal(t) {
    const n = t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const pedazos = n.split(/\s*(?:[,;.]|\by luego\b|\by despues\b|\by ya\b|\bluego\b|\bdespues\b|\bentonces\b|\by\b|\bve\b(?=\s+(?:hacia|para|al|a)\b))\s*/).filter(Boolean);
    const pasos = [];
    for (const p of pedazos) {
      if (/^(otra vez|de nuevo|repite|repitelo)$/.test(p) && pasos.length) { pasos.push({ ...pasos[pasos.length - 1] }); continue; }
      const [a] = interpretarUno(p); if (!a) continue;
      const seg = p.match(/(\d+(?:\.\d+)?|un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez) segundos?/);
      if (seg) a.segundos = Number(seg[1]) || NUMEROS[seg[1]] || 0;
      else if (/(poquito|tantito|poco)/.test(p)) a.segundos = 1;
      const veces = p.match(/(\d+|dos|tres|cuatro|cinco) veces/);
      const n_ = veces ? Number(veces[1]) || NUMEROS[veces[1]] : 1;
      for (let i = 0; i < Math.min(n_, 6); i++) pasos.push({ ...a });
    }
    if (pasos.length > 1) {   // en secuencia cada movimiento necesita duración, o el primero nunca termina
      for (const a of pasos) if (!a.segundos && OPUESTO[a.comando]) a.segundos = /GIRAR|ROTAR/.test(a.comando) ? 1.5 : 2;
    }
    return pasos.slice(0, 12);
  }

  // ---------- Plan visible: Demon enlista los pasos y marca en cuál va ----------
  function pintarPlan(acciones) {
    const ol = $('#robot-plan'); if (!ol) return;
    ol.hidden = !acciones.length;
    ol.classList.toggle('dos', acciones.length > 5);
    ol.innerHTML = acciones.map((a, i) => `<li data-paso="${i}"><b>${i + 1}</b><span>${esc(bonito(a.comando))}</span>`
      + `<em>${a.segundos > 0 ? `${a.segundos} s` : FUNCIONES_TOQUE.has(a.comando) || a.comando === 'DETENER' ? '' : 'sigue'}</em></li>`).join('');
  }
  function pasoPlan(i, estado) {
    const li = $(`#robot-plan li[data-paso="${i}"]`); if (li) li.dataset.estado = estado;
  }

  async function ejecutarAcciones(acciones, turno) {
    for (const [i, a] of acciones.entries()) {
      if (turno !== voz.turno) {                             // llegó otra orden o ALTO: lo que falta se cancela
        for (let j = i; j < acciones.length; j++) pasoPlan(j, 'cancelado');
        return;
      }
      pasoPlan(i, 'actual');
      robotMueve(a.comando, false);
      await ordenVoz(a.comando, FUNCIONES_TOQUE.has(a.comando) ? 'toque' : 'continuo');
      if (OPUESTO[a.comando]) voz.ultimoSeg = a.segundos || 0;   // "regresa por donde viniste" usa la misma duración
      if (a.segundos > 0 && a.comando !== 'DETENER') {
        await dormir(a.segundos * 1000);
        if (turno === voz.turno) await enviar('DETENER', 'toque');
      } else if (i < acciones.length - 1) {
        await dormir(400);                                   // luces, claxon…: un respiro antes del siguiente paso
      }
      if (turno === voz.turno) pasoPlan(i, 'hecho');
    }
    if (turno === voz.turno) { robot(voz.activa ? 'escucha' : 'reposo'); voz.atentoHasta = Date.now() + CONVERSA_MS; }
  }

  // ---------- Escuchar sin adelantarse ----------
  // El navegador va reconociendo la frase por pedazos. Demon NO actúa con los pedazos: junta todo lo que
  // dices y, cuando te quedas callado ESPERA_MS, analiza la frase completa (Gemini) y arma el plan.
  // Única excepción: "alto" / "detente" solo, que se obedece al instante por seguridad.
  const ESPERA_MS = 1600;
  const esAltoSolo = (t) => /^(alto|detente|frena|stop|para|quieto|alto alto)[.!¡ ]*$/i.test(t.trim());

  // Palabra para despertar: Demon solo obedece lo que viene después de «Ey Demon» (o «Oye Demon», «Demon»…).
  // Lo que hablen otras personas alrededor se ignora y no interrumpe lo que está analizando o haciendo.
  // Si dices solo «Ey Demon», queda atento ATENTO_MS a la siguiente frase sin tener que repetirlo.
  // Después de contestar o de terminar un plan queda en «plática» CONVERSA_MS: lo siguiente no necesita el nombre.
  const ATENTO_MS = 12000, CONVERSA_MS = 20000;
  // El reconocedor escribe «Demon» de muchas formas: se aceptan las variantes comunes y las que difieren en una letra.
  const nW = (w) => w.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  const NOMBRE_SEGURO = new Set(['demon', 'demonio', 'demons', 'daemon', 'deimon', 'daimon', 'dimon', 'damon', 'deymon', 'diamon',
    'demond', 'demont', 'demian', 'deamon', 'remon', 'nemon', 'denon', 'demonn', 'beimon', 'reimon',
    'dimond', 'diamond', 'dymon', 'dimmon', 'dimons', 'daimond', 'dimen', 'diman', 'dimun', 'dimoon', 'dimonn', 'dimont', 'deemon']);
  const NOMBRE_CON_SALUDO = new Set(['demo', 'demos', 'lemon', 'limon', 'simon', 'ramon', 'raymon', 'dimo', 'diablo', 'mon', 'moon', 'timon', 'limo', 'dimos', 'dime', 'raymond']);
  const SALUDO = new Set(['ey', 'hey', 'hei', 'ei', 'oye', 'oiga', 'hola', 'ok', 'okey', 'okay', 'ay', 'ahi', 'a', 'e']);
  const DOS_PALABRAS = /^(de|the|dey|day|dei|di|del)$/;          // «de mon», «the mon», «dei mon»…
  const casiDemon = (w) => ['demon', 'dimon'].some(a => casiA(w, a));   // «Demon» o «Dimon»
  const casiA = (w, a) => {                   // a una letra de a (cambiada, quitada o agregada)
    if (Math.abs(w.length - 5) > 1 || w[0] !== 'd' || NOMBRE_CON_SALUDO.has(w)) return false;
    let i = 0, j = 0, dif = 0;
    while (i < a.length && j < w.length) {
      if (a[i] === w[j]) { i++; j++; continue; }
      if (++dif > 1) return false;
      if (w.length > a.length) j++; else if (w.length < a.length) i++; else { i++; j++; }
    }
    return dif + (a.length - i) + (w.length - j) <= 1;
  };
  function buscarDespierta(t) {               // la ÚLTIMA vez que lo llamaron: lo de antes no era para él
    const pal = Array.from(t.matchAll(/[\p{L}]+/gu), m => ({ w: nW(m[0]), i: m.index, f: m.index + m[0].length }));
    let ultimo = null;
    for (let k = 0; k < pal.length; k++) {
      const w = pal[k].w, prev = pal[k - 1], saludo = prev && SALUDO.has(prev.w);
      let fin = -1;
      if (NOMBRE_SEGURO.has(w) || casiDemon(w)) fin = pal[k].f;
      else if (saludo && NOMBRE_CON_SALUDO.has(w)) fin = pal[k].f;
      else if (DOS_PALABRAS.test(w) && pal[k + 1] && /^(mon|mont|mond|mon|man|moon)$/.test(pal[k + 1].w)) { fin = pal[k + 1].f; }
      if (fin < 0) continue;
      const ini = saludo ? prev.i : pal[k].i;
      const resto = t.slice(fin).match(/^[\s,.!¡?¿:;]*/)[0].length;
      ultimo = { inicio: ini, fin: fin + resto };
      if (fin > pal[k].f) k++;
    }
    return ultimo;
  }
  // Una orden clara y corta para la máquina («retrocede», «sube el brazo») se obedece aunque no diga el nombre.
  const ORDEN_DIRECTA = /^(avanza|avance|adelante|retrocede|retroceda|reversa|atras|gira|girar|voltea|sube|subele|baja|bajale|levanta|rota|rotar|enciende|prende|apaga|pita|toca el claxon|abre|cierra|luces|prende las luces|ve (hacia |para )?(adelante|atras|la izquierda|la derecha))\b/;
  const esOrdenDirecta = (t) => { const n = nW(t).trim(); return n.split(/\s+/).length <= 9 && ORDEN_DIRECTA.test(n); };

  function oyeVoz(t, clase = '') {
    const e = $('#robot-oye'); if (e) { e.textContent = t; e.className = clase; }
    const b = $('#voz-texto'); if (b && clase) { b.textContent = t; b.className = clase === 'final' ? 'ok' : clase; }
  }
  function barraEspera(activa) {
    const b = $('#robot-espera'); if (!b) return;
    b.classList.remove('corre'); void b.offsetWidth;          // reinicia la animación
    if (activa) { b.style.setProperty('--espera', ESPERA_MS + 'ms'); b.classList.add('corre'); }
  }

  async function procesarVoz(texto) {
    const turno = ++voz.turno;
    oyeVoz(texto, 'final');
    pintarPlan([]);
    robot('piensa'); textoVoz('Analizando lo que me pediste…');
    let acciones, respuesta, sinGemini = false;
    voz.atentoHasta = 0;
    try {
      const r = await post(rutas.voz(), { texto, ultimo: voz.ultimoMov || null, ultimo_segundos: voz.ultimoSeg || null,
        historial: voz.historial }, { tiempo: 45000 });   // Gemini puede tardar con frases largas o saturado: el servidor prueba varios modelos
      acciones = (r.acciones || []).filter(a => st.comandos.has(a.comando)); respuesta = (r.respuesta || '').trim();
    } catch (e) {
      sinGemini = true;
      acciones = interpretarLocal(texto).filter(a => st.comandos.has(a.comando));
      const motivo = /tiempo|timed out|tard/i.test(e.message) ? 'Gemini tardó demasiado' : 'Gemini no respondió';
      respuesta = acciones.length ? `${motivo}. Lo hago con mi intérprete básico:` : '';
      if (!acciones.length) aviso('Gemini no respondió: ' + e.message, true);
    }
    if (turno !== voz.turno) return;
    if (!acciones.length && !respuesta) { textoVoz('No te entendí, ¿me lo repites con otras palabras?', 'mal'); hablar('No te entendí, ¿me lo repites?'); return; }
    recordar(texto, respuesta, acciones);
    pintarPlan(acciones);
    voz.atentoHasta = Date.now() + CONVERSA_MS;           // la respuesta a lo que diga Demon no necesita el nombre
    if (!acciones.length) {                               // solo plática: Demon contesta y no se mueve
      robot('feliz'); textoVoz(respuesta, 'ok'); hablar(respuesta); return;
    }
    textoVoz(respuesta || 'Va, esto es lo que haré:', 'ok');
    hablar(respuesta && !sinGemini ? respuesta
      : acciones.length === 1 && acciones[0].comando === 'DETENER' ? 'Okey, me detengo' : CONFIRMAR[Math.floor(Math.random() * CONFIRMAR.length)]);
    $('#lcd-info').textContent = ('VOZ ' + acciones[0].comando).slice(0, 14);
    await dormir(acciones.length > 1 ? 900 : 300);      // que alcances a ver el plan antes de que empiece
    if (turno === voz.turno) ejecutarAcciones(acciones, turno);
  }

  // Errores del micrófono, en palabras: se muestran en el recuadro TÚ en vez de quedarse callado
  const ERROR_MIC = { 'no-speech': '', aborted: '', network: 'Sin internet para reconocer la voz',
    'audio-capture': 'No encuentro el micrófono', 'not-allowed': 'Permite el micrófono en el navegador',
    'service-not-allowed': 'El navegador bloqueó el reconocimiento de voz', 'language-not-supported': 'Este navegador no reconoce español' };

  function escuchar() {
    const rec = new Reconocedor();
    rec.lang = 'es-MX'; rec.continuous = true; rec.interimResults = true; rec.maxAlternatives = 4;
    // Safari (iPhone) va REESCRIBIENDO el mismo resultado y Chrome agrega resultados nuevos: por eso se
    // compara por texto. "base" = lo que ya se usó (o era la voz de Demon) dentro de esta sesión del micrófono.
    let base = '', texto = '';
    const completo = (ev) => Array.from(ev.results, r => r[0].transcript).join(' ').replace(/\s+/g, ' ').trim();
    // Quita del texto las palabras iniciales que ya estaban en "base" (comparando palabra por palabra)
    const norm = (w) => w.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w]/g, '').toLowerCase();
    const nuevo = (todo) => {
      const b = base.split(' ').filter(Boolean), w = todo.split(' ').filter(Boolean);
      let k = 0; while (k < b.length && k < w.length && norm(b[k]) === norm(w[k])) k++;
      return w.slice(k).join(' ');
    };
    const reiniciar = () => { base = ''; texto = ''; fraseAtenta = false; try { rec.abort(); } catch { /* ya detenido */ } };   // onend lo vuelve a abrir limpio
    let fraseAtenta = false;                         // esta frase empezó mientras Demon estaba atento
    let altLlamado = false;                          // otra lectura del reconocedor sí traía «Demon»
    const cerrarFrase = () => {
      voz.esperaT = null; barraEspera(false);
      const t = texto.trim(), atenta = fraseAtenta || Date.now() < voz.atentoHasta, llamado = altLlamado;
      reiniciar(); fraseAtenta = false; altLlamado = false;
      if (!t) return;
      const w = buscarDespierta(t);
      if (w) {
        const orden = t.slice(w.fin).trim();
        if (!orden) {                                // solo «Ey Demon»: queda atento a la siguiente frase
          voz.atentoHasta = Date.now() + ATENTO_MS;
          robot('escucha'); oyeVoz('🎤 ¿Sí? Dime…', 'parcial'); hablar('¿Sí?');
          return;
        }
        voz.atentoHasta = 0; procesarVoz(orden); return;
      }
      if (atenta || llamado || esOrdenDirecta(t)) { procesarVoz(t); return; }
      oyeVoz('💤 No era para mí: «' + t.slice(0, 60) + (t.length > 60 ? '…' : '') + '». Di «Ey Demon» y lo que quieras.', 'ignorado');
    };
    rec.onstart = () => { base = ''; texto = ''; if (voz.activa && $('#robot-oye')?.textContent === '—') oyeVoz('🎤 Te escucho…', 'parcial'); };
    rec.onresult = (ev) => {
      const todo = completo(ev);
      const t = nuevo(todo);
      if (!t) return;
      const w = buscarDespierta(t);
      const orden = w ? t.slice(w.fin).trim() : t;
      const pideAlto = esAltoSolo(t) || (w && esAltoSolo(orden));
      // Mientras Demon habla, lo que oye el micrófono es su propia voz: se ignora… salvo un ALTO, que siempre se obedece
      if (escuchandoseASiMismo() && !pideAlto) { base = todo; return; }
      if (pideAlto) {                                    // seguridad: alto inmediato (con o sin «Ey Demon»)
        try { sintesis && sintesis.cancel(); } catch { /* nada */ }
        clearTimeout(voz.esperaT); voz.esperaT = null; barraEspera(false);
        base = todo; texto = '';
        voz.turno++; pintarPlan([]); robot('feliz'); oyeVoz(t, 'final'); textoVoz('Alto ✋', 'ok'); enviar('DETENER', 'toque');
        return;
      }
      if (!texto && Date.now() < voz.atentoHasta) fraseAtenta = true;
      if (!w && !altLlamado) altLlamado = Array.from(ev.results).slice(ev.resultIndex)   // el nombre en otra lectura posible
        .some(r => Array.from(r).slice(1).some(a => buscarDespierta(a.transcript)));
      texto = t;
      clearTimeout(voz.esperaT);                         // sigues hablando: se reinicia la espera
      voz.esperaT = setTimeout(cerrarFrase, ESPERA_MS);
      if (w || fraseAtenta || altLlamado || Date.now() < voz.atentoHasta || esOrdenDirecta(t)) {   // le están hablando a Demon
        oyeVoz((orden || '…') + (orden ? '…' : ''), 'parcial');
        robot('escucha'); barraEspera(true);
      } else {
        oyeVoz('💤 ' + t, 'ignorado');                 // plática de alrededor: no interrumpe nada
      }
    };
    rec.onerror = (ev) => {
      if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') { aviso(ERROR_MIC[ev.error], true); apagarVoz(); return; }
      const m = ERROR_MIC[ev.error] ?? `Micrófono: ${ev.error}`;
      if (m) oyeVoz('⚠ ' + m, 'mal');
    };
    rec.onend = () => {
      if (voz.esperaT) { clearTimeout(voz.esperaT); cerrarFrase(); }   // cortó a media frase: se analiza lo que había y se reabre
      if (voz.activa && voz.rec === rec) setTimeout(() => { if (voz.activa && voz.rec === rec) try { rec.start(); } catch { /* ya iniciado */ } }, 250);
    };
    voz.rec = rec;
    rec.start();
  }

  function apagarVoz() {
    voz.activa = false; voz.turno++;
    clearTimeout(voz.esperaT); voz.esperaT = null; barraEspera(false);
    try { voz.rec && voz.rec.stop(); } catch { /* ya detenido */ }
    voz.rec = null;
    $('#voz-barra').hidden = true;
    robot('reposo'); textoVoz('En espera'); oyeVoz('—');
    $$('[data-accion="voz"]').forEach(b => { b.setAttribute('aria-pressed', 'false'); b.classList.remove('activa'); });
  }

  function alternarVoz() {
    if (voz.activa) { apagarVoz(); aviso('Control por voz apagado'); return; }
    if (!Reconocedor) { aviso('Este navegador no reconoce voz. Usa Safari o Chrome actualizados.', true); return; }
    voz.activa = true;
    $('#voz-barra').hidden = B.dataset.control === 'voz'; textoVoz('Di «Ey Demon» y luego lo que quieras. Espero a que termines.'); oyeVoz('—');
    robot('escucha');
    hablar('Estoy esperando tu orden');                           // el primer toque también desbloquea el audio en iPhone
    $$('[data-accion="voz"]').forEach(b => { b.setAttribute('aria-pressed', 'true'); b.classList.add('activa'); });
    try { escuchar(); } catch (e) { aviso('No se pudo usar el micrófono', true); apagarVoz(); }
  }

  // ---------- Acciones generales ----------
  document.addEventListener('click', (ev) => {
    const a = ev.target.closest('[data-accion]'); if (!a) return;
    const acc = a.dataset.accion;
    if (acc === 'cambiar') { soltarSostenido(); joySoltar(true); ir('selector'); }
    else if (acc === 'girar') girar();
    else if (acc === 'hoja') abrirHoja(a.dataset.tab);
    else if (acc === 'cerrar-hoja') cerrarHoja();
    else if (acc === 'wifi') borrarWifi();
    else if (acc === 'voz') alternarVoz();
    else if (acc === 'robot-alto') { voz.turno++; clearTimeout(voz.esperaT); voz.esperaT = null; barraEspera(false); robot('feliz'); textoVoz('Alto ✋', 'ok'); enviar('DETENER', 'toque'); }
    else if (acc === 'robot-voz') {
      voz.conVoz = !voz.conVoz; guardado('ctl.vozSimon', voz.conVoz ? 'si' : 'no');
      a.setAttribute('aria-pressed', String(voz.conVoz)); a.textContent = voz.conVoz ? '🔊 VOZ' : '🔇 MUDO';
      if (!voz.conVoz && sintesis) sintesis.cancel(); else hablar('Estoy esperando tu orden');
    }
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') cerrarHoja(); });

  // Reconexión del WebSocket al volver a la pestaña o recuperar la red: la hace servicios/socket.js

  // ---------- Joystick (modo "joy") ----------
  // Pointer Events: funciona con mouse, touch y pluma. Solo envía un comando cuando
  // cambia la dirección efectiva (no por cada píxel); al soltar vuelve al centro y pide DETENER.
  const JOY = { arriba: 'AVANZAR', abajo: 'RETROCEDER', izquierda: 'GIRAR_IZQUIERDA', derecha: 'GIRAR_DERECHA' };
  const ZONA_NEUTRAL = 0.3;          // fracción del radio útil donde no se mueve nada
  const joy = $('#joy'), perilla = $('#joy-perilla');
  let joyId = null, joyCmd = null;

  function joyPintar(dx, dy, dir) {
    perilla.style.transform = `translate(${dx}px, ${dy}px)`;
    joy.dataset.dir = dir || '';
    $('#joy-dir').textContent = dir ? bonito(JOY[dir]) : 'Neutral';
  }
  function joyMover(ev) {
    const c = joy.getBoundingClientRect();
    const radio = c.width / 2, max = radio * 0.58;
    let dx = ev.clientX - (c.left + radio), dy = ev.clientY - (c.top + radio);
    const d = Math.hypot(dx, dy);
    if (d > max) { dx *= max / d; dy *= max / d; }
    let dir = null;
    if (d > max * ZONA_NEUTRAL) dir = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'derecha' : 'izquierda') : (dy > 0 ? 'abajo' : 'arriba');
    const cmd = dir && st.comandos.get(JOY[dir])?.activo ? JOY[dir] : null;
    joyPintar(dx, dy, cmd ? dir : null);
    if (cmd === joyCmd) return;                   // misma dirección: no se reenvía nada
    joyCmd = cmd;
    if (cmd) { vibrar(12); B.classList.add('moviendo'); enviar(cmd, 'continuo'); }
    else { B.classList.remove('moviendo'); enviar('DETENER', 'toque'); }   // regresó a la zona neutral
  }
  function joySoltar(detener = true) {
    if (joyId === null) return;
    try { joy.releasePointerCapture(joyId); } catch { /* ya liberado */ }
    joyId = null; joy.classList.remove('activo'); joyPintar(0, 0, null);
    joyCmd = null; B.classList.remove('moviendo');
    if (detener) enviar('DETENER', 'toque');    // DETENER siempre al soltar, cancelar o perder el puntero
  }
  joy.addEventListener('pointerdown', (ev) => {
    if (B.dataset.control !== 'joy' || joyId !== null) return;
    ev.preventDefault();
    joyId = ev.pointerId; joy.setPointerCapture(joyId); joy.classList.add('activo');
    joyMover(ev);
  });
  joy.addEventListener('pointermove', (ev) => { if (ev.pointerId === joyId) joyMover(ev); });
  ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t =>
    joy.addEventListener(t, (ev) => { if (ev.pointerId === joyId) joySoltar(); }));
  joy.addEventListener('contextmenu', (e) => e.preventDefault());
  addEventListener('blur', () => joySoltar());
  document.addEventListener('visibilitychange', () => { if (document.hidden) joySoltar(); });

  // ---------- Cambio de vista (4.2) ----------
  // Al pasar a MONITOREO no queda nada «presionado»: se suelta el gamepad y, si el joystick estaba en uso, se manda DETENER.
  alCambiarVista((vista, anterior) => {
    if (anterior === 'control' && vista !== 'control') { soltarSostenido(); joySoltar(true); cerrarHoja(); }
  });

  // ---------- Inicio ----------
  B.dataset.orient = guardado('ctl.orient') || (esMovil() && innerHeight > innerWidth ? 'v' : 'h');
  guardado('ctl.apikey', null); guardado('ctl.origen', null);   // restos de versiones anteriores
  // 4.3: si el servidor revoca el canal (reasignación, baja o fin de la prueba) se avisa y se recargan las unidades
  socket.alRechazo((codigo) => {
    if (codigo === 4403 && sesion.token()) { aviso('Ya no tienes permiso sobre esa unidad', true); entrar(); }
  });
  return { entrar, mostrarLogin };
}
