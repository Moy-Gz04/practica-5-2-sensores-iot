import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { manoSintetica } from '../tests/sinteticos.js';
import { clasificarMano } from '../assets/js/cv/gesture-engine.js';
import { UMBRALES } from '../assets/js/cv/config-cv.js';

const conexiones = [
  [0, 1], [1, 2], [2, 3], [3, 4], [0, 5], [5, 6], [6, 7],
  [7, 8], [5, 9], [9, 10], [10, 11], [11, 12], [9, 13],
  [13, 14], [14, 15], [15, 16], [13, 17], [0, 17], [17, 18],
  [18, 19], [19, 20],
];

const fichas = [
  ['palma-arriba', { inclinacion: 0 }, 'Left', 'PALMA_ARRIBA', 'Mano izquierda con la palma hacia arriba'],
  ['palma-abajo', { inclinacion: 180 }, 'Left', 'PALMA_ABAJO', 'Mano izquierda con la palma hacia abajo'],
  ['inclinada-izquierda', { inclinacion: -55 }, 'Left', 'INCLINADA_IZQUIERDA', 'Mano izquierda inclinada hacia la izquierda'],
  ['inclinada-derecha', { inclinacion: 55 }, 'Left', 'INCLINADA_DERECHA', 'Mano izquierda inclinada hacia la derecha'],
  ['indice-izquierda', { extendidos: ['indice'], pulgar: 'dob', inclinacion: -90 }, 'Left', 'INDICE_IZQUIERDA', 'Mano izquierda con el índice hacia la izquierda'],
  ['indice-derecha', { extendidos: ['indice'], pulgar: 'dob', inclinacion: 90 }, 'Left', 'INDICE_DERECHA', 'Mano izquierda con el índice hacia la derecha'],
  ['indice-arriba', { extendidos: ['indice'], pulgar: 'dob' }, 'Right', 'INDICE_ARRIBA', 'Mano derecha con el índice hacia arriba'],
  ['indice-abajo', { extendidos: ['indice'], pulgar: 'dob', inclinacion: 180 }, 'Right', 'INDICE_ABAJO', 'Mano derecha con el índice hacia abajo'],
  ['victoria', { extendidos: ['indice', 'medio'], pulgar: 'dob' }, 'Right', 'VICTORIA', 'Mano derecha con índice y medio extendidos'],
  ['pinza-ok', { pulgar: 'pinza', extendidos: ['medio', 'anular', 'menique'] }, 'Right', 'PINZA_OK', 'Mano derecha formando una pinza con pulgar e índice'],
  ['pulgar-arriba', { extendidos: [], pulgar: 'ext', inclinacion: 60 }, 'Right', 'PULGAR_ARRIBA', 'Mano derecha con el pulgar hacia arriba'],
].map(([nombre, pose, mano, esperado, titulo]) => ({
  nombre, titulo, manos: [{ mano, esperado, pose,
    landmarks: manoSintetica({ centro: [0.5, 0.85], L: 0.4, ...pose }) }],
}));

fichas.push({
  nombre: 'ambos-punos', titulo: 'Ambas manos con los puños cerrados',
  manos: ['Left', 'Right'].map((mano, i) => ({
    mano, esperado: 'PUNO',
    landmarks: manoSintetica({ extendidos: [], pulgar: 'dob', centro: [i === 0 ? 0.3 : 0.7, 0.65], L: 0.22 }),
  })),
});

// Validar todas las poses originales antes de dibujar o escribir archivos.
for (const ficha of fichas) {
  for (const { landmarks, mano, esperado } of ficha.manos) {
    const { gesto } = clasificarMano(landmarks, mano, { umbrales: UMBRALES, aspecto: 1, espejo: false });
    if (gesto !== esperado) {
      console.error(`Falló ${ficha.nombre}.svg (${mano}): esperado ${esperado}, obtenido ${gesto}`);
      process.exit(1);
    }
  }
}

const numero = (valor) => Number(valor.toFixed(2));
const escapar = (texto) => texto.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);

function limites(puntos) {
  return {
    izquierda: Math.min(...puntos.map(p => p.x)), derecha: Math.max(...puntos.map(p => p.x)),
    arriba: Math.min(...puntos.map(p => p.y)), abajo: Math.max(...puntos.map(p => p.y)),
  };
}

function proyectar({ landmarks, mano, pose }, doble) {
  // Solo la ilustración usa la inclinación opuesta antes del espejo.
  let dibujo = mano === 'Left' && pose?.inclinacion
    ? manoSintetica({ centro: [0.5, 0.85], L: 0.4, ...pose, inclinacion: -pose.inclinacion })
    : landmarks;
  const centro = landmarks[0].x;
  dibujo = dibujo.map(({ x, y }) => ({
    x: 20 + 200 * (mano === 'Left' ? 2 * centro - x : x),
    y: 20 + 200 * y,
  }));
  const caja = limites(dibujo);
  const dx = (doble ? 20 + 200 * centro : 120) - (caja.izquierda + caja.derecha) / 2;
  const dy = (doble ? 134 : 126) - (caja.arriba + caja.abajo) / 2;
  return dibujo.map(({ x, y }) => ({ x: numero(x + dx), y: numero(y + dy) }));
}

function dibujarMano(puntos, mano) {
  const color = mano === 'Left' ? '#5B86FF' : '#EEF0F4';
  const lineas = conexiones.map(([a, b]) => `    <line x1="${puntos[a].x}" y1="${puntos[a].y}" x2="${puntos[b].x}" y2="${puntos[b].y}"/>`).join('\n');
  const nodos = puntos.map((p, i) => `    <circle cx="${p.x}" cy="${p.y}" r="${i === 0 ? 8 : 5.5}" fill="${i === 0 || i === 9 ? '#A9C1FF' : color}"/>`).join('\n');
  return `  <g stroke="${color}" stroke-width="5" stroke-linecap="round">\n${lineas}\n  </g>\n  <g>\n${nodos}\n  </g>`;
}

function indicacion(nombre, puntos) {
  const caja = limites(puntos);
  const x = numero(caja.derecha + 18);
  const y = numero(caja.abajo + 19);
  const medio = numero((caja.arriba + caja.abajo) / 2);
  const trazos = {
    'palma-arriba': `M ${x} ${medio + 32} V ${medio - 32} M ${x - 8} ${medio - 20} L ${x} ${medio - 32} L ${x + 8} ${medio - 20}`,
    'palma-abajo': `M ${x} ${medio - 32} V ${medio + 32} M ${x - 8} ${medio + 20} L ${x} ${medio + 32} L ${x + 8} ${medio + 20}`,
    'inclinada-izquierda': 'M 53 157 Q 21 139 37 105 M 26 111 L 37 105 L 41 118',
    'inclinada-derecha': 'M 187 157 Q 219 139 203 105 M 214 111 L 203 105 L 199 118',
    'indice-izquierda': `M 151 ${y} H 89 M 99 ${y - 7} L 89 ${y} L 99 ${y + 7}`,
    'indice-derecha': `M 89 ${y} H 151 M 141 ${y - 7} L 151 ${y} L 141 ${y + 7}`,
    'indice-arriba': `M ${x} ${medio + 32} V ${medio - 32} M ${x - 8} ${medio - 20} L ${x} ${medio - 32} L ${x + 8} ${medio - 20}`,
    'indice-abajo': `M ${x} ${medio - 32} V ${medio + 32} M ${x - 8} ${medio + 20} L ${x} ${medio + 32} L ${x + 8} ${medio + 20}`,
  };
  let dibujo = trazos[nombre] ? `    <path d="${trazos[nombre]}"/>` : '';
  if (nombre === 'pinza-ok') {
    dibujo = `    <circle cx="${numero((puntos[4].x + puntos[8].x) / 2)}" cy="${numero((puntos[4].y + puntos[8].y) / 2)}" r="12"/>`;
  }
  const texto = nombre === 'palma-arriba' ? 'AVANZAR' : nombre === 'palma-abajo' ? 'RETROCEDER' : '';
  return `  <g stroke="#5B86FF" stroke-width="3" stroke-linecap="round" stroke-linejoin="round" fill="none" opacity="0.9">\n${dibujo}\n  </g>${texto ? `\n  <text x="120" y="224" text-anchor="middle" font-family="Orbitron, Segoe UI, sans-serif" font-size="11" letter-spacing="1" fill="#5B86FF" opacity="0.9">${texto}</text>` : ''}`;
}

function dibujar(ficha) {
  const manos = ficha.manos.map(mano => ({ puntos: proyectar(mano, ficha.manos.length === 2), mano: mano.mano }));
  const rotulo = manos.length === 2 ? 'AMBAS' : manos[0].mano === 'Left' ? 'MANO IZQ' : 'MANO DER';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240" role="img" aria-labelledby="titulo">
  <title id="titulo">${escapar(ficha.titulo)}</title>
  <rect x="0.75" y="0.75" width="238.5" height="238.5" rx="22" fill="#0D1119" stroke="rgba(201,206,215,.18)" stroke-width="1.5"/>
  <text x="20" y="32" font-family="Orbitron, Segoe UI, sans-serif" font-size="11" letter-spacing="2" fill="#9AA1AD">${rotulo}</text>
${manos.map(({ puntos, mano }) => dibujarMano(puntos, mano)).join('\n')}
${indicacion(ficha.nombre, manos[0].puntos)}
</svg>
`;
}

const destino = new URL('../assets/img/gestos/', import.meta.url);
await mkdir(destino, { recursive: true });
for (const ficha of fichas) {
  await writeFile(new URL(`${ficha.nombre}.svg`, destino), dibujar(ficha), 'utf8');
}
const vigentes = new Set(fichas.map(ficha => `${ficha.nombre}.svg`));
for (const archivo of await readdir(destino, { withFileTypes: true })) {
  if (archivo.isFile() && archivo.name.toLowerCase().endsWith('.svg') && !vigentes.has(archivo.name)) {
    await unlink(new URL(archivo.name, destino));
  }
}
console.log(`Guía generada: ${fichas.length} SVG en assets/img/gestos/; todas las manos validadas con el motor real.`);
