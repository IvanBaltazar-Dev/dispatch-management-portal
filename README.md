# Dispatch Management Portal

Portal para registrar solicitudes de envío y organizar el despacho de pedidos. Implementado para YIWU Center con JavaScript, Cloudflare Pages y Cloudflare D1.

## Funcionalidades

- Registro de pedidos con búsqueda de agencias y enlace de confirmación por WhatsApp.
- Panel privado con filtros por destino, fecha y estado y carga progresiva de pedidos.
- Preparación por lotes, medidas de bultos y exportación Excel compatible con Shalom Pro.
- Eliminación de pedidos individuales o seleccionados, con confirmación previa.

## Destinos de Shalom Pro

El formato `Formato-Pro-Masivo-2026_12_04_17.xlsx` contiene 507 destinos y 519 orígenes. Añade Av. El Ferrocarril Sta Anita, Av. Raúl Mata La Cruz – Dos Grifos, Mochumí y Palmira. La columna N **Declaración jurada** requiere una de las ocho categorías del desplegable por fila. El panel admite hasta 50 filas por archivo y precarga `JR. LUNA PIZARRO` como origen.

El formulario y el carrito usan las sedes del formato masivo. Cuando la agencia ofrece ambas modalidades desde `JR. LUNA PIZARRO`, el cliente elige **Aéreo** o **Terrestre** en los resultados. El panel exporta ambos con el nombre base de la agencia y muestra las filas que requieren edición. En **Registro Masivo** de Shalom Pro, abre el lápiz de cada fila aérea y elige la variante `- AEREO` antes de confirmar el lote.

El 4 de diciembre de 2026, el Registro Individual mostró 506 destinos terrestres y 254 aéreos desde Jr. Luna Pizarro. Dos Grifos apareció en ambos. El Ferrocarril, Mochumí y Palmira aparecieron por terrestre. El lápiz del Registro Masivo mostró 484 variantes aéreas, incluidas las 254 del Registro Individual. El carrito habilita estas 254 para los pedidos aéreos.

Shalom Pro aceptó el Excel de prueba con las ocho categorías y mostró la categoría correspondiente en el detalle de cada fila antes de registrar el lote. En la pantalla de carga indica un máximo de 10 encomiendas por destinatario. `SJL-AV.PROCERES` sigue en el Excel y había pasado una carga masiva el 30 de noviembre. En la verificación del 4 de diciembre estuvo ausente de los dos selectores de destino desde Jr. Luna Pizarro.

Sedes del registro del 30 de noviembre que siguen fuera del formato masivo.

| Sede descartada | Dato para evitar confusiones |
| --- | --- |
| El Ingenio | Nazca, Ica. |
| La Cruz | Tumbes. |
| Av. Túpac Amaru, cuadra 57 | Las sedes de los km 19 y 23.5 figuran en el Excel y siguen habilitadas. |
| Av. Huarochirí Envíos | Figura como origen en Shalom Pro. La sede habilitada como destino es **Av. Huarochirí** en Santa Anita. |

`JR. LUNA PIZARRO` queda habilitada como origen de exportación. Para reincorporar una sede descartada, verifica su nombre y ubicación en el desplegable **Destino** del formato masivo vigente.

### Declaración jurada en YIWU

Solo en el panel de YIWU, **JUGUETES (USO PERSONAL)** es la declaración jurada predeterminada para los grupos sin declaración guardada.

## Publicación en Cloudflare Pages

| Ajuste | Valor |
| --- | --- |
| Framework preset | `None` |
| Production branch | `main` |
| Build command | `node scripts/build.mjs` |
| Build output directory | `dist` |

Ejecuta `setup/esquema-d1.sql` al crear la base D1. Antes de publicar el panel, aplica `setup/avisos-whatsapp-d1.sql` y luego `setup/confirmacion-whatsapp-d1.sql` en esa base. Aplica cada migración una sola vez y conecta la base al proyecto con el nombre `DB`.

Después de esas migraciones, ejecuta `npx wrangler d1 migrations apply yiwu-despachos --remote --config <archivo>` antes de publicar el formulario. Usa una configuración de Wrangler que vincule esa base D1 y apunte `migrations_dir` a `migrations/`. Las migraciones amplían los formatos de documento y crean los controles de seguridad del registro. Los números de los pedidos importados de Jumpseller se conservan por separado para impedir que un reintento vuelva a registrar un despacho eliminado.

> **Importante:** el código del panel necesita la migración `0005_avisos_whatsapp_api.sql`. Aplícala en la base remota **antes** de unir cambios a `main`: si Pages publica el código sin ella, el panel no carga. La migración solo agrega columnas con valor por defecto, una tabla vacía y reemplaza un trigger; no modifica ni borra pedidos. Antes de aplicarla, revisa `wrangler d1 migrations list yiwu-despachos --remote`: si alguna migración ya aplicada figura como pendiente, detente, porque volver a ejecutar 0001 reconstruye la tabla de pedidos.

### Publicación segura de la rama de avisos

La migración 0005 es compatible con el código que hoy está en producción (usa columnas explícitas), así que se aplica primero y el código se publica después. Si hay que volver atrás, basta con restaurar el despliegue anterior en Pages: la base no necesita revertirse. Ningún paso borra ni modifica pedidos.

1. **Punto de restauración.** `npx wrangler d1 time-travel info yiwu-despachos` y guarda el *bookmark* que devuelve. No interrumpe el servicio.
2. **Foto de los pedidos antes.** Guarda el resultado de:
   ```sql
   SELECT count(*) AS pedidos, max(id) AS ultimo, sum(despachado_en IS NOT NULL) AS enviados,
     sum(whatsapp_preparado_en IS NOT NULL) AS avisados, sum(notificar_whatsapp) AS autorizados,
     sum(length(nombre) + length(dni) + length(celular) + length(agencia)) AS firma
   FROM pedidos_despacho;
   SELECT estado, count(*) FROM avisos_whatsapp GROUP BY estado;
   ```
3. **Revisión.** `npx wrangler d1 migrations list yiwu-despachos --remote --config <archivo>` debe mostrar **solo** 0005 como pendiente. Si aparece otra, detente.
4. **Migración.** `npx wrangler d1 migrations apply yiwu-despachos --remote --config <archivo>`.
5. **Foto de los pedidos después.** Repite las consultas del paso 2: los resultados deben coincidir exactamente. Comprueba también que el trigger nuevo exige `avisar_al_despachar`: `SELECT sql FROM sqlite_master WHERE name = 'generar_aviso_whatsapp';`
6. **Código.** Une la rama a `main`. Deja `YIWU_WHATSAPP_BATCH_ENABLED` sin definir o en `false`: el panel sigue con avisos manuales.
7. **Comprobación.** Abre el panel y el formulario publicados, busca un pedido por celular y revisa que el listado coincide con la foto del paso 2.

Si algo falla en el paso 7, en Cloudflare Pages vuelve al despliegue anterior con **Rollback**. Solo si la base se dañara, restaura el *bookmark* del paso 1 con `npx wrangler d1 time-travel restore yiwu-despachos --bookmark=<bookmark>`; esto deshace también los pedidos registrados después del bookmark.

### Límites de intentos

El formulario admite hasta 12 registros por minuto por conexión y 120 en conjunto. Las direcciones IPv6 de una misma red /64 cuentan como una sola conexión. Al superar el límite, el cliente ve un mensaje en español con la opción de enviar sus datos por WhatsApp, así que no pierde el pedido.

El panel admite hasta 8 intentos de inicio de sesión por conexión y 64 para la cuenta en 15 minutos. Un equipo donde ya se inició sesión puede entrar aunque un ataque haya agotado los intentos de la cuenta. La sesión vence tras 4 horas sin uso y se renueva sola mientras se trabaja. Las solicitudes que exceden el límite reciben el estado HTTP 429.

El formulario viene con el WhatsApp del asesor de YIWU configurado en el enlace de ayuda. Para cambiarlo, define `YIWU_WHATSAPP_NUMBER` como texto en formato internacional en **Variables and Secrets**. El formulario usa el número de esa variable al guardar el pedido y la compilación lo usa para el enlace de ayuda. Registra `YIWU_OWNER_USERNAME` como texto con el nombre de usuario del panel. Si omites esta variable, el usuario es `yiwu`.

Ejecuta `setup/generar-acceso-panel.ps1` en PowerShell y registra el resultado `YIWU_OWNER_PASSWORD_HASH` como secreto de Cloudflare. Usa el parámetro `-ClavePropia` si prefieres escribir una contraseña de tu elección. Despliega de nuevo para aplicar la configuración.

## Aviso de despacho por WhatsApp

Al confirmar un envío individual, el panel guarda el despacho y abre WhatsApp en el chat del celular registrado, con el mensaje escrito. El asesor pulsa **Enviar** en WhatsApp. El panel guarda el estado **Chat abierto** y permite abrir el mismo mensaje con **Volver a confirmar envío**.

Los pedidos enviados que aún no tienen aviso muestran **Falta avisar**. Para avisar varios a la vez, selecciónalos y pulsa **Volver a confirmar envío (N)**: el panel lista sus chats y cada toque abre WhatsApp con el mensaje listo. Al marcar un lote como enviado, esa lista se abre sola con los pedidos que aún no tienen aviso.

### Aviso automático de envíos en lote (WhatsApp Cloud API)

El aviso automático está **apagado por defecto** y se controla con dos interruptores:

| Interruptor | Dónde | Efecto con `true` |
| --- | --- | --- |
| `YIWU_WHATSAPP_BATCH_ENABLED` | Variables de Pages | El panel muestra la casilla **Avisar por WhatsApp** al marcar enviados y el botón **Notificar por WhatsApp** para reenviar. |
| `WA_SHIPMENT_ENABLED` | `avisos-whatsapp/wrangler.jsonc` | El Worker procesa la cola cada minuto y envía la plantilla. |

Mientras ambos estén apagados, el panel funciona igual que el flujo manual: **Marcar enviado** registra la entrega a Shalom, no programa avisos y **Volver a confirmar envío** abre WhatsApp con el mensaje escrito para todos los pedidos.

Un pedido solo recibe el aviso automático si cumple tres condiciones:

1. El cliente lo autorizó (`notificar_whatsapp = 1`). Desde Jumpseller, el pedido debe traer el campo adicional **Aviso WhatsApp** con el valor **Sí**. El formulario público acepta `notificar_whatsapp: true` en la API.
2. El asesor dejó marcada la casilla **Avisar por WhatsApp** al confirmar el lote.
3. Ambos interruptores están activos.

El Worker guarda la hora en que Meta acepta cada aviso. El webhook actualiza el estado a **Aviso entregado** o **Aviso no entregado**. Mientras haya avisos en cola, el panel consulta su estado cada 5 segundos. Si Meta rechaza un aviso, aparece **Reintentar aviso**. Si se pierde la respuesta de Meta, el estado queda **sin confirmar** para evitar mensajes duplicados.

#### Activación

1. **Proveedor tecnológico y coexistencia.** El número de YIWU sigue en la app WhatsApp Business del celular, así que se conecta a Cloud API con coexistencia mediante Embedded Signup. Para eso, Meta exige que la app esté aprobada como proveedor tecnológico, con acceso avanzado a `whatsapp_business_management` y `whatsapp_business_messaging`. [Coexistencia](https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users) · [Proveedores tecnológicos](https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/get-started-for-tech-providers)
2. **Plantilla.** En WhatsApp Manager, en la cuenta de YIWU, crea `pedido_en_shalom` como **Utilidad**, en Español (Perú) (`es_PE`), con cabecera **Imagen**. Usa `site/aviso-despacho-shalom.jpg` como muestra y una variable `{{1}}` con el código del pedido (por ejemplo, `YIWU-000001`). El nombre y el idioma deben coincidir con `WA_SHIPMENT_TEMPLATE` y `WA_SHIPMENT_LANGUAGE`.
3. **Base de datos.** Confirma que `migrations/0005_avisos_whatsapp_api.sql` ya está aplicada; es un requisito de la publicación, no de la activación.
4. **Worker.** En `avisos-whatsapp/wrangler.jsonc`, configura el ID de la base D1, el **Phone Number ID** de YIWU y la URL pública de `/aviso-despacho-shalom.jpg`. Para recibir el webhook, publica el Worker con una ruta HTTPS o con `workers_dev`. Guarda los secretos con `npx wrangler secret put NOMBRE --config avisos-whatsapp/wrangler.jsonc`: `WA_SHIPMENT_ACCESS_TOKEN` (token con permiso `whatsapp_business_messaging` sobre la cuenta de YIWU), `WA_META_APP_SECRET` y `WA_WEBHOOK_VERIFY_TOKEN`. En la app de Meta, configura `https://<worker>/webhook` como callback con el mismo token de verificación y suscribe el campo `messages`.
5. **Prueba controlada.** Define el mismo celular en `YIWU_WHATSAPP_TEST_RECIPIENT` (Pages) y `WA_SHIPMENT_TEST_RECIPIENT` (Worker). Con esas variables, solo ese número puede recibir avisos automáticos. Si no defines `WA_SHIPMENT_TEST_IMAGE_ID`, el Worker envía la plantilla `hello_world` de Meta. Con un ID de imagen subida a Meta, envía `pedido_en_shalom`.
6. **Avisos antiguos.** Antes de encender el Worker, revisa `SELECT estado, count(*) FROM avisos_whatsapp GROUP BY estado;`. Si quedan avisos `pendiente` creados por el trigger anterior, el Worker los enviaría al encenderse: decide qué hacer con ellos antes de activar.
7. **Encendido.** Con la plantilla aprobada y el webhook verificado, activa `WA_SHIPMENT_ENABLED=true` y `YIWU_WHATSAPP_BATCH_ENABLED=true`. Quita las variables de prueba cuando el aviso llegue bien al celular de prueba.

## Desarrollo

Edita el código en `site/` y ejecuta `node scripts/build.mjs` con Node.js 22 o superior para generar la publicación. Los archivos de `dist/` se generan en cada despliegue.

La lista de archivos permitidos en `.gitignore` también define qué recursos de `site/` se publican. Agrega a esa lista cada archivo nuevo que deba formar parte del sitio.

Ejecuta `node --test avisos-whatsapp/worker.test.mjs` para probar la integración con SQLite y respuestas simuladas de Meta.

Para probar el portal sin Cloudflare, ejecuta `node scripts/servidor-local.mjs` y abre `http://localhost:8788/panel/`. El servidor compila el sitio, aplica las migraciones en `.local/yiwu-local.sqlite` e imprime la clave local del panel. Las variables opcionales van en `.dev.vars`, un archivo que no se publica, con el formato `NOMBRE=valor`. Por ejemplo, `CLAVE_PANEL_LOCAL` fija la clave y `YIWU_WHATSAPP_BATCH_ENABLED=true` muestra los controles de aviso. Con `WA_SHIPMENT_ENABLED=true` y las variables `WA_SHIPMENT_*` del número de prueba de Meta, el servidor procesa la cola cada minuto, igual que el Worker.
