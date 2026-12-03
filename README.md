# Práctica 5.2 · Electrónica sensorial para IoT

Aplicación web **independiente** que interpreta inclinaciones, rotaciones y sacudidas del teléfono (giroscopio + acelerómetro) y las convierte en comandos para la **excavadora IoT**, usando las APIs FastAPI ya desplegadas en AWS EC2, su canal WSS y Amazon RDS MySQL.

- **Aplicación publicada (Vercel):** https://sensores-iot-gomez-aispuro.vercel.app
- **Repositorio:** https://github.com/Moy-Gz04/practica-5-2-sensores-iot (cada push a `main` redepliega en Vercel)
- Copia de respaldo en GitHub Pages: https://moy-gz04.github.io/practica-5-2-sensores-iot/
- **API (HTTPS):** https://13-218-5-111.sslip.io · Swagger: https://13-218-5-111.sslip.io/docs
- **WSS:** `wss://13-218-5-111.sslip.io/ws/vehiculos/{id}?token=<Bearer>`
- **No modifica** CONTROL (4.1/4.2/4.3), visión por computadora (5.1), el backend ni RDS. **No conecta hardware:** la validación termina en el evento WSS.

## Arquitectura y flujo

```
Teléfono (DeviceOrientationEvent α β γ · DeviceMotionEvent a, aG)
   │  muestras con tiempo monotónico (performance.now)
   ▼
sensor-manager.js ──► orientation-engine.js (puro) ──┐
                  └─► shake-engine.js (puro) ────────┤ gesto candidato
                                                      ▼
                                   command-controller.js (puro: estabilidad, arbitraje, seguridad)
                                                      │ adaptador (DIP)
                         ┌────────────────────────────┴──────────────┐
                 adaptador LOCAL (no sale a la red)       adaptador REST (api-client.js)
                                                                     │ POST /vehiculos/{id}/movimientos (HTTPS)
                                                                     ▼
                                                   FastAPI en EC2 ──► RDS MySQL (estado + historial)
                                                                     │ evento «movimiento»
                                                                     ▼
                                        ws-client.js (WSS) en la app  +  cliente externo (Postman)
```

La app **procesa las lecturas localmente** y solo envía comandos: nunca transmite lecturas crudas.

## Estructura

```
practica-5-2-sensores-iot/
├── index.html                 Interfaz (pestañas Control · Sensores · Consola · Cuenta), créditos y favicon
├── css/styles.css             Estilos móviles; en escritorio CONTROL fijo + pestañas
├── js/
│   ├── config.js              URL, tiempos, zonas muertas, umbrales, mapa gesto → comando (sin secretos)
│   ├── sensor-manager.js      Permisos, listeners, muestras, simulación de escritorio
│   ├── orientation-engine.js  PURO: normalización circular, calibración, filtro, zona muerta, histéresis
│   ├── shake-engine.js        PURO: proyección vertical, validación de gravedad, máquina de sacudida
│   ├── command-controller.js  PURO: estabilidad 250 ms, envío por transición, DETENER prioritario, errores
│   ├── api-client.js          Fetch + async/await, timeout, errores, catálogo y adaptador REST
│   ├── ws-client.js           WSS: estados, ping, reconexión con espera creciente y límite
│   ├── ui.js                  Solo DOM (textContent para todo dato remoto)
│   └── app.js                 Orquestación, estados, sesión, indicadores
├── tests/                     Pruebas unitarias con muestras sintéticas (node --test)
└── package.json               Solo para `npm test` (la app no tiene dependencias)
```

## Contratos reales usados (verificados contra la API el 2026-12-03)

| Uso | Método y ruta | Cuerpo / respuesta |
|---|---|---|
| Iniciar sesión | `POST /auth/login` | `{correo, password}` → `{token, expira_en_s, usuario}` |
| Prueba de invitado (5 min) | `POST /publico/prueba` | `{id_modelo: 1}` → `201 {token, id_vehiculo, comandos, …}` |
| Terminar sesión | `POST /auth/logout` · `DELETE /publico/prueba` | `{mensaje}` |
| Vehículos | `GET /vehiculos` | lista con `id_vehiculo`, `nombre` |
| Catálogo | `GET /vehiculos/{id}/comandos` | `[{id_comando, nombre, codigo, activo}]` |
| **Enviar comando** | `POST /vehiculos/{id}/movimientos` | `{id_comando, origen, modo}` → `200 {mensaje, comando, codigo, estado, clientes_notificados}` · 401 · 403 · 404 · 409 · 422 |
| Salud | `GET /salud` · `GET /salud/rds` | `{api}` · `{rds, latencia_ms}` (503 si RDS no responde) |
| Eventos | `wss://…/ws/vehiculos/{id}?token=` | `estado_actual`, `movimiento`, `soltar`, `error`, `pong`, `acceso_revocado`… |

- Autenticación: `Authorization: Bearer <token>` (REST) y `?token=` (WSS). El navegador no usa `X-API-Key`.
- `GET` sobre `/movimientos` responde **405**: las órdenes solo se envían por `POST`.
- El **200 es el acuse del backend**, no la confirmación física. La app muestra por separado: gesto → solicitud → HTTP → evento WSS.
- Con sesión de invitado el backend registra `origen = INVITADO` y convierte `continuo` en `toque` (pulsos cortos); por eso la correlación con el evento WSS se hace por `id_comando` y hora, no por origen.

## Gestos, comandos y umbrales

Catálogo real de la unidad de exhibición (#21); los ids se leen siempre de `GET /comandos`, nunca se escriben a mano.

| Movimiento del teléfono | Variable | Gesto | Comando | Código | Modo |
|---|---|---|---|---|---|
| Inclinar hacia adelante | β relativo < −10° | ADELANTE | AVANZAR | 1 | continuo |
| Inclinar hacia atrás | β relativo > +10° | ATRAS | RETROCEDER | 2 | continuo |
| Inclinar a la izquierda | γ relativo < −10° | IZQUIERDA | GIRAR_IZQUIERDA (orugas) | 3 | continuo |
| Inclinar a la derecha | γ relativo > +10° | DERECHA | GIRAR_DERECHA (orugas) | 4 | continuo |
| Rotar a la izquierda (eje vertical) | α relativo > +15° | CABINA_IZQ | ROTAR_IZQUIERDA (cabina) | 10 | continuo |
| Rotar a la derecha | α relativo < −15° | CABINA_DER | ROTAR_DERECHA (cabina) | 11 | continuo |
| Sacudir hacia arriba | aceleración vertical + y frenado − | SACUDIDA_ARRIBA | SUBIR_BRAZO (sube la pala) | 5 | toque + DETENER a 500 ms |
| Sacudir hacia abajo | aceleración vertical − y frenado + | SACUDIDA_ABAJO | BAJAR_BRAZO (baja la pala) | 6 | toque + DETENER a 500 ms |
| Regresar a neutral / conflicto / datos inválidos | — | NEUTRAL · CONFLICTO · INVALIDO | DETENER | 9 | toque |
| Botones táctiles | — | — | ABRIR_PALA 7 · CERRAR_PALA 8 (mantener) · LUCES 13 · SONIDO 14 (toque) | | |

«Subir/bajar pala» se asigna a `SUBIR_BRAZO`/`BAJAR_BRAZO`, que en este catálogo elevan y bajan el conjunto brazo-pala (igual que la voz de CONTROL). `ABRIR_PALA`/`CERRAR_PALA` mueven solo el cucharón y quedan en botones.

| Parámetro | Valor inicial (ajustable en `config.js`) |
|---|---|
| Zona muerta avance / orugas / cabina | 10° / 10° / 15° |
| Histéresis | 3° (el eje activo se suelta 3° antes) |
| Estabilidad para mandar un movimiento | 250 ms (DETENER es inmediato) |
| Filtro paso bajo | k = 0.35 (circular en α) |
| Sacudida: umbral / frenado | 5 m/s² / 60 % del umbral en sentido contrario |
| Ventana entre fase y frenado | 100–300 ms |
| Bloqueo tras sacudida | 800 ms |
| Pulso simulado | 500 ms |
| Muestra obsoleta | > 500 ms → desarme |

### Cómo se interpreta

- **Calibración neutral:** promedio de 12 muestras con el teléfono quieto (se rechaza si se mueve más de 3°). α y β usan **media circular**.
- **Ángulos relativos:** `Δβ = norm(β − β₀)`, `Δγ = γ − γ₀`, `Δα = norm(α − α₀)` con `norm` a (−180°, 180°]: cruzar 359°/0° da +2°, no −358°.
- **Signos (convenio W3C):** β crece al acercar el borde superior hacia ti; γ crece al bajar el borde derecho; α crece al girar en sentido antihorario. Si en tu teléfono un eje sale invertido, cambia `SIGNO_*` en `config.js`.
- **Conflicto:** si dos ejes salen de su zona muerta a la vez → DETENER. Solo un movimiento activo.
- **Sacudida:** el vector «arriba» del mundo en ejes del teléfono es `(−cos β·sin γ, sin β, cos β·cos γ)`. Se proyecta `acceleration` (sin gravedad). Si el navegador da `acceleration = null`, se usa `accelerationIncludingGravity·arriba − g`, pero **solo** si en la calibración se validó que `|aG| ≈ g` y `aG·arriba ≈ ±g`; si no, las sacudidas se deshabilitan. Si la proyección sale ≈ −g, el navegador invierte ejes (algunos iOS) y se corrige el signo.
- **Reconocimiento:** primera fase ≥ 5 m/s², frenado contrario entre 100 y 300 ms después. El gesto es el **sentido de la primera fase**; el frenado no cuenta como otra orden y hay 800 ms de bloqueo. Más rápido que 100 ms se descarta como vibración o golpe.
- **Durante la sacudida** se suspende la orientación; después se exige volver a neutral (250 ms estable) antes de que la inclinación vuelva a mandar.

## Estados y seguridad del control

| Estado | Significado |
|---|---|
| DESARMADO | Inicio. Sensores apagados o modo AWS sin habilitación. Nada se envía. |
| LOCAL | Modo predeterminado: interpreta y muestra el comando; **nunca** sale a la red. |
| ARMADO | Modo AWS con la habilitación **mantenida** presionada, partiendo de neutral. |
| ENVIANDO | Hay una solicitud REST en curso. |
| ERROR | Falló un envío, el WSS o la sesión: se desarma, se intenta DETENER una vez y se exige rearme manual. |

- **Envío por transición:** nunca por muestra de sensor (60 Hz) → sin ráfagas.
- **DETENER prioritario:** sale aunque haya otra solicitud en vuelo, descarta la cola e invalida respuestas tardías. Si una orden se acusa **después** de un DETENER, se repite DETENER una vez, porque el servidor pudo procesarlas en desorden.
- **Desarme y DETENER** al soltar la habilitación, ocultar la pantalla, girarla, perder sensores (> 500 ms), cambiar de modo, caer el WSS o vencer la sesión. Al reconectar **no** se rearma ni se reenvía nada.
- La app **no afirma detención física**. Cerrar la página no garantiza que el hardware se detenga: el futuro watchdog y la temporización de motores deben ejecutarse en el ESP32. El modo `mantener` del backend, con avisos `/mantener` cada 0.4 s, es el candidato para ese watchdog.

## Configuración e instalación

No hay dependencias ni compilación. La app es HTML + CSS + JavaScript ES6 (módulos) + Bootstrap 5 por CDN.

1. **Pruebas de interfaz:** abre la carpeta en VS Code → *Open with Live Server*. `localhost` es contexto seguro, pero el backend solo autoriza CORS para los orígenes publicados, así que en local los indicadores API/RDS saldrán en error. Para eso existe la **simulación local**.
2. **Sensores reales:** abre la URL de Vercel en el teléfono (HTTPS) → *Activar sensores* (iOS pide permiso) → *Calibrar neutral*.

### Publicación en Vercel

Proyecto estático (sin build): *Add New → Project → Import* `Moy-Gz04/practica-5-2-sensores-iot`, *Framework Preset: Other*, sin comando de build y carpeta de salida `./`. `vercel.json` agrega `Permissions-Policy` para acelerómetro y giroscopio y encabezados de seguridad. Cada push a `main` redepliega.

**CORS:** el backend solo acepta orígenes exactos. Hay que agregar `https://sensores-iot-gomez-aispuro.vercel.app` a `CORS_ORIGENES` en el `.env` del EC2 (separado por comas, sin borrar los existentes) y reiniciar la API. Sin eso el navegador bloquea las peticiones (CORS no es autenticación: el token sigue siendo obligatorio).
3. **Pruebas unitarias:** `npm test` (Node 18+). Sin red ni navegador.

### Uso

1. **Cuenta:** inicia sesión con tu cuenta de la plataforma, o pide una *Prueba de invitado* (reserva la unidad de exhibición 5 min). Se cargan los vehículos, el catálogo y se abre el WSS.
2. **Control:** *Activar sensores* → *Calibrar neutral* en una postura cómoda (teléfono vertical, unos 30–45° hacia ti).
3. En **Local** practica los gestos: la cadena muestra gesto y solicitud, pero «local / sin red».
4. Cambia a **AWS** y **mantén presionado** «Mantén para mover». Inclina, rota o sacude; suelta para detener. **DETENER** (o la tecla Esc) siempre detiene.

## Verificación con un cliente WSS independiente (Postman)

1. Inicia sesión en Swagger (`POST /auth/login`, o `POST /publico/prueba` con `{"id_modelo": 1}`) y copia el `token`.
2. Postman → *New → WebSocket* → `wss://13-218-5-111.sslip.io/ws/vehiculos/<id>?token=<token>` → *Connect*. Llega `estado_actual` (con `conectado: false` si el vehículo físico está desconectado).
3. En la app (modo AWS, armado) haz cada gesto. En Postman debe aparecer un evento `movimiento` por transición, con `id_comando`, `comando`, `codigo`, `origen`, `modo` y `timestamp`. En las sacudidas debe llegar también el `DETENER` 500 ms después.
4. Compara vehículo, código, id y hora con la tarjeta *Última respuesta HTTP* y la consola de la app (que muestra la correlación solicitud ↔ evento en ms).
5. Un evento `movimiento` es la **notificación del backend**, no una confirmación del dispositivo. Ningún campo de la app afirma movimiento físico.

## Pruebas

### Unitarias (`npm test`): 23 casos, todos correctos

Neutral, ruido dentro de la zona muerta, límites exactos (10° no dispara, 10.1° sí), cruce 359°/0°, histéresis, conflicto, valores null, calibración con movimiento rechazada, filtro circular, vector arriba, sacudida arriba/abajo una sola vez (el frenado no cuenta), vibración < 100 ms, aceleración lenta sin frenado, bloqueo de 800 ms, gravedad estimada e invertida, estabilidad de 250 ms sin ráfagas, conflicto/inválido → DETENER, pulso + DETENER, exigencia de neutral tras sacudida, prioridad de DETENER con respuesta tardía, error HTTP → ERROR + un DETENER + rearme manual, sin bucle si DETENER también falla y botones táctiles.

### Funcionales (guía para el teléfono real)

| Prueba | Qué comprobar |
|---|---|
| A | Modo local: las seis lecturas (α, β, γ, aX, aY, aZ) cambian; la calibración neutral deja Δ ≈ 0. Anota modelo, navegador y permiso (pestaña Sensores › Navegador). |
| B | Modo AWS: avance, retroceso, orugas izq/der, cabina izq/der, subir/bajar pala, abrir/cerrar pala, luces, sonido. Para cada uno anota gesto, comando, HTTP y el evento en Postman. |
| C | Cruza 359°/0° girando; cambia de dirección; sacude arriba/abajo; suelta la habilitación; vuelve a neutral. Debe haber DETENER, ninguna ráfaga y ninguna orden falsa al caminar o cambiar de mano. |
| D | *Consola › Simular caída WSS*: el control pasa a ERROR, se desarma y pide DETENER. Prueba también el modo avión (sin red: el DETENER remoto **no** se puede afirmar) y reconoce el error para rearmar. |
| E | Interfaz móvil, permiso denegado (iOS: «No permitir»), dispositivo sin sensores (escritorio) y publicación HTTPS. |

## Seguridad

- [x] Página HTTPS (Vercel), API HTTPS y eventos WSS; sin mixed content.
- [x] CORS: el backend autoriza el origen exacto de Vercel (`CORS_ORIGENES`). CORS no se usa como autenticación: toda operación exige token.
- [x] Sin claves de AWS, RDS, `X-API-Key` ni contraseñas en el repositorio. El token de sesión vive en `sessionStorage` y se borra al cerrar la pestaña.
- [x] Las lecturas de sensores se procesan en el teléfono; solo se envían comandos.
- [x] Todo texto remoto se pinta con `textContent`; se valida el esquema del catálogo y de los eventos, y se filtran eventos de otras unidades.
- [x] Nunca se envía por `GET`; los errores se muestran tal cual, sin simular éxito.
- [x] No hay acceso a MySQL desde el navegador.

## Compatibilidad y limitaciones

- **iOS (Safari 13+):** exige `requestPermission` desde un toque; la app pide orientación y movimiento en el mismo gesto. Si se niega, hay que reactivarlo en Ajustes › Safari.
- **Android (Chrome):** no pide permiso; requiere HTTPS.
- **Escritorio:** normalmente no hay sensores; la app lo detecta (sin datos válidos en 1.5 s) y ofrece la **simulación local**, que nunca envía a AWS.
- El modo de uso es **vertical**: si la pantalla se gira, se desarma y se pide volver a vertical.
- Sin brújula (α = null), el giro de cabina queda deshabilitado; el resto funciona.
- α es relativo a la calibración, no un rumbo absoluto. El ángulo de la cabina **no** coincide con el del teléfono: el giro es direccional (izquierda/derecha).
- Las ráfagas del navegador al cambiar de pestaña se cubren con el desarme por visibilidad. Ningún navegador garantiza enviar algo al cerrar la página.

## Integración futura con CONTROL (sin modificar CONTROL ahora)

1. Copiar `orientation-engine.js`, `shake-engine.js` y `command-controller.js` a `assets/js/sensores/` de CONTROL. Son puros y no dependen del DOM ni de la red.
2. **No duplicar contratos:** crear el adaptador con el cliente REST de CONTROL:
   ```js
   import { post, rutas } from '../servicios/api.js';
   const adaptador = crearAdaptadorRest({ post, rutaMovimientos: rutas.movimientos, idVehiculo, catalogo, origen: 'WEB-SENSORES' });
   ```
   (`crearAdaptadorRest` acepta clientes que devuelven `datos` directamente, como el `api.js` de CONTROL.)
3. Reutilizar el WebSocket único de CONTROL (`servicios/socket.js`) en lugar de `ws-client.js`.
4. **Fuente de control exclusiva:** un selector `joystick | gamepad | voz | visión (5.1) | sensores`. Al cambiar de fuente se llama `controlador.desarmar()`, que envía DETENER, y solo la fuente activa puede llamar a `armar()`.
5. El ESP32 deberá tener su propio watchdog (detener motores si deja de recibir avisos), porque la página no garantiza la detención.

---
© 2026 Juan Moisés Gómez Aispuro · No. de control 22200930 · Ingeniería en Sistemas Computacionales · Tecnológico Nacional de México campus Pachuca
