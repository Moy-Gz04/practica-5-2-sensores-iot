# Integración con CONTROL

## Práctica 5.2 · Sensores del teléfono
1. `assets/js/sensores/`: módulos de la 5.2. Los motores son puros (sin DOM ni red); `api-client.js` y `ws-client.js` son adaptadores sobre `servicios/api.js` y `servicios/socket.js`.
2. `assets/js/vistas/sensores.js`: la vista, con el mismo patrón que `gestos.js`.
3. `vistas/control.js`: 4 líneas nuevas (crear la vista, apagarla o activarla en el selector, textos del LCD).
4. `index.html`: tarjeta «Sensores · Teléfono», escena `#sensores-escena` y ventana `#sx-guia`. `assets/css/sensores.css`: estilos, selector 2×3 en teléfono, barra unificada y arreglo de Demon.

## Práctica 5.1 · Gestos

Esta app ya integra la visión por computadora en la plataforma CONTROL. El repositorio original `vehiculo-iot-control` no se modificó: se copió aquí y se le agregó la fuente de control «Gestos · Cámara».

## Qué se agregó
1. `assets/js/cv/`: módulos de visión por computadora. Son independientes del DOM y de la red, salvo la cámara y el detector.
2. `assets/js/vistas/gestos.js`: la vista. Usa los servicios existentes de CONTROL (`api.js`, `socket.js`, `sesion.js`, `estado/vehiculo.js`), así que no duplica contratos.
3. `vistas/control.js`: 3 líneas nuevas para crear la vista, registrar la opción «gestos» en el selector y apagarla al cambiar de control.
4. `index.html`: la tarjeta en «Elige tu control» y la escena de la cámara. `assets/css/gestos.css`: sus estilos.

## Reglas de seguridad
- Una sola fuente de control activa. Al cambiar de fuente: DETENER y cámara apagada.
- El envío arranca deshabilitado. Solo se habilita con sesión iniciada, API disponible, WSS en línea y DETENER presente en el catálogo.
- Si se pierde el WSS o falla una petición HTTP: estado ERROR, intento de DETENER y rearme manual.
- Para conectar hardware real hace falta un watchdog en el ESP32 (por ejemplo, el modo `mantener`).
