// =====================================================================
//  Menú lateral del control (solo computadora, ver app.css «Menú lateral»).
//  La barra de botones (Controles, unidad, Vertical, Simulación, Monitoreo,
//  Menú) pasa a un riel a la izquierda que se abre con ☰; dentro también van
//  la ayuda del control y los créditos, para dejarle todo el alto al control.
// =====================================================================
import { $ } from '../utilidades/dom.js';

export function iniciarMenuLateral() {
  const B = document.body;
  const barra = $('#escena .barra');
  if (!barra) return;

  const boton = document.createElement('button');
  boton.type = 'button';
  boton.className = 'chip chip-menu-lateral';
  boton.setAttribute('aria-expanded', 'false');
  boton.setAttribute('aria-label', 'Abrir el menú');
  boton.title = 'Menú';
  boton.innerHTML = '<svg viewBox="0 0 24 24"><path d="M4 6h16M4 12h16M4 18h16"/></svg><span>Cerrar menú</span>';
  barra.prepend(boton);

  const pie = document.createElement('div');
  pie.className = 'barra-pie';
  pie.innerHTML = '<p class="barra-ayuda"></p><p class="barra-creditos"></p>';
  barra.append(pie);

  // la ayuda cambia con cada control: se copia cada vez que cambia
  const ayuda = $('#ayuda'), creditos = document.querySelector('.creditos');
  const copiar = () => {
    pie.querySelector('.barra-ayuda').textContent = ayuda?.textContent.trim() || '';
    pie.querySelector('.barra-creditos').textContent = creditos?.textContent.trim() || '';
  };
  copiar();
  if (ayuda) new MutationObserver(copiar).observe(ayuda, { childList: true, characterData: true, subtree: true });

  const abrir = (si) => {
    B.classList.toggle('menu-abierto', si);
    boton.setAttribute('aria-expanded', String(si));
    boton.setAttribute('aria-label', si ? 'Cerrar el menú' : 'Abrir el menú');
  };
  boton.addEventListener('click', () => abrir(!B.classList.contains('menu-abierto')));
  document.addEventListener('pointerdown', (ev) => { if (B.classList.contains('menu-abierto') && !barra.contains(ev.target)) abrir(false); });
  document.addEventListener('keydown', (ev) => { if (ev.key === 'Escape') abrir(false); });
  // al elegir algo del menú (salvo el selector de unidad) se cierra solo
  barra.addEventListener('click', (ev) => { const b = ev.target.closest('button, a'); if (b && b !== boton && !b.closest('.chip-select')) abrir(false); });

  // el riel empieza debajo de la cabecera de la página
  const medir = () => B.style.setProperty('--alto-cabecera', (document.querySelector('.cabecera')?.offsetHeight || 64) + 'px');
  medir();
  addEventListener('resize', medir);
  const cab = document.querySelector('.cabecera');
  if (cab) new ResizeObserver(medir).observe(cab);
}
