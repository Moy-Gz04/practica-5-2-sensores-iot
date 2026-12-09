// =====================================================================
//  Vista 3D de la simulación (Three.js). La carga simulador.js solo cuando
//  se activa «Mostrar excavadora moverse»; si el aparato no tiene WebGL,
//  se queda la vista 2D.
//  Lee el mismo estado que la física 2D: x, y (plano), th (rumbo), cab
//  (cabina), brazo 0..1, pala 0..1, luces, motor, sonidoHasta, orugaI/orugaD,
//  rastro.
//
//  La excavadora está articulada como una real:
//   · orugas con eslabones que dan la vuelta a catarina, rueda guía y rodillos
//     (cada oruga por separado: al girar en su lugar una va hacia adelante y la otra hacia atrás);
//   · tornamesa → pluma → balancín → cucharón, cada uno en su perno;
//   · pistones hidráulicos (camisa + vástago cromado) que se estiran entre sus pernos;
//   · el cucharón no atraviesa el suelo: si llega abajo, la pluma se detiene en el piso;
//   · al cerrar la pala junto al suelo se llena de tierra y al abrirla la suelta.
//  Todo se mueve con suavidad (arranque y frenado), con cabeceo al acelerar.
// =====================================================================
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

export const VISTAS = ['persecucion', 'aerea', 'arriba'];
const NOMBRE_VISTA = { persecucion: 'Atrás', aerea: 'Aérea', arriba: 'Arriba' };
export const nombreVista = (v) => NOMBRE_VISTA[v] || v;

const RAD = Math.PI / 180;
const lerp = (a, b, t) => a + (b - a) * t;

export async function crearVista3D(lienzo) {
  const T = await import(THREE_URL);
  const prueba = document.createElement('canvas');
  if (!(prueba.getContext('webgl2') || prueba.getContext('webgl'))) throw new Error('Sin WebGL');

  const renderer = new T.WebGLRenderer({ canvas: lienzo, antialias: true, powerPreference: 'low-power' });
  renderer.setPixelRatio(Math.min(2, devicePixelRatio || 1));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFSoftShadowMap;
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping;

  const escena = new T.Scene();
  escena.background = new T.Color('#0a1020');
  escena.fog = new T.Fog('#0a1020', 9, 22);
  const camara = new T.PerspectiveCamera(42, 1, 0.05, 60);

  // ---------- Luz ----------
  escena.add(new T.HemisphereLight('#bcd2ff', '#1a1f2b', 1.1));
  const sol = new T.DirectionalLight('#ffffff', 2.2);
  sol.castShadow = true;
  sol.shadow.mapSize.set(1024, 1024);
  Object.assign(sol.shadow.camera, { left: -3, right: 3, top: 3, bottom: -3, near: 0.5, far: 20 });
  sol.shadow.bias = -0.0015;
  escena.add(sol, sol.target);

  // ---------- Terreno ----------
  const suelo = new T.Mesh(new T.PlaneGeometry(80, 80), new T.MeshStandardMaterial({ color: '#141b2c', roughness: 0.95 }));
  suelo.rotation.x = -Math.PI / 2; suelo.receiveShadow = true;
  escena.add(suelo);
  const rejilla = new T.GridHelper(40, 40, '#3557c9', '#1f2d55');
  rejilla.position.y = 0.002; rejilla.material.transparent = true; rejilla.material.opacity = 0.75;
  escena.add(rejilla);
  const inicio = new T.Mesh(new T.RingGeometry(0.14, 0.18, 40), new T.MeshBasicMaterial({ color: '#7DF9FF', transparent: true, opacity: 0.7 }));
  inicio.rotation.x = -Math.PI / 2; inicio.position.y = 0.004;
  escena.add(inicio);

  // rastro
  const MAX_RASTRO = 600;
  const rastroGeo = new T.BufferGeometry();
  rastroGeo.setAttribute('position', new T.BufferAttribute(new Float32Array(MAX_RASTRO * 3), 3));
  const rastro = new T.Line(rastroGeo, new T.LineBasicMaterial({ color: '#7DF9FF', transparent: true, opacity: 0.6 }));
  rastro.frustumCulled = false;
  escena.add(rastro);

  // ---------- Materiales y piezas ----------
  const mat = (color, extra = {}) => new T.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25, ...extra });
  const AMARILLO = mat('#F2B84B'), AMARILLO_OSC = mat('#C98F1E'), NEGRO = mat('#1b1f27', { roughness: 0.8 }),
    GRIS = mat('#3b414d', { roughness: 0.7 }), GOMA = mat('#23272f', { roughness: 0.9, metalness: 0.1 }),
    ACERO = mat('#8b93a3', { metalness: 0.7, roughness: 0.35 }), CROMO = mat('#dfe4ec', { metalness: 0.95, roughness: 0.15 }),
    VIDRIO = mat('#16305c', { metalness: 0.1, roughness: 0.12, emissive: '#0b2a55', emissiveIntensity: 0.6 }),
    TIERRA = mat('#7a5a3a', { roughness: 1, metalness: 0 });
  const malla = (geo, m) => { const o = new T.Mesh(geo, m); o.castShadow = true; o.receiveShadow = true; return o; };
  const caja = (w, h, d, m) => malla(new T.BoxGeometry(w, h, d), m);
  const cil = (r, h, m, seg = 16) => malla(new T.CylinderGeometry(r, r, h, seg), m);
  const perno = (r, largo, m = ACERO) => { const p = cil(r, largo, m, 12); p.rotation.z = Math.PI / 2; return p; };   // eje a lo ancho (x)
  // Caja con esquinas redondeadas vistas desde arriba (cuerpo, contrapeso)
  function redondo(w, h, d, r, m) {
    const s = new T.Shape(), x = -w / 2, z = -d / 2;
    s.moveTo(x + r, z); s.lineTo(x + w - r, z); s.quadraticCurveTo(x + w, z, x + w, z + r);
    s.lineTo(x + w, z + d - r); s.quadraticCurveTo(x + w, z + d, x + w - r, z + d);
    s.lineTo(x + r, z + d); s.quadraticCurveTo(x, z + d, x, z + d - r);
    s.lineTo(x, z + r); s.quadraticCurveTo(x, z, x + r, z);
    const g = new T.ExtrudeGeometry(s, { depth: h, bevelEnabled: true, bevelThickness: 0.01, bevelSize: 0.01, bevelSegments: 2, curveSegments: 6 });
    g.rotateX(Math.PI / 2); g.translate(0, h / 2, 0);
    return malla(g, m);
  }
  // Pieza recortada con su silueta lateral (puntos [z, y]) y extruida a lo ancho (x), centrada
  function perfil(puntos, ancho, m) {
    const s = new T.Shape(puntos.map(([z, y]) => new T.Vector2(z, y)));
    const g = new T.ExtrudeGeometry(s, { depth: ancho, bevelEnabled: true, bevelThickness: 0.005, bevelSize: 0.005, bevelSegments: 1, curveSegments: 8 });
    g.rotateY(-Math.PI / 2); g.translate(ancho / 2, 0, 0);
    return malla(g, m);
  }
  const punto = (padre, x, y, z) => { const o = new T.Object3D(); o.position.set(x, y, z); padre.add(o); return o; };

  const maquina = new T.Group(); escena.add(maquina);
  const cuerpo = new T.Group(); maquina.add(cuerpo);          // cabecea y vibra sin mover la posición en el plano

  // ---------- Tren de rodaje: orugas de eslabones ----------
  const OR = { L: 0.86, R: 0.095, cy: 0.105 };
  const PER = 2 * OR.L + 2 * Math.PI * OR.R;
  function puntoOruga(t) {   // recorrido del eslabón: abajo hacia atrás → catarina → arriba hacia adelante → rueda guía
    const { L, R, cy } = OR; t = ((t % PER) + PER) % PER;
    if (t < L) return [-L / 2 + t, cy - R, 0];
    t -= L;
    if (t < Math.PI * R) { const a = -Math.PI / 2 + t / R; return [L / 2 + R * Math.cos(a), cy + R * Math.sin(a), a + Math.PI / 2]; }
    t -= Math.PI * R;
    if (t < L) return [L / 2 - t, cy + R, Math.PI];
    t -= L;
    const a = Math.PI / 2 + t / R; return [-L / 2 + R * Math.cos(a), cy + R * Math.sin(a), a + Math.PI / 2];
  }
  const orugas = [];
  for (const lado of [-1, 1]) {
    const g = new T.Group(); g.position.x = lado * 0.33; cuerpo.add(g);
    const bastidor = caja(0.1, 0.09, OR.L - 0.08, AMARILLO_OSC); bastidor.position.y = OR.cy; g.add(bastidor);
    const giran = [];
    const rueda = (r, y, z, m, rayos) => {
      const w = cil(r, 0.15, m, 20); w.rotation.z = Math.PI / 2; w.position.set(0, y, z); g.add(w);
      if (rayos) for (let k = 0; k < 3; k++) { const piv = new T.Group(); piv.rotation.y = k * Math.PI / 3; piv.add(caja(0.02, 0.156, r * 1.6, NEGRO)); w.add(piv); }
      giran.push({ w, k: 1 / r });
    };
    rueda(OR.R - 0.02, OR.cy, OR.L / 2, ACERO, true);       // catarina (atrás)
    rueda(OR.R - 0.02, OR.cy, -OR.L / 2, ACERO, true);      // rueda guía (adelante)
    for (const z of [-0.22, 0, 0.22]) rueda(0.034, OR.cy - OR.R + 0.05, z, NEGRO, false);   // rodillos inferiores
    rueda(0.026, OR.cy + OR.R - 0.035, 0, NEGRO, false);                                       // rodillo superior
    const zapatas = [], N = 32;
    for (let i = 0; i < N; i++) {
      const z = caja(0.2, 0.016, PER / N * 0.84, GOMA);
      const garra = caja(0.2, 0.012, 0.012, NEGRO); garra.position.y = -0.013; z.add(garra);
      g.add(z); zapatas.push(z);
    }
    orugas.push({ lado, zapatas, giran });
  }
  const marco = caja(0.46, 0.08, 0.5, GRIS); marco.position.y = 0.17; cuerpo.add(marco);
  const corona = cil(0.21, 0.05, NEGRO, 36); corona.position.y = 0.235; cuerpo.add(corona);

  // ---------- Tornamesa (todo lo de arriba gira sobre la corona) ----------
  const torre = new T.Group(); torre.position.y = 0.26; cuerpo.add(torre);
  const base = redondo(0.62, 0.04, 0.7, 0.06, GRIS); base.position.set(0, 0.02, 0.06); torre.add(base);
  const casa = redondo(0.6, 0.18, 0.5, 0.06, AMARILLO); casa.position.set(0.02, 0.13, 0.1); torre.add(casa);
  const contrapeso = redondo(0.62, 0.2, 0.16, 0.07, AMARILLO_OSC); contrapeso.position.set(0, 0.12, 0.4); torre.add(contrapeso);
  const cofre = caja(0.3, 0.05, 0.3, AMARILLO); cofre.position.set(0.13, 0.245, 0.18); torre.add(cofre);
  for (let k = 0; k < 4; k++) { const r = caja(0.24, 0.008, 0.02, NEGRO); r.position.set(0.13, 0.272, 0.08 + k * 0.06); torre.add(r); }
  const escape = cil(0.018, 0.16, NEGRO, 10); escape.position.set(0.22, 0.33, 0.26); torre.add(escape);
  const barandal = cil(0.007, 0.34, CROMO, 6); barandal.rotation.x = Math.PI / 2; barandal.position.set(0.29, 0.32, 0.12); torre.add(barandal);
  // cabina del operador (adelante a la izquierda, junto a la pluma)
  const cab = new T.Group(); cab.position.set(-0.17, 0.22, -0.1); torre.add(cab);
  const cabCuerpo = caja(0.24, 0.3, 0.28, AMARILLO); cabCuerpo.position.y = 0.15; cab.add(cabCuerpo);
  const techo = caja(0.26, 0.025, 0.31, AMARILLO_OSC); techo.position.y = 0.31; cab.add(techo);
  const vFrente = caja(0.2, 0.21, 0.012, VIDRIO); vFrente.position.set(0, 0.17, -0.142); cab.add(vFrente);
  const vIzq = caja(0.012, 0.2, 0.23, VIDRIO); vIzq.position.set(-0.122, 0.17, 0); cab.add(vIzq);
  const vDer = caja(0.012, 0.2, 0.23, VIDRIO); vDer.position.set(0.122, 0.17, 0); cab.add(vDer);
  const vAtras = caja(0.2, 0.12, 0.012, VIDRIO); vAtras.position.set(0, 0.2, 0.142); cab.add(vAtras);
  const torretaMat = new T.MeshStandardMaterial({ color: '#ff9f1c', emissive: '#ff7b00', emissiveIntensity: 0 });
  const torreta = malla(new T.CylinderGeometry(0.018, 0.022, 0.03, 12), torretaMat); torreta.position.set(0.08, 0.335, 0.1); cab.add(torreta);
  // faros en el techo de la cabina
  const faroMat = new T.MeshStandardMaterial({ color: '#fff7d6', emissive: '#facc15', emissiveIntensity: 0 });
  const conos = [];
  for (const [x, y, z] of [[-0.2, 0.55, -0.24], [0.05, 0.37, -0.36]]) {
    const f = caja(0.05, 0.035, 0.02, faroMat); f.position.set(x, y, z); torre.add(f);
    const luz = new T.SpotLight('#ffe9a3', 0, 6, 0.45, 0.5, 1.2);
    luz.position.set(x, y, z - 0.01); luz.target.position.set(x, 0, -2.4); torre.add(luz, luz.target);
    const cono = new T.Mesh(new T.ConeGeometry(0.38, 1.7, 24, 1, true), new T.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide }));
    cono.rotation.x = -Math.PI / 2 - 0.25; cono.position.set(x, y - 0.2, z - 0.82); torre.add(cono);
    conos.push({ luz, cono });
  }

  // ---------- Pluma → balancín → cucharón ----------
  const PIE = [0.07, 0.17, -0.28];                              // perno de la pluma en la tornamesa
  const soporte = caja(0.16, 0.1, 0.12, GRIS); soporte.position.set(PIE[0], PIE[1] - 0.03, PIE[2] + 0.02); torre.add(soporte);
  const pluma = new T.Group(); pluma.position.set(...PIE); torre.add(pluma);
  pluma.add(perfil([[0.04, 0.05], [-0.3, 0.27], [-0.43, 0.28], [-0.78, 0.07], [-0.78, -0.02], [-0.72, -0.04],
    [-0.42, 0.17], [-0.31, 0.16], [0.0, -0.05], [0.05, -0.02]], 0.085, AMARILLO));
  pluma.add(perno(0.025, 0.13));
  const OREJA_PLUMA = caja(0.05, 0.06, 0.06, AMARILLO_OSC); OREJA_PLUMA.position.set(0, 0.3, -0.38); pluma.add(OREJA_PLUMA);
  const PUNTA_PLUMA = [-0.75, 0.02];
  const balancin = new T.Group(); balancin.position.set(0, PUNTA_PLUMA[1], PUNTA_PLUMA[0]); pluma.add(balancin);
  balancin.add(perfil([[0.11, 0.14], [0.13, 0.08], [0.06, -0.03], [0.0, -0.045], [-0.5, -0.03], [-0.54, 0.0],
    [-0.5, 0.03], [0.0, 0.08], [0.06, 0.12]], 0.068, AMARILLO_OSC));
  balancin.add(perno(0.022, 0.12));
  const PUNTA_BAL = -0.5;
  const cucharon = new T.Group(); cucharon.position.set(0, 0, PUNTA_BAL); balancin.add(cucharon);
  cucharon.add(perno(0.02, 0.24));
  // cucharón: casco curvo (arco con grosor) con orejas laterales y dientes
  const C = [-0.084, -0.1], RC = 0.13, A0 = 50, A1 = -205;
  const arco = (r, de, a, pasos = 18) => Array.from({ length: pasos + 1 }, (_, i) => {
    const ang = lerp(de, a, i / pasos) * RAD; return [C[0] + r * Math.cos(ang), C[1] + r * Math.sin(ang)];
  });
  const casco = [...arco(RC, A0, A1), ...arco(RC - 0.02, A1, A0)];
  cucharon.add(perfil(casco, 0.2, ACERO));
  for (const x of [-0.105, 0.105]) {
    const lado = perfil([[0.02, 0.01], [0.05, -0.1], [-0.08, -0.23], [-0.2, -0.12], [-0.2, -0.05]], 0.012, ACERO);
    lado.position.x = x; cucharon.add(lado);
  }
  const fin = A1 * RAD, puntaZ = C[0] + RC * Math.cos(fin), puntaY = C[1] + RC * Math.sin(fin);
  for (const x of [-0.075, -0.025, 0.025, 0.075]) {
    const d = caja(0.028, 0.016, 0.05, NEGRO); d.position.set(x, puntaY + 0.004, puntaZ - 0.02); d.rotation.x = -0.45; cucharon.add(d);
  }
  const tierra = malla(new T.SphereGeometry(0.1, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), TIERRA);
  tierra.position.set(C[0] - 0.01, C[1] + 0.02, 0); tierra.rotation.x = 0.2; tierra.visible = false; cucharon.add(tierra);
  // puntos para no atravesar el suelo
  const dientes = punto(cucharon, 0, puntaY - 0.01, puntaZ - 0.04);
  const panza = punto(cucharon, 0, C[1] - RC, C[0]);
  const codo = punto(balancin, 0, -0.06, 0.0);

  // ---------- Pistones hidráulicos (se estiran entre sus pernos) ----------
  const ARRIBA = new T.Vector3(0, 1, 0), FRENTE = new T.Vector3(0, 0, 1);
  const pistones = [];
  function piston(a, b, rCamisa, rVastago, fraccion) {
    const camisa = cil(rCamisa, 1, AMARILLO_OSC, 12); camisa.geometry.translate(0, 0.5, 0);
    const vastago = cil(rVastago, 1, CROMO, 10); vastago.geometry.translate(0, 0.5, 0);
    torre.add(camisa, vastago);
    pistones.push({ a, b, camisa, vastago, fraccion, largoCamisa: 0 });
  }
  const pa = new T.Vector3(), pb = new T.Vector3(), dir = new T.Vector3();
  function moverPistones() {
    torre.updateMatrixWorld(true);
    for (const p of pistones) {
      p.a.getWorldPosition(pa); p.b.getWorldPosition(pb); torre.worldToLocal(pa); torre.worldToLocal(pb);
      dir.subVectors(pb, pa); const largo = dir.length(); dir.normalize();
      if (!p.largoCamisa) p.largoCamisa = largo * p.fraccion;   // se fija con la pose inicial
      p.camisa.position.copy(pa); p.camisa.quaternion.setFromUnitVectors(ARRIBA, dir); p.camisa.scale.set(1, p.largoCamisa, 1);
      p.vastago.position.copy(pb); p.vastago.quaternion.setFromUnitVectors(ARRIBA, dir.negate());
      p.vastago.scale.set(1, Math.max(0.02, largo - p.largoCamisa * 0.92), 1);
    }
  }
  for (const x of [-0.06, 0.06]) {                              // dos pistones de pluma
    piston(punto(torre, PIE[0] + x, 0.09, -0.36), punto(pluma, x, 0.14, -0.3), 0.022, 0.012, 0.55);
  }
  piston(punto(pluma, 0, 0.31, -0.36), punto(balancin, 0, 0.13, 0.11), 0.02, 0.011, 0.55);        // balancín
  const ojo = punto(cucharon, 0, -0.035, 0.055);                                                  // perno de la biela del cucharón
  piston(punto(balancin, 0, 0.1, -0.02), ojo, 0.017, 0.009, 0.5);                                 // cucharón
  // biela entre el balancín y el cucharón
  const biela = caja(0.05, 0.016, 1, ACERO); biela.geometry.translate(0, 0, 0.5); torre.add(biela);
  const anclaBiela = punto(balancin, 0, 0.0, PUNTA_BAL + 0.1);

  // ---------- Claxon (anillos), humo, polvo y tierra que cae ----------
  const anillos = [0, 1, 2].map(() => {
    const a = new T.Mesh(new T.RingGeometry(0.96, 1, 48), new T.MeshBasicMaterial({ color: '#F472B6', transparent: true, opacity: 0, depthWrite: false }));
    a.rotation.x = -Math.PI / 2; a.position.y = 0.01; maquina.add(a); return a;
  });
  const humo = [0, 1, 2, 3].map(() => {
    const h = new T.Mesh(new T.SphereGeometry(0.05, 10, 8), new T.MeshBasicMaterial({ color: '#c9ced7', transparent: true, opacity: 0, depthWrite: false }));
    torre.add(h); return h;
  });
  const polvoMat = () => new T.MeshBasicMaterial({ color: '#8d8a83', transparent: true, opacity: 0, depthWrite: false });
  const polvo = Array.from({ length: 24 }, () => { const p = new T.Mesh(new T.SphereGeometry(0.04, 8, 6), polvoMat()); p.visible = false; escena.add(p); return { p, vida: 0 }; });
  let polvoSig = 0, polvoI = 0;
  const terrones = Array.from({ length: 18 }, () => { const m = caja(0.03, 0.03, 0.03, TIERRA); m.visible = false; escena.add(m); return { m, v: new T.Vector3(), vida: 0 }; });
  let terronI = 0;

  // ---------- Pose suavizada ----------
  const d = { x: 0, y: 0, th: 0, cab: 0, brazo: 0.35, pala: 0.2, oI: 0, oD: 0, ok: false };
  let vel = 0, velAnt = 0, cabeceo = 0, carga = 0, palaAnt = 0.2, ultimo = 0;
  const tmp = new T.Vector3();

  function posar(dt, ahora, s) {
    const k = 1 - Math.exp(-dt * 12);
    if (!d.ok) { Object.assign(d, { x: s.x, y: s.y, th: s.th, cab: s.cab, brazo: s.brazo, pala: s.pala, oI: s.orugaI || 0, oD: s.orugaD || 0, ok: true }); palaAnt = s.pala; }
    const px = d.x, py = d.y;
    for (const c of ['x', 'y', 'th', 'cab', 'brazo', 'pala']) d[c] = lerp(d[c], s[c], k);
    d.oI = lerp(d.oI, s.orugaI || 0, k); d.oD = lerp(d.oD, s.orugaD || 0, k);

    maquina.position.set(d.x, 0, d.y);
    maquina.rotation.y = -d.th * RAD;
    torre.rotation.y = -d.cab * RAD;

    // cabeceo: al acelerar levanta la nariz, al frenar la clava; trepida un poco al rodar
    const r = d.th * RAD;
    vel = dt > 0 ? ((d.x - px) * Math.sin(r) - (d.y - py) * Math.cos(r)) / dt : 0;
    const acel = dt > 0 ? (vel - velAnt) / dt : 0; velAnt = vel;
    const rodando = Math.abs(vel) > 0.02 || Math.abs((s.orugaI || 0) - d.oI) > 0.002;
    const meta = Math.max(-0.06, Math.min(0.06, acel * 0.025)) + (rodando ? Math.sin(ahora / 55) * 0.004 : 0);
    cabeceo = lerp(cabeceo, meta, 1 - Math.exp(-dt * 8));
    cuerpo.rotation.x = cabeceo;
    cuerpo.position.y = s.motor ? Math.sin(ahora * 0.11) * 0.0018 + (rodando ? Math.abs(Math.sin(ahora / 70)) * 0.004 : 0) : 0;

    // orugas: cada eslabón recorre su circuito; ruedas y rodillos giran con él
    for (const o of orugas) {
      const off = o.lado < 0 ? d.oI : d.oD;
      o.zapatas.forEach((z, i) => { const [pz, py2, ang] = puntoOruga(i * PER / o.zapatas.length + off); z.position.set(0, py2, pz); z.rotation.x = -ang; });
      o.giran.forEach(({ w, k: kr }) => { w.rotation.x = off * kr; });
    }

    // brazo: la pluma sube y el balancín se recoge; la pala abre/cierra
    let angPluma = lerp(-50, 46, d.brazo);
    const angBal = lerp(-72, -100, d.brazo);
    const angCuch = lerp(105, -15, d.pala);
    balancin.rotation.x = angBal * RAD;
    cucharon.rotation.x = angCuch * RAD;
    // no atravesar el suelo: si los dientes o la panza quedan bajo tierra, la pluma se queda apoyada
    for (let i = 0; i < 20; i++) {
      pluma.rotation.x = angPluma * RAD;
      maquina.updateMatrixWorld(true);
      const bajo = Math.min(dientes.getWorldPosition(tmp).y, panza.getWorldPosition(tmp).y, codo.getWorldPosition(tmp).y);
      if (bajo >= 0.012) break;
      angPluma += Math.max(0.4, (0.012 - bajo) * 90);
    }
    moverPistones();
    // biela: del balancín al ojo del cucharón
    anclaBiela.getWorldPosition(pa); ojo.getWorldPosition(pb); torre.worldToLocal(pa); torre.worldToLocal(pb);
    dir.subVectors(pb, pa);
    biela.position.copy(pa); biela.scale.set(1, 1, Math.max(0.01, dir.length()));
    biela.quaternion.setFromUnitVectors(FRENTE, dir.normalize());

    // tierra: cerrar la pala junto al suelo la llena; abrirla la suelta
    const altura = dientes.getWorldPosition(tmp).y;
    const cierra = d.pala < palaAnt - 0.0005, abre = d.pala > palaAnt + 0.0005;
    if (cierra && altura < 0.08) carga = Math.min(1, carga + dt * 1.6);
    if (abre && carga > 0) {
      carga = Math.max(0, carga - dt * 1.4);
      if (Math.random() < 0.6) {
        const t2 = terrones[terronI++ % terrones.length];
        dientes.getWorldPosition(t2.m.position); t2.m.position.y += 0.03;
        t2.v.set((Math.random() - 0.5) * 0.3, 0.1, (Math.random() - 0.5) * 0.3); t2.vida = 1.2; t2.m.visible = true;
      }
    }
    palaAnt = d.pala;
    tierra.visible = carga > 0.03; tierra.scale.set(1, Math.max(0.05, carga), 1);
    for (const t2 of terrones) {
      if (t2.vida <= 0) continue;
      t2.vida -= dt; t2.v.y -= 9.8 * dt * 0.35; t2.m.position.addScaledVector(t2.v, dt);
      if (t2.m.position.y < 0.015) { t2.m.position.y = 0.015; t2.v.set(0, 0, 0); }
      t2.m.rotation.x += dt * 4; t2.m.visible = t2.vida > 0;
    }

    // polvo detrás de las orugas al rodar
    if (rodando && ahora > polvoSig) {
      polvoSig = ahora + 70;
      for (const lado of [-1, 1]) {
        const p = polvo[polvoI++ % polvo.length];
        tmp.set(lado * 0.33, 0.03, vel >= 0 ? 0.5 : -0.5); maquina.localToWorld(tmp);
        p.p.position.copy(tmp); p.vida = 1; p.p.visible = true;
      }
    }
    for (const p of polvo) {
      if (p.vida <= 0) continue;
      p.vida -= dt * 1.3; p.p.position.y += dt * 0.08;
      p.p.scale.setScalar(0.6 + (1 - p.vida) * 1.8); p.p.material.opacity = Math.max(0, p.vida) * 0.35;
      if (p.vida <= 0) p.p.visible = false;
    }
  }

  // ---------- Cámara ----------
  let vista = 'persecucion';
  const objetivo = new T.Vector3(), deseada = new T.Vector3(), mira = new T.Vector3();
  let primera = true;
  function camaraPara(s) {
    const r = s.th * Math.PI / 180;                 // rumbo: el frente apunta a (sen r, −cos r) en el plano
    const c = camara.aspect > 2.2 ? 0.68 : 1;      // franja ancha y baja (teléfono): cámara más cerca
    if (vista === 'persecucion') {                  // detrás y arriba, gira con la máquina
      deseada.set(s.x - Math.sin(r) * 3.1 * c, 1.75 * c, s.y + Math.cos(r) * 3.1 * c);
    } else if (vista === 'aerea') {                 // fija en diagonal (la máquina gira frente a ti)
      deseada.set(s.x + 2.4 * c, 2.6 * c, s.y + 2.8 * c);
    } else {                                        // desde arriba, como el plano 2D
      deseada.set(s.x, 5.2 * c, s.y + 0.01);
    }
    mira.set(s.x, 0.3, s.y);
  }

  let ancho = 0, alto = 0, rastroN = -1;
  function dibujar(s, ahora) {
    const w = lienzo.clientWidth, h = lienzo.clientHeight;
    if (!w || !h) return;
    if (w !== ancho || h !== alto) { ancho = w; alto = h; renderer.setSize(w, h, false); camara.aspect = w / h; camara.updateProjectionMatrix(); }
    const dt = ultimo ? Math.min(0.1, (ahora - ultimo) / 1000) : 0.016; ultimo = ahora;

    posar(dt, ahora, s);

    // luces
    conos.forEach(({ luz, cono }) => { luz.intensity = s.luces ? 6 : 0; cono.material.opacity = s.luces ? 0.07 : 0; });
    faroMat.emissiveIntensity = s.luces ? 2.5 : 0;
    torretaMat.emissiveIntensity = s.motor ? (Math.sin(ahora / 160) > 0 ? 2.2 : 0.2) : 0;
    // claxon
    const t = s.sonidoHasta > ahora ? 1 - (s.sonidoHasta - ahora) / 1300 : -1;
    anillos.forEach((a, i) => {
      if (t < 0) { a.material.opacity = 0; return; }
      const f = (t + i / 3) % 1; a.scale.setScalar(0.6 + f * 1.1); a.material.opacity = 0.8 * (1 - f);
    });
    // humo del escape
    humo.forEach((hm, i) => {
      if (!s.motor) { hm.material.opacity = 0; return; }
      const f = ((ahora / 1400) + i / humo.length) % 1;
      hm.position.set(0.22 + f * 0.05, 0.42 + f * 0.5, 0.26 + f * 0.12); hm.scale.setScalar(0.6 + f * 1.6); hm.material.opacity = 0.45 * (1 - f);
    });

    // rastro
    if (s.rastro.length !== rastroN) {
      rastroN = s.rastro.length;
      const p = rastroGeo.attributes.position.array, pts = s.rastro.slice(-MAX_RASTRO);
      pts.forEach((q, i) => { p[i * 3] = q.x; p[i * 3 + 1] = 0.006; p[i * 3 + 2] = q.y; });
      rastroGeo.setDrawRange(0, pts.length); rastroGeo.attributes.position.needsUpdate = true;
    }

    // la rejilla y la sombra acompañan a la máquina
    rejilla.position.set(Math.round(d.x), 0.002, Math.round(d.y));
    suelo.position.set(d.x, 0, d.y);
    sol.position.set(d.x + 2.5, 5, d.y + 1.5); sol.target.position.set(d.x, 0, d.y);

    camaraPara(d);
    if (primera) { camara.position.copy(deseada); objetivo.copy(mira); primera = false; }
    camara.position.lerp(deseada, 0.08); objetivo.lerp(mira, 0.15);
    camara.lookAt(objetivo);
    renderer.render(escena, camara);
  }

  return {
    dibujar,
    cambiarVista() { vista = VISTAS[(VISTAS.indexOf(vista) + 1) % VISTAS.length]; return vista; },
    ponerVista(v) { if (VISTAS.includes(v)) vista = v; },
    vista: () => vista,
    destruir() { renderer.dispose(); },
  };
}
