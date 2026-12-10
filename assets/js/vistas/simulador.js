// =====================================================================
//  Simulación «Mostrar excavadora moverse»
//  Ventanita flotante con una excavadora vista desde arriba en un plano
//  cuadriculado que imita los comandos que se mandan desde CUALQUIER
//  control (RC, Gamepad, Joystick, Gestos, Demon, Sensores y rutinas DEMO).
//  Escucha el evento «movimiento» del WebSocket, así que también refleja lo
//  que mande otro dispositivo con la misma unidad. Es una simulación de los
//  comandos: no es video ni posición real de la máquina.
//
//  · No cambia el acomodo de ninguna pantalla: flota encima, se arrastra,
//    se minimiza a una píldora y recuerda dónde la dejaste.
//  · Vive dentro de #escena: en el modo «girar» del teléfono gira con el control.
// =====================================================================
import * as socket from '../servicios/socket.js';
import { idVehiculo, alCambiarVehiculo } from '../estado/vehiculo.js';
import { $, $$, guardado, bonito } from '../utilidades/dom.js';
import { familia } from '../monitoreo/colores.js';

// ---------- Física simple (1 unidad = largo de la excavadora) ----------
const VELOCIDAD = 0.55;   // unidades por segundo al avanzar o retroceder
const GIRO = 60;          // grados por segundo de las orugas (90° en 1.5 s, igual que Demon)
const CABINA = 60;        // grados por segundo de la cabina
const BRAZO = 0.7;        // fracción del recorrido por segundo
const PALA = 1.2;
const MAX_MS = 60000;     // igual que la duración máxima de un comando en el servidor
// Mismas reglas que el ESP32 (ESP32_IoT.ino), para que la máquina simulada se porte como la real:
const TOQUE_MS = 800;        // modo «toque»: un pulso corto y se detiene
const CONTINUO_MS = 30000;   // modo «continuo» (RC Clásico): sigue hasta otra orden o ALTO, con este tope
const MANTENER_MS = 1500;    // modo «mantener» (Gamepad): se detiene si deja de llegar el aviso «mantener»
const MINIMO_MS = 300;       // ningún botón se suelta antes de esto

const MOV = {
  AVANZAR: { v: 1 }, RETROCEDER: { v: -1 },
  GIRAR_IZQUIERDA: { w: -1 }, GIRAR_DERECHA: { w: 1 },
  ROTAR_IZQUIERDA: { c: -1 }, ROTAR_DERECHA: { c: 1 },
  SUBIR_BRAZO: { b: 1 }, BAJAR_BRAZO: { b: -1 },
  ABRIR_PALA: { p: 1 }, CERRAR_PALA: { p: -1 },
};
const DEMO_PASOS = ['AVANZAR', 'RETROCEDER', 'GIRAR_IZQUIERDA', 'GIRAR_DERECHA', 'ROTAR_IZQUIERDA', 'ROTAR_DERECHA', 'SUBIR_BRAZO', 'BAJAR_BRAZO', 'ABRIR_PALA', 'CERRAR_PALA'];

const nuevoEstado = () => ({
  x: 0, y: 0, th: 0, cab: 0, brazo: 0.35, pala: 0.2, luces: false, motor: false,
  mov: null, cmd: '', hasta: 0, desde: 0, sostenido: false, demo: false, demoSig: 0, sonidoHasta: 0,
  oruga: 0, orugaI: 0, orugaD: 0, rastro: [{ x: 0, y: 0 }], camX: 0, camY: 0,
});

const ICONO = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18h11M4 18a2 2 0 1 0 0 .01M13 18a2 2 0 1 0 0 .01M4 15h10v-4H8l-2 4M10 11V8h3l6-4 2 5-3 1-2-3"/></svg>';

export function iniciarSimulador() {
  const B = document.body;
  const escena = $('#escena');
  const barra = $('#escena .barra');
  if (!escena || !barra) return;

  // ---------- Opción en la barra común de TODOS los controles ----------
  const chip = document.createElement('button');
  chip.type = 'button';
  chip.className = 'chip chip-sim';
  chip.dataset.accion = 'simulador';
  chip.setAttribute('aria-pressed', 'false');
  chip.setAttribute('aria-label', 'Mostrar excavadora moverse');
  chip.title = 'Mostrar excavadora moverse';
  chip.innerHTML = `${ICONO}<span>Simulación</span><i class="chip-sim-check" aria-hidden="true"></i>`;
  const monitoreo = barra.querySelector('.chip-monitoreo');
  barra.insertBefore(chip, monitoreo || null);

  // ---------- Ventanita ----------
  const v = document.createElement('aside');
  v.className = 'sim'; v.id = 'sim'; v.hidden = true;
  v.setAttribute('aria-label', 'Simulación: excavadora moviéndose en un plano');
  v.innerHTML = `
    <header class="sim-cab">
      <span class="sim-asa" aria-hidden="true"><i></i><i></i><i></i></span>
      <b class="sim-titulo">Simulación</b>
      <span class="sim-cmd" data-familia="otro">—</span>
      <span class="sim-botones">
        <button type="button" class="sim-btn" data-sim="tamano" aria-label="Agrandar la simulación" title="Agrandar / achicar">
          <svg viewBox="0 0 24 24"><path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/></svg></button>
        <button type="button" class="sim-btn" data-sim="min" aria-label="Minimizar la simulación" title="Minimizar">
          <svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg></button>
        <button type="button" class="sim-btn" data-sim="cerrar" aria-label="Ocultar la simulación" title="Ocultar">
          <svg viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      </span>
    </header>
    <div class="sim-cuerpo">
      <canvas class="sim-plano sim-2d" role="img" aria-label="Plano con la excavadora vista desde arriba" hidden></canvas>
      <canvas class="sim-plano sim-3d" role="img" aria-label="Excavadora en 3D moviéndose en un terreno"></canvas>
      <span class="sim-cargando" aria-hidden="true">Cargando 3D…</span>
      <button type="button" class="sim-btn sim-vista" data-sim="vista" aria-label="Cambiar la vista de la cámara" title="Cambiar cámara">
        <svg viewBox="0 0 24 24"><path d="M3 7h3l2-3h8l2 3h3v13H3z"/><circle cx="12" cy="13" r="4"/></svg><b>Atrás</b></button>
      <button type="button" class="sim-btn sim-centrar" data-sim="centrar" aria-label="Regresar la excavadora al inicio" title="Regresar al inicio">
        <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></button>
      <div class="sim-hud">
        <span class="sim-dato"><small>Brazo</small><i class="sim-barra"><b data-hud="brazo"></b></i></span>
        <span class="sim-dato"><small>Pala</small><em data-hud="pala">—</em></span>
        <span class="sim-dato sim-luz" data-hud="luces" title="Luces">💡</span>
        <span class="sim-dato sim-motor" data-hud="motor" title="Motor">⚙</span>
      </div>
    </div>`;
  escena.appendChild(v);

  const lienzo = v.querySelector('.sim-2d');
  const lienzo3d = v.querySelector('.sim-3d');
  let ctx = null;                 // 2D solo si no hay 3D (un lienzo no puede tener los dos contextos)
  let vista3d = null, cargando3d = null;
  function preparar3d() {        // Three.js se descarga la primera vez que se muestra la simulación
    if (vista3d || cargando3d) return;
    v.classList.add('cargando');
    cargando3d = import('./simulador-3d.js?v=4')
      .then(m => m.crearVista3D(lienzo3d).then(vw => ({ vw, m })))
      .then(({ vw, m }) => {
        vista3d = vw; v.classList.remove('cargando');
        vw.ponerVista(guardado('ctl.simVista') || 'persecucion');
        v.querySelector('.sim-vista b').textContent = m.nombreVista(vw.vista());
        v.querySelector('.sim-vista').onclick = () => { const n = vw.cambiarVista(); guardado('ctl.simVista', n); v.querySelector('.sim-vista b').textContent = m.nombreVista(n); };
      })
      .catch(() => {                                     // sin WebGL o sin internet para Three.js: plano 2D
        v.classList.remove('cargando'); v.classList.add('solo-2d');
        lienzo3d.hidden = true; lienzo.hidden = false; ctx = lienzo.getContext('2d');
      });
  }
  let s = nuevoEstado();
  let activo = guardado('ctl.simulador') === 'si';
  let minimizada = guardado('ctl.simMin') === 'si';
  let grande = guardado('ctl.simGrande') === 'si';
  const llavePos = () => 'ctl.simPos.' + (B.dataset.control || 'rc') + (getComputedStyle(escena).transform !== 'none' ? '.girado' : '');
  const leerPos = () => { try { return JSON.parse(guardado(llavePos()) || 'null'); } catch { return null; } };
  let ultimo = performance.now(), cuadro = 0, hudT = 0;

  // ---------- Comandos ----------
  // modo: «toque», «continuo» o «mantener» (como llega en el evento «movimiento»); ms: duración fija (DEMO)
  function aplicar(cmd, ms = 0, desdeDemo = false, modo = '') {
    cmd = String(cmd || '').toUpperCase();
    const ahora = performance.now();
    if (!desdeDemo) s.demo = false;                       // como el ESP: cualquier otro botón termina la demo
    if (cmd === 'DETENER') { s.mov = null; s.demo = false; s.sostenido = false; }
    else if (MOV[cmd]) {
      const dur = ms > 0 ? ms : modo === 'continuo' ? CONTINUO_MS : modo === 'mantener' ? MANTENER_MS : modo ? TOQUE_MS : MAX_MS;
      if (s.mov !== MOV[cmd]) s.desde = ahora;              // mismo botón ya presionado: solo extiende el tiempo
      s.mov = MOV[cmd]; s.hasta = ahora + dur; s.sostenido = modo === 'mantener';
    }
    else if (cmd === 'LUCES') s.luces = !s.luces;
    else if (cmd === 'SONIDO') s.sonidoHasta = ahora + 1300;
    else if (cmd === 'ENCENDER') s.motor = !s.motor;
    else if (cmd === 'DEMO_FISICA') { s.demo = true; s.demoSig = 0; }
    else return;
    if (!desdeDemo) s.cmd = cmd;
    pintarCmd(desdeDemo ? 'DEMO_FISICA' : cmd);
  }
  function pintarCmd(cmd) {
    const e = v.querySelector('.sim-cmd');
    e.textContent = cmd ? (cmd === 'DEMO_FISICA' ? 'Demo' : bonito(cmd)) : '—';
    e.dataset.familia = familia(cmd);
  }

  socket.alMensaje((m) => {
    if (!m || typeof m !== 'object' || m.id_vehiculo !== idVehiculo()) return;
    if (m.evento === 'movimiento' && m.comando) aplicar(m.comando, 0, false, m.modo || 'toque');
    else if (m.evento === 'mantener') { if (s.mov && !s.demo) s.hasta = performance.now() + MANTENER_MS; }   // el botón sigue presionado
    else if (m.evento === 'soltar') {                     // botón soltado (o fin de la prueba): se detiene, respetando el mínimo
      if (s.mov && !s.demo) s.hasta = Math.max(s.desde + MINIMO_MS, performance.now());
    }
    else if (m.evento === 'demo_movimiento' && m.comando) aplicar(m.comando, Number(m.duracion_ms) || 0);
    else if (['demo_fin', 'demo_cancelada'].includes(m.evento)) aplicar('DETENER');
  });
  alCambiarVehiculo(() => { s = nuevoEstado(); pintarCmd(''); });
  // Como el ESP: sin enlace con el servidor no se mueve (la demo aleatoria sí sigue sola)
  socket.alCambiarEstado((e) => { if (e?.fase === 'desconectado' && s.mov && !s.demo) { s.mov = null; pintarCmd(''); } });

  // ---------- Física ----------
  function avanzar(dt, ahora) {
    if (s.demo && ahora >= s.demoSig) {
      const c = DEMO_PASOS[Math.floor(Math.random() * DEMO_PASOS.length)];
      const ms = 900 + Math.random() * 1300;
      aplicar(c, ms, true); s.demoSig = ahora + ms + 250;
    }
    if (s.mov && ahora >= s.hasta) s.mov = null;
    const m = s.mov || {};
    if (m.w) s.th += m.w * GIRO * dt;
    if (m.c) s.cab += m.c * CABINA * dt;
    if (m.b) s.brazo = Math.min(1, Math.max(0, s.brazo + m.b * BRAZO * dt));
    if (m.p) s.pala = Math.min(1, Math.max(0, s.pala + m.p * PALA * dt));
    if (m.v) {
      const r = s.th * Math.PI / 180, d = m.v * VELOCIDAD * dt;
      s.x += Math.sin(r) * d; s.y -= Math.cos(r) * d;
      const u = s.rastro[s.rastro.length - 1];
      if (Math.hypot(s.x - u.x, s.y - u.y) > 0.06) { s.rastro.push({ x: s.x, y: s.y }); if (s.rastro.length > 500) s.rastro.shift(); }
    }
    if (m.v || m.w) s.oruga = (s.oruga + (m.v ? m.v * VELOCIDAD : 0.6) * dt) % 0.16;
    if (m.v || m.w) {     // cada oruga por separado (3D): al girar en su lugar una avanza y la otra retrocede
      const av = (m.v || 0) * VELOCIDAD, gi = (m.w || 0) * 0.3;
      s.orugaI = (s.orugaI + (av + gi) * dt) % 1000; s.orugaD = (s.orugaD + (av - gi) * dt) % 1000;
    }
    // la cámara sigue a la excavadora con suavidad
    const k = Math.min(1, dt * 3);
    s.camX += (s.x - s.camX) * k; s.camY += (s.y - s.camY) * k;
  }

  // ---------- Dibujo (vista desde arriba) ----------
  function medir() {
    const r = lienzo.getBoundingClientRect();
    const dpr = Math.min(2, devicePixelRatio || 1);
    const w = Math.round(lienzo.clientWidth * dpr), h = Math.round(lienzo.clientHeight * dpr);
    if (w && h && (lienzo.width !== w || lienzo.height !== h)) { lienzo.width = w; lienzo.height = h; }
    return r;
  }
  function dibujar(ahora) {
    const W = lienzo.width, H = lienzo.height; if (!W || !H) return;
    const k = Math.min(W, H * 1.7) / 4.2;                 // píxeles por unidad (en franjas anchas, más cerca)
    const aPantalla = (x, y) => [(x - s.camX) * k + W / 2, (y - s.camY) * k + H / 2];
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#0a1020'; ctx.fillRect(0, 0, W, H);

    // cuadrícula (cada 1 unidad; más marcada cada 5)
    const x0 = Math.floor(s.camX - W / 2 / k) - 1, x1 = Math.ceil(s.camX + W / 2 / k) + 1;
    const y0 = Math.floor(s.camY - H / 2 / k) - 1, y1 = Math.ceil(s.camY + H / 2 / k) + 1;
    for (let gx = x0; gx <= x1; gx++) {
      const [px] = aPantalla(gx, 0);
      ctx.strokeStyle = gx % 5 === 0 ? 'rgba(91,134,255,.28)' : 'rgba(91,134,255,.10)'; ctx.lineWidth = 1;
      ctx.beginPath(); ctx.moveTo(px, 0); ctx.lineTo(px, H); ctx.stroke();
    }
    for (let gy = y0; gy <= y1; gy++) {
      const [, py] = aPantalla(0, gy);
      ctx.strokeStyle = gy % 5 === 0 ? 'rgba(91,134,255,.28)' : 'rgba(91,134,255,.10)';
      ctx.beginPath(); ctx.moveTo(0, py); ctx.lineTo(W, py); ctx.stroke();
    }
    // punto de inicio
    const [ox, oy] = aPantalla(0, 0);
    ctx.strokeStyle = 'rgba(125,249,255,.55)'; ctx.lineWidth = Math.max(1, k * 0.03);
    ctx.beginPath(); ctx.arc(ox, oy, k * 0.16, 0, Math.PI * 2); ctx.stroke();
    // rastro
    if (s.rastro.length > 1) {
      ctx.strokeStyle = 'rgba(125,249,255,.35)'; ctx.lineWidth = Math.max(1, k * 0.05); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.beginPath(); s.rastro.forEach((p, i) => { const [px, py] = aPantalla(p.x, p.y); i ? ctx.lineTo(px, py) : ctx.moveTo(px, py); });
      ctx.lineTo(...aPantalla(s.x, s.y)); ctx.stroke();
    }

    const [vx, vy] = aPantalla(s.x, s.y);
    ctx.save(); ctx.translate(vx, vy); ctx.scale(k, k); ctx.rotate(s.th * Math.PI / 180);

    // claxon: ondas
    if (ahora < s.sonidoHasta) {
      const t = 1 - (s.sonidoHasta - ahora) / 1300;
      for (let i = 0; i < 3; i++) {
        const f = (t + i / 3) % 1;
        ctx.strokeStyle = `rgba(244,114,182,${0.7 * (1 - f)})`; ctx.lineWidth = 0.035;
        ctx.beginPath(); ctx.arc(0, 0, 0.6 + f * 0.9, 0, Math.PI * 2); ctx.stroke();
      }
    }
    // luces: dos conos hacia el frente
    if (s.luces) {
      for (const lx of [-0.17, 0.17]) {
        const g = ctx.createRadialGradient(lx, -0.5, 0.02, lx, -0.5, 1.6);
        g.addColorStop(0, 'rgba(250,204,21,.55)'); g.addColorStop(1, 'rgba(250,204,21,0)');
        ctx.fillStyle = g; ctx.beginPath(); ctx.moveTo(lx, -0.5); ctx.lineTo(lx - 0.45, -2.0); ctx.lineTo(lx + 0.45, -2.0); ctx.closePath(); ctx.fill();
      }
    }
    // orugas
    for (const lado of [-1, 1]) {
      const ox2 = lado * 0.34;
      ctx.fillStyle = '#161a22'; redondo(ox2 - 0.11, -0.56, 0.22, 1.12, 0.07); ctx.fill();
      ctx.strokeStyle = '#3a404d'; ctx.lineWidth = 0.025;
      for (let ty = -0.56 + s.oruga; ty < 0.56; ty += 0.16) { ctx.beginPath(); ctx.moveTo(ox2 - 0.09, ty); ctx.lineTo(ox2 + 0.09, ty); ctx.stroke(); }
    }
    // chasis y flecha del frente
    ctx.fillStyle = '#2c313c'; redondo(-0.25, -0.44, 0.5, 0.88, 0.06); ctx.fill();
    ctx.fillStyle = '#7DF9FF'; ctx.beginPath(); ctx.moveTo(0, -0.62); ctx.lineTo(-0.08, -0.5); ctx.lineTo(0.08, -0.5); ctx.closePath(); ctx.fill();

    // cabina (gira sobre la base) + brazo + pala
    ctx.save(); ctx.translate(0, 0.04); ctx.rotate(s.cab * Math.PI / 180);
    const ang = (-12 + 80 * s.brazo) * Math.PI / 180;           // ángulo del brazo: abajo → arriba
    const largo = 0.32 + 0.78 * Math.cos(ang);                   // visto desde arriba, más alto = más corto
    const alto = Math.sin(ang);
    // sombra del brazo (se separa más cuanto más alto está)
    ctx.fillStyle = 'rgba(0,0,0,.35)';
    ctx.fillRect(0.02 + alto * 0.12, -0.22 - largo + alto * 0.1, 0.13, largo);
    // brazo
    ctx.fillStyle = alto > 0.4 ? '#F6CE80' : '#E0A93A';
    ctx.fillRect(-0.03, -0.22 - largo, 0.13, largo);
    // pala al final del brazo: abierta = ancha, cerrada = angosta
    const ancho = 0.2 + 0.18 * s.pala;
    ctx.fillStyle = '#9aa3b2';
    ctx.beginPath();
    ctx.moveTo(0.035 - 0.09, -0.2 - largo); ctx.lineTo(0.035 + 0.09, -0.2 - largo);
    ctx.lineTo(0.035 + ancho / 2, -0.32 - largo - 0.1 * s.pala); ctx.lineTo(0.035 - ancho / 2, -0.32 - largo - 0.1 * s.pala);
    ctx.closePath(); ctx.fill();
    // cuerpo de la cabina
    ctx.fillStyle = '#F2B84B'; redondo(-0.28, -0.28, 0.56, 0.6, 0.08); ctx.fill();
    ctx.fillStyle = '#C98F1E'; redondo(-0.24, 0.16, 0.48, 0.13, 0.04); ctx.fill();          // contrapeso
    ctx.fillStyle = '#10203f'; redondo(-0.22, -0.24, 0.2, 0.2, 0.04); ctx.fill();            // ventana
    ctx.fillStyle = 'rgba(125,249,255,.45)'; ctx.fillRect(-0.2, -0.22, 0.07, 0.06);
    if (s.motor) {                                                                            // escape con humo
      const f = (ahora / 600) % 1;
      ctx.fillStyle = `rgba(200,206,215,${0.5 * (1 - f)})`;
      ctx.beginPath(); ctx.arc(0.17, 0.08 - f * 0.25, 0.05 + f * 0.08, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
    ctx.restore();
  }
  function redondo(x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
  }
  function hud() {
    v.querySelector('[data-hud="brazo"]').style.width = Math.round(s.brazo * 100) + '%';
    v.querySelector('[data-hud="pala"]').textContent = s.pala > 0.66 ? 'Abierta' : s.pala < 0.34 ? 'Cerrada' : 'Media';
    v.querySelector('[data-hud="luces"]').classList.toggle('on', s.luces);
    v.querySelector('[data-hud="motor"]').classList.toggle('on', s.motor);
    v.classList.toggle('moviendo', !!s.mov || s.demo);
  }
  function bucle(ahora) {
    cuadro = 0;
    if (!visible()) return;
    const dt = Math.min(0.1, (ahora - ultimo) / 1000); ultimo = ahora;
    avanzar(dt, ahora);
    if (!minimizada) {
      if (vista3d) vista3d.dibujar(s, ahora);
      else if (ctx) { medir(); dibujar(ahora); }
    }
    if (ahora - hudT > 120) { hud(); hudT = ahora; }
    cuadro = requestAnimationFrame(bucle);
  }
  const arrancar = () => { if (!cuadro && visible()) { ultimo = performance.now(); cuadro = requestAnimationFrame(bucle); } };

  // ---------- Mostrar / ocultar ----------
  // Solo en la pantalla de control (no en Monitoreo, Administración, inicio de sesión ni el selector de controles)
  const enControl = () => B.dataset.pantalla === 'control' && !['monitoreo', 'admin'].includes(B.dataset.vista || '');
  const visible = () => activo && enControl() && !document.hidden;
  function actualizar() {
    chip.setAttribute('aria-pressed', String(activo));
    chip.classList.toggle('activa', activo);
    v.hidden = !(activo && enControl());
    v.classList.toggle('min', minimizada);
    v.classList.toggle('grande', grande);
    v.querySelector('[data-sim="min"]').setAttribute('aria-label', minimizada ? 'Mostrar la simulación' : 'Minimizar la simulación');
    v.querySelector('[data-sim="min"]').innerHTML = minimizada
      ? '<svg viewBox="0 0 24 24"><path d="M5 5h14v14H5z"/></svg>' : '<svg viewBox="0 0 24 24"><path d="M5 12h14"/></svg>';
    requestAnimationFrame(colocar);
    if (!v.hidden) { preparar3d(); arrancar(); }
  }
  chip.addEventListener('click', () => {
    activo = !activo; guardado('ctl.simulador', activo ? 'si' : 'no');
    if (activo) { minimizada = false; guardado('ctl.simMin', 'no'); }   // al activarla siempre se ve completa
    actualizar();
  });
  v.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-sim]'); if (!b) return;
    const a = b.dataset.sim;
    if (a === 'cerrar') { activo = false; guardado('ctl.simulador', 'no'); }
    else if (a === 'min') { minimizada = !minimizada; guardado('ctl.simMin', minimizada ? 'si' : 'no'); }
    else if (a === 'tamano') { grande = !grande; guardado('ctl.simGrande', grande ? 'si' : 'no'); }
    else if (a === 'centrar') { const { luces, motor } = s; s = nuevoEstado(); s.luces = luces; s.motor = motor; pintarCmd(''); }
    actualizar();
  });
  new MutationObserver(actualizar).observe(B, { attributes: true, attributeFilter: ['data-pantalla', 'data-vista', 'data-orient', 'data-control'] });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) arrancar(); });

  // ---------- Posición: se arrastra desde la barra de título y no se sale de la pantalla ----------
  // Se guarda como fracción del espacio libre (0..1), así se acomoda sola al girar el teléfono o cambiar de tamaño.
  const MARGEN = 8;
  function caja() {   // el contenedor real: la pantalla, o la escena si está girada (modo «girar» del teléfono)
    const girada = getComputedStyle(escena).transform !== 'none';
    // en computadora la barra es un menú lateral fijo a la izquierda: la ventana empieza a su derecha
    const barra = escena.querySelector(':scope > .barra');
    const izq = !girada && barra && getComputedStyle(barra).position === 'fixed' ? Math.round(barra.getBoundingClientRect().right) + MARGEN : MARGEN;
    return girada ? { w: escena.offsetWidth, h: escena.offsetHeight, girada, arriba: 52, izq }
      : { w: innerWidth, h: innerHeight, girada, arriba: (document.querySelector('.cabecera')?.offsetHeight || 0) + 52, izq };
  }
  // Pasa un rectángulo de la pantalla al sistema de coordenadas de la escena (que puede estar girada)
  function aLocal(r) {
    const cs = getComputedStyle(escena);
    if (cs.transform === 'none') return { x: r.left, y: r.top, w: r.width, h: r.height };
    // escena fija y girada desde su esquina superior izquierda (L, T): pantalla = (L, T) + M · local
    const inv = new DOMMatrix(cs.transform).inverse(), L = parseFloat(cs.left) || 0, T = parseFloat(cs.top) || 0;
    const ps = [[r.left, r.top], [r.right, r.top], [r.left, r.bottom], [r.right, r.bottom]]
      .map(([x, y]) => inv.transformPoint(new DOMPoint(x - L, y - T)));
    const xs = ps.map(p => p.x), ys = ps.map(p => p.y);
    return { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
  }
  // Busca el lugar que tape menos botones del control que se está usando
  function mejorLugar() {
    const c = caja(), W = v.offsetWidth, H = v.offsetHeight;
    const libreX = Math.max(0, c.w - W - MARGEN - c.izq), libreY = Math.max(0, c.h - H - MARGEN - c.arriba);
    const obst = Array.from(escena.querySelectorAll('button, select, a, input, video, canvas, .tecla, .lcd, .robot-pantalla, .joy'))
      .filter(el => !v.contains(el) && !el.closest('.barra') && el.offsetParent !== null)
      .map(el => el.getBoundingClientRect()).filter(r => r.width > 2 && r.height > 2).map(aLocal);
    let mejor = { fx: 0, fy: 1 }, menor = Infinity;
    const N = 8;
    for (let i = 0; i <= N; i++) for (let j = 0; j <= N; j++) {
      const fx = i / N, fy = j / N, x = c.izq + libreX * fx, y = c.arriba + libreY * fy;
      let tapa = 0;
      for (const o of obst) {
        const ix = Math.min(x + W, o.x + o.w) - Math.max(x, o.x), iy = Math.min(y + H, o.y + o.h) - Math.max(y, o.y);
        if (ix > 0 && iy > 0) tapa += ix * iy;
      }
      tapa += (fx + (1 - fy)) * 2;                      // a igualdad, prefiere abajo a la izquierda
      if (tapa < menor) { menor = tapa; mejor = { fx, fy }; }
    }
    return mejor;
  }
  // ---------- Teléfono en vertical: franja abajo y el control se encoge lo justo para caber completo ----------
  // (también con el control girado: la franja queda abajo del control, en su propio sistema girado)
  const esDock = () => matchMedia('(max-width: 899px) and (orientation: portrait)').matches;
  const girada = () => getComputedStyle(escena).transform !== 'none';
  const caj = (el) => aLocal(el.getBoundingClientRect());           // caja en coordenadas de la escena
  // El control se escala desde arriba (transform) y se recoge el espacio que sobra con margen negativo:
  // funciona igual con bloques de ancho fijo o al 100 % (cámara de Gestos, paneles de Sensores).
  const limpiar = (b) => { b.style.transform = ''; b.style.transformOrigin = ''; b.style.marginBottom = ''; b.style.marginTop = ''; b.style.marginRight = ''; };
  function ajustarDock(compacta = false) {
    const dock = !v.hidden && esDock();
    v.classList.toggle('compacta', dock && compacta);
    v.classList.toggle('dock', dock);
    v.classList.toggle('dock-girado', dock && girada());
    // girada: la orilla izquierda de la escena queda bajo la cabecera de la página; la franja empieza después
    v.style.setProperty('--sim-izq', dock && girada() ? ((document.querySelector('.cabecera')?.offsetHeight || 0) + 8) + 'px' : '8px');
    const bloques = Array.from(escena.children).filter(el => el !== v && !el.classList.contains('barra'));
    bloques.forEach(limpiar);
    escena.style.paddingBottom = '';
    B.classList.toggle('sim-dock', dock && !minimizada);
    if (!dock || minimizada) return dock;
    const pie = document.querySelector('.creditos')?.offsetHeight || 0;
    escena.style.paddingBottom = Math.max(0, v.offsetHeight + 10 - (girada() ? 0 : pie)) + 'px';
    const vb = bloques.filter(b => b.offsetParent !== null && getComputedStyle(b).display !== 'none');
    if (!vb.length) return dock;
    const fondo = () => Math.max(...vb.flatMap(b => [b, ...b.querySelectorAll('button, .tecla, select, a, input, canvas, video, .lcd')])
      .filter(el => el.offsetParent !== null).map(caj).filter(r => r.h > 0).map(r => r.y + r.h));
    const altos = vb.map(b => caj(b).h);                                 // alto natural, sin escala
    const limite = () => caj(v).y - 8;
    let z = 1;
    for (let i = 0; i < 3; i++) {                     // mide, escala y vuelve a medir hasta que todo quede arriba de la franja
      const arriba = Math.min(...vb.map(b => caj(b).y)), abajo = fondo();
      if (abajo <= limite() + 1) break;
      z = Math.max(0.5, z * (limite() - arriba) / (abajo - arriba));
      // cada bloque se escala desde su borde superior; el espacio que deja libre se recoge para que el siguiente suba
      vb.forEach((b, k) => {
        b.style.transformOrigin = 'top center';
        b.style.transform = `scale(${z.toFixed(3)})`;
        b.style.marginBottom = `${-(altos[k] * (1 - z)).toFixed(1)}px`;
      });
    }
    // pantalla muy chica: aun al mínimo no cabe → la franja se hace más baja y se vuelve a acomodar
    if (!compacta && fondo() > limite() + 1) return ajustarDock(true);
    return dock;
  }
  // ---------- Modo consola (dos pantallas): arriba la máquina, abajo el control ----------
  // Al activar la simulación el control se vuelve como una consola portátil: la pantalla 3D arriba con el
  // mismo bisel plateado, una bisagra y el control abajo. El control se encoge lo justo para que todo quepa
  // sin barra deslizante; si aun así no cabe, la pantalla de arriba se hace más baja.
  function ajustarConsola() {
    const on = !v.hidden && !minimizada;
    v.classList.toggle('consola', on); B.classList.toggle('sim-consola', on);
    const lado = on && girada();
    B.classList.toggle('sim-lado', lado);
    if (!on) return false;
    v.classList.remove('dock', 'dock-girado', 'compacta'); B.classList.remove('sim-dock');
    escena.style.paddingBottom = ''; v.style.left = ''; v.style.top = '';
    const bloques = Array.from(escena.children).filter(el => el !== v && !el.classList.contains('barra'));
    bloques.forEach(limpiar);
    const vb = bloques.filter(b => b.offsetParent !== null && getComputedStyle(b).display !== 'none');
    if (lado) return consolaLado(vb);
    const principal = vb.filter(b => !b.matches('.ayuda, .voz-barra'));
    const ce = getComputedStyle(escena), maxW = escena.clientWidth - parseFloat(ce.paddingLeft) - parseFloat(ce.paddingRight) - 16;
    const ancho = Math.min(maxW, Math.max(280, ...principal.map(b => caj(b).w)));
    v.style.setProperty('--consola-ancho', ancho + 'px');
    // girada (modo «girar» del teléfono): todo se mide en el sistema de la escena, que es más ancha que alta
    const limite = girada() ? escena.offsetHeight - 8 : innerHeight - (document.querySelector('.creditos')?.offsetHeight || 0) - 22;   // 22: aro plateado del control + aire
    const ponerAlto = (h) => v.style.setProperty('--alto-plano', Math.round(h) + 'px');
    let alto = Math.min(440, ancho * 0.5, limite * 0.42);
    ponerAlto(alto);
    if (!vb.length) return true;
    const altos = vb.map(b => caj(b).h);
    const piezas = vb.flatMap(b => [b, ...b.querySelectorAll('button, .tecla, select, a, input, canvas, video, .lcd')]);
    const fondo = () => Math.max(...piezas.filter(el => el.offsetParent !== null).map(caj).filter(r => r.h > 0).map(r => r.y + r.h));
    const arriba = () => Math.min(...vb.map(b => caj(b).y));
    let z = 1;
    const escalar = (zz) => vb.forEach((b, k) => {
      b.style.transformOrigin = 'top center'; b.style.transform = `scale(${zz.toFixed(3)})`;
      b.style.marginBottom = `${-(altos[k] * (1 - zz)).toFixed(1)}px`;
    });
    const encoger = (minimo) => {
      for (let i = 0; i < 4 && fondo() > limite + 1; i++) {
        const a = arriba(), f = fondo(); z = Math.max(minimo, z * (limite - a) / (f - a)); escalar(z);
      }
    };
    encoger(0.66);                                              // primero se encoge un poco el control
    if (fondo() > limite + 1) { alto = Math.max(130, alto - (fondo() - limite)); ponerAlto(alto); }   // luego baja la pantalla
    encoger(0.42);                                              // y si no, el control se encoge más
    if (z === 1 && fondo() < limite - 12) { alto = Math.min(ancho * 0.62, 520, alto + (limite - fondo() - 12)); ponerAlto(alto); }   // sobra: pantalla más grande
    if (z < 1) v.style.setProperty('--consola-ancho', Math.max(280, Math.min(maxW, ancho * z + 24)) + 'px');   // mismo ancho que el control encogido
    return true;
  }
  // Control girado (teléfono en vertical, se usa acostado): la escena es ancha y baja, así que la pantalla
  // va a la izquierda con la bisagra al lado y el control a la derecha, aprovechando todo el ancho.
  // La orilla izquierda de la escena queda bajo la cabecera de la página: ese tramo se deja libre.
  function consolaLado(vb) {
    escena.style.setProperty('--lado-izq', ((document.querySelector('.cabecera')?.offsetHeight || 0) + 10) + 'px');
    escena.style.setProperty('--lado-der', ((document.querySelector('.creditos')?.offsetHeight || 0) + 10) + 'px');   // el pie de la página tapa la otra orilla
    const ce = getComputedStyle(escena);
    const barra = escena.querySelector(':scope > .barra');
    // hueco entre piezas (gap de la escena) y unos px de holgura para que nunca brinque a otra fila
    const libreW = escena.clientWidth - parseFloat(ce.paddingLeft) - parseFloat(ce.paddingRight)
      - (parseFloat(ce.columnGap) || 0) * vb.length - 6;
    const libreH = escena.clientHeight - parseFloat(ce.paddingTop) - parseFloat(ce.paddingBottom) - (barra?.offsetHeight || 0) - 14;
    const BISEL_V = 30, BISEL_H = 36, BISAGRA = 34;                  // relleno del bisel y hueco de la bisagra
    const naturales = vb.map(b => ({ w: b.offsetWidth, h: b.offsetHeight }));
    const ctlW = naturales.reduce((s, n) => s + n.w, 0) || 1, ctlH = Math.max(1, ...naturales.map(n => n.h));
    // la pantalla toma el alto disponible y un ancho proporcionado; el control se escala con lo que sobra
    let alto = Math.max(120, libreH - BISEL_V);
    let ancho = Math.min(alto * 1.35 + BISEL_H, libreW * 0.48);
    alto = Math.min(alto, (ancho - BISEL_H) / 1.1);
    let z = Math.min(1, (libreW - ancho - BISAGRA) / ctlW, libreH / ctlH);
    if (z < 0.6) {                                                  // control demasiado chico: se le cede ancho
      ancho = Math.max(220, libreW - BISAGRA - ctlW * 0.6);
      z = Math.min(1, (libreW - ancho - BISAGRA) / ctlW, libreH / ctlH);
      alto = Math.min(alto, (ancho - BISEL_H) / 1.1);
    }
    v.style.setProperty('--consola-ancho', Math.round(ancho) + 'px');
    v.style.setProperty('--alto-plano', Math.round(alto) + 'px');
    vb.forEach((b, k) => {
      b.style.transformOrigin = 'top left'; b.style.transform = `scale(${z.toFixed(3)})`;
      b.style.marginRight = `${-(naturales[k].w * (1 - z)).toFixed(1)}px`;
      b.style.marginBottom = `${-(naturales[k].h * (1 - z)).toFixed(1)}px`;
    });
    return true;
  }
  function colocar() {
    if (ajustarConsola()) return;
    if (v.hidden) { ajustarDock(); return; }
    if (ajustarDock()) { v.style.left = ''; v.style.top = ''; return; }
    const c = caja();
    const libreX = Math.max(0, c.w - v.offsetWidth - MARGEN - c.izq);
    const libreY = Math.max(0, c.h - v.offsetHeight - MARGEN - c.arriba);
    const p = leerPos() || mejorLugar();
    v.style.left = Math.round(c.izq + libreX * Math.min(1, Math.max(0, p.fx))) + 'px';
    v.style.top = Math.round(c.arriba + libreY * Math.min(1, Math.max(0, p.fy))) + 'px';
  }
  addEventListener('resize', () => requestAnimationFrame(colocar));
  new ResizeObserver(() => requestAnimationFrame(colocar)).observe(v);

  const asa = v.querySelector('.sim-cab');
  let arrastre = null;
  asa.addEventListener('pointerdown', (ev) => {
    if (ev.target.closest('button') || v.classList.contains('dock') || v.classList.contains('consola')) return;
    ev.preventDefault();
    asa.setPointerCapture(ev.pointerId);
    const m = new DOMMatrix(getComputedStyle(escena).transform === 'none' ? undefined : getComputedStyle(escena).transform).inverse();
    arrastre = { id: ev.pointerId, x: ev.clientX, y: ev.clientY, left: v.offsetLeft, top: v.offsetTop, m };
    v.classList.add('arrastrando');
  });
  asa.addEventListener('pointermove', (ev) => {
    if (!arrastre || ev.pointerId !== arrastre.id) return;
    const dx = ev.clientX - arrastre.x, dy = ev.clientY - arrastre.y;
    const lx = arrastre.m.a * dx + arrastre.m.c * dy, ly = arrastre.m.b * dx + arrastre.m.d * dy;   // en el sistema de la escena
    const c = caja();
    const left = Math.min(c.w - v.offsetWidth - MARGEN, Math.max(c.izq, arrastre.left + lx));
    const top = Math.min(c.h - v.offsetHeight - MARGEN, Math.max(c.arriba, arrastre.top + ly));
    v.style.left = left + 'px'; v.style.top = top + 'px';
  });
  const soltar = (ev) => {
    if (!arrastre || ev.pointerId !== arrastre.id) return;
    arrastre = null; v.classList.remove('arrastrando');
    const c = caja();
    const libreX = Math.max(1, c.w - v.offsetWidth - MARGEN - c.izq), libreY = Math.max(1, c.h - v.offsetHeight - MARGEN - c.arriba);
    guardado(llavePos(), JSON.stringify({ fx: (v.offsetLeft - c.izq) / libreX, fy: (v.offsetTop - c.arriba) / libreY }));
  };
  asa.addEventListener('pointerup', soltar);
  asa.addEventListener('pointercancel', soltar);

  pintarCmd('');
  actualizar();
  // Para pruebas desde la consola: window.__simular('AVANZAR')
  window.__simular = (c, ms) => aplicar(c, ms);
}
