// =====================================================================
//  Vista 3D de la simulación (Three.js). La carga simulador.js solo cuando
//  se activa «Mostrar excavadora moverse»; si el aparato no tiene WebGL,
//  se queda la vista 2D.
//  Lee el mismo estado que la física 2D: x, y (plano), th (rumbo), cab
//  (cabina), brazo 0..1, pala 0..1, luces, motor, sonidoHasta, oruga, rastro.
// =====================================================================
const THREE_URL = 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.min.js';

export const VISTAS = ['persecucion', 'aerea', 'arriba'];
const NOMBRE_VISTA = { persecucion: 'Atrás', aerea: 'Aérea', arriba: 'Arriba' };
export const nombreVista = (v) => NOMBRE_VISTA[v] || v;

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

  // ---------- Excavadora ----------
  const mat = (color, extra = {}) => new T.MeshStandardMaterial({ color, roughness: 0.55, metalness: 0.25, ...extra });
  const AMARILLO = mat('#F2B84B'), AMARILLO_OSC = mat('#C98F1E'), NEGRO = mat('#1b1f27', { roughness: 0.8 }),
    ACERO = mat('#8b93a3', { metalness: 0.7, roughness: 0.35 }), VIDRIO = mat('#16305c', { metalness: 0.1, roughness: 0.15, emissive: '#0b2a55', emissiveIntensity: 0.6 });
  const caja = (w, h, d, m) => { const o = new T.Mesh(new T.BoxGeometry(w, h, d), m); o.castShadow = true; o.receiveShadow = true; return o; };

  const maquina = new T.Group(); escena.add(maquina);

  // orugas con tacos que se deslizan
  const tacos = [];
  for (const lado of [-1, 1]) {
    const oruga = caja(0.22, 0.17, 1.12, NEGRO); oruga.position.set(lado * 0.34, 0.1, 0); maquina.add(oruga);
    for (const z of [-0.5, 0.5]) {
      const rueda = new T.Mesh(new T.CylinderGeometry(0.085, 0.085, 0.235, 16), ACERO);
      rueda.rotation.z = Math.PI / 2; rueda.position.set(lado * 0.34, 0.1, z); maquina.add(rueda);
    }
    for (let i = 0; i < 9; i++) {
      const t = caja(0.24, 0.02, 0.05, ACERO); t.position.set(lado * 0.34, 0.19, 0); maquina.add(t); tacos.push({ t, i });
    }
  }
  const chasis = caja(0.48, 0.1, 0.78, NEGRO); chasis.position.y = 0.22; maquina.add(chasis);

  // tornamesa (cabina) que gira sobre el chasis
  const torre = new T.Group(); torre.position.y = 0.27; maquina.add(torre);
  const cuerpo = caja(0.58, 0.26, 0.62, AMARILLO); cuerpo.position.set(0, 0.14, 0.04); torre.add(cuerpo);
  const contrapeso = caja(0.56, 0.2, 0.14, AMARILLO_OSC); contrapeso.position.set(0, 0.12, 0.38); torre.add(contrapeso);
  const cabina = caja(0.24, 0.3, 0.26, AMARILLO); cabina.position.set(-0.15, 0.42, -0.1); torre.add(cabina);
  const vidrio = caja(0.2, 0.2, 0.02, VIDRIO); vidrio.position.set(-0.15, 0.46, -0.235); torre.add(vidrio);
  const vidrioLado = caja(0.02, 0.18, 0.2, VIDRIO); vidrioLado.position.set(-0.275, 0.46, -0.1); torre.add(vidrioLado);
  const escape = new T.Mesh(new T.CylinderGeometry(0.025, 0.025, 0.18, 10), NEGRO); escape.position.set(0.2, 0.36, 0.24); torre.add(escape);
  // faros
  const faroMat = new T.MeshStandardMaterial({ color: '#fff7d6', emissive: '#facc15', emissiveIntensity: 0 });
  for (const x of [-0.05, 0.22]) { const f = caja(0.06, 0.04, 0.02, faroMat); f.position.set(x, 0.3, -0.27); torre.add(f); }
  const conos = [];
  for (const x of [-0.05, 0.22]) {
    const luz = new T.SpotLight('#ffe9a3', 0, 6, 0.45, 0.5, 1.2);
    luz.position.set(x, 0.3, -0.28); luz.target.position.set(x, 0, -2.4); torre.add(luz, luz.target);
    const cono = new T.Mesh(new T.ConeGeometry(0.38, 1.7, 24, 1, true), new T.MeshBasicMaterial({ color: '#facc15', transparent: true, opacity: 0, depthWrite: false, side: T.DoubleSide }));
    cono.rotation.x = -Math.PI / 2 - 0.16; cono.position.set(x, 0.2, -1.12); torre.add(cono);
    conos.push({ luz, cono });
  }

  // pluma → balancín → cucharón (cada uno gira en su perno)
  const pluma = new T.Group(); pluma.position.set(0.1, 0.24, -0.26); torre.add(pluma);
  const plumaViga = caja(0.1, 0.1, 0.72, AMARILLO); plumaViga.position.z = -0.36; pluma.add(plumaViga);
  const piston1 = new T.Mesh(new T.CylinderGeometry(0.02, 0.02, 0.4, 8), ACERO); piston1.rotation.x = Math.PI / 2 - 0.3; piston1.position.set(0, -0.06, -0.2); pluma.add(piston1);
  const balancin = new T.Group(); balancin.position.z = -0.72; pluma.add(balancin);
  const balancinViga = caja(0.08, 0.08, 0.5, AMARILLO_OSC); balancinViga.position.z = -0.25; balancin.add(balancinViga);
  const cucharon = new T.Group(); cucharon.position.z = -0.5; balancin.add(cucharon);
  const fondo = caja(0.24, 0.03, 0.18, ACERO); fondo.position.set(0, -0.08, -0.07); cucharon.add(fondo);
  const espalda = caja(0.24, 0.16, 0.03, ACERO); espalda.position.set(0, -0.0, 0.0); cucharon.add(espalda);
  for (const x of [-0.12, 0.12]) { const l = caja(0.02, 0.12, 0.18, ACERO); l.position.set(x, -0.04, -0.07); cucharon.add(l); }
  for (const x of [-0.08, 0, 0.08]) { const d = caja(0.03, 0.02, 0.05, NEGRO); d.position.set(x, -0.08, -0.18); cucharon.add(d); }

  // claxon: anillos en el suelo · motor: humo
  const anillos = [0, 1, 2].map(() => {
    const a = new T.Mesh(new T.RingGeometry(0.96, 1, 48), new T.MeshBasicMaterial({ color: '#F472B6', transparent: true, opacity: 0, depthWrite: false }));
    a.rotation.x = -Math.PI / 2; a.position.y = 0.01; maquina.add(a); return a;
  });
  const humo = [0, 1, 2, 3].map(() => {
    const h = new T.Mesh(new T.SphereGeometry(0.05, 10, 8), new T.MeshBasicMaterial({ color: '#c9ced7', transparent: true, opacity: 0, depthWrite: false }));
    torre.add(h); return h;
  });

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

    // pose de la máquina (plano 2D: x → X, y → Z)
    maquina.position.set(s.x, 0, s.y);
    maquina.rotation.y = -s.th * Math.PI / 180;
    torre.rotation.y = -s.cab * Math.PI / 180;
    pluma.rotation.x = (-22 + 64 * s.brazo) * Math.PI / 180;
    balancin.rotation.x = (-78 + 28 * s.brazo) * Math.PI / 180;
    cucharon.rotation.x = (-95 + 115 * s.pala) * Math.PI / 180;
    tacos.forEach(({ t, i }) => { t.position.z = -0.54 + ((i * 0.125 + s.oruga * 0.78) % 1.08); });

    // luces
    conos.forEach(({ luz, cono }) => { luz.intensity = s.luces ? 6 : 0; cono.material.opacity = s.luces ? 0.07 : 0; });
    faroMat.emissiveIntensity = s.luces ? 2.5 : 0;
    // claxon
    const t = s.sonidoHasta > ahora ? 1 - (s.sonidoHasta - ahora) / 1300 : -1;
    anillos.forEach((a, i) => {
      if (t < 0) { a.material.opacity = 0; return; }
      const f = (t + i / 3) % 1; a.scale.setScalar(0.6 + f * 1.1); a.material.opacity = 0.8 * (1 - f);
    });
    // humo del escape
    humo.forEach((h, i) => {
      if (!s.motor) { h.material.opacity = 0; return; }
      const f = ((ahora / 1400) + i / humo.length) % 1;
      h.position.set(0.2 + f * 0.05, 0.46 + f * 0.5, 0.24 + f * 0.12); h.scale.setScalar(0.6 + f * 1.6); h.material.opacity = 0.45 * (1 - f);
    });

    // rastro
    if (s.rastro.length !== rastroN) {
      rastroN = s.rastro.length;
      const p = rastroGeo.attributes.position.array, pts = s.rastro.slice(-MAX_RASTRO);
      pts.forEach((q, i) => { p[i * 3] = q.x; p[i * 3 + 1] = 0.006; p[i * 3 + 2] = q.y; });
      rastroGeo.setDrawRange(0, pts.length); rastroGeo.attributes.position.needsUpdate = true;
    }

    // la rejilla y la sombra acompañan a la máquina
    rejilla.position.set(Math.round(s.x), 0.002, Math.round(s.y));
    suelo.position.set(s.x, 0, s.y);
    sol.position.set(s.x + 2.5, 5, s.y + 1.5); sol.target.position.set(s.x, 0, s.y);

    camaraPara(s);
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
