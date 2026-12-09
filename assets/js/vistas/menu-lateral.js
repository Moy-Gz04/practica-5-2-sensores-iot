// =====================================================================
//  Menú lateral del control (solo computadora, ver app.css «Menú lateral»).
//  La barra de botones (Regresar al menú, unidad, Vertical, Simulación,
//  Monitoreo, Menú) se vuelve un panel fijo a la izquierda, siempre
//  desplegado; los créditos van al pie del panel.
// =====================================================================
export function iniciarMenuLateral() {
  const B = document.body;
  const barra = document.querySelector('#escena .barra');
  if (!barra) return;

  const pie = document.createElement('div');
  pie.className = 'barra-pie';
  pie.innerHTML = '<p class="barra-creditos"></p>';
  barra.append(pie);
  pie.firstChild.textContent = document.querySelector('.creditos')?.textContent.trim() || '';

  // el panel empieza debajo de la cabecera de la página
  const medir = () => B.style.setProperty('--alto-cabecera', (document.querySelector('.cabecera')?.offsetHeight || 64) + 'px');
  medir();
  addEventListener('resize', medir);
  const cab = document.querySelector('.cabecera');
  if (cab) new ResizeObserver(medir).observe(cab);
}
