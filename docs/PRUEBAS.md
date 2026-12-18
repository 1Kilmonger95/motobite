# Pruebas de MotoBite

Leyenda: ✅ verificado automáticamente · 👤 lo confirmas tú en tu dispositivo · ⏳ pendiente (necesita hardware).

## Las 15 pruebas obligatorias
| # | Prueba | Estado |
|---|--------|--------|
| 1 | El administrador inicia sesión | 👤 (la usaste) |
| 2 | Registra chips | 👤 |
| 3 | Asocia enlaces de Google Drive | 👤 |
| 4 | Genera enlaces y QR | 👤 (QR escaneado) |
| 5 | El cliente abre un enlace válido | ✅ navegador real + 👤 |
| 6 | Selecciona un PDF local | ✅ Firefox y Chromium · 👤 en tu teléfono |
| 7 | El PDF se guarda completo en IndexedDB | ✅ (tamaño + SHA-256, byte a byte) |
| 8 | Se recupera y abre sin conexión | ✅ Chromium 6/6 · 👤 en tu teléfono (modo avión) |
| 9 | El token no se consume antes de verificar | ✅ SQL y navegador (archivo inválido, caída del servidor) |
| 10 | El token se consume al completar | ✅ SQL y navegador |
| 11 | Un token consumido no se reutiliza | ✅ SQL y navegador |
| 12 | Un token vencido no permite activar | ✅ SQL · 👤 pantalla «Enlace vencido» (genera uno de 24 h y espera) |
| 13 | Revocar y emitir nuevos enlaces | ✅ SQL · 👤 desde el panel |
| 14 | La PWA funciona sin conexión | ✅ Chromium · 👤 instalada en Android |
| 15 | Las operaciones sensibles están protegidas | ✅ permisos SQL, 401/403, límites de intentos |

## Qué cubren las pruebas automáticas
- `supabase/tests/test_activation.sql` y `test_hardening.sql`: reglas de activación, permisos y límites (ejecutar en el SQL Editor; deben terminar en «PRUEBAS OK»).
- Navegador real (Firefox y Chromium): activación completa, archivos vacío / no PDF / truncado / .txt, segundo dispositivo, reintento tras recargar, caída del servidor entre guardar y confirmar, enlace ya usado, visor de PDF, apertura sin servidor y error claro sin conexión.

- Panel con lector NFC simulado (Chromium): «Grabar chip NFC» siempre visible, un clic genera el enlace y graba un registro URL, revoca el enlace anterior, no guarda el token en claro, «Verificar chip», QR, tarjeta imprimible, y navegador sin NFC (motivo claro, flujo por QR).
- Escáner de QR (Chromium con cámara simulada que muestra un QR real): lee el QR y abre la activación, QR ajeno rechazado, foto del código, cámara denegada con alternativa.
- Abrir directo (Chromium): segunda lectura del chip/QR abre el documento con Internet (sin llamar al servidor) y sin Internet; enlace nuevo sin Internet avisa y se reintenta solo al volver la conexión; archivo guardado dañado se avisa; otro teléfono ve «Enlace ya utilizado».
- Descarga directa desde Drive (Chromium, API de Google simulada): con clave, un toque completa la activación; errores de Google (clave restringida, API sin habilitar, clave inválida, archivo privado, Documento de Google, sin red) se traducen en el panel a qué corregir; si falla, el cliente ve el respaldo y el enlace no se consume; sin clave, el panel lo indica.
- Modos de entrega (SQL, `test_modes.sql`): varios teléfonos por enlace, consumo al llenarse, liberar cupo (reabre el enlace), idempotencia, un enlace viejo no revive, lectura en línea sin consumir, permisos.
- Modos de entrega (función + base real): `view`, `release_device` (solo administrador), `online_only`, `offline_only`.
- Modos de entrega (Chromium, servidor y Google simulados): opciones «ambas», lectura en línea (sin guardar ni «Descargar copia»), solo en línea abre directo, cupos llenos, respaldo con visor de Drive, guardar desde Drive, formulario del panel, «Liberar cupo», grabar chip NFC, reabrir documento guardado.
- Regla de apertura (`planOpen`): 11 combinaciones (copia guardada, Internet, modo, cupos) y, en Chromium, «ambas» sin cupo abre en línea con aviso, y sin Internet avisa y reintenta solo al volver la conexión.

## Pruebas que solo puedes hacer tú (hardware)
1. ⏳ Grabar un chip desde el panel (Chrome en Android, NFC activado) y pulsar «Verificar chip».
2. ⏳ Acercar el teléfono al chip grabado: abre la página de activación.
3. ⏳ Activar con un PDF real y abrirlo en modo avión.
4. ⏳ Descarga directa desde Drive con la clave real de Google (docs/GOOGLE_DRIVE.md): «Probar descarga desde Drive» en el panel y luego en un teléfono; si falla, debe ofrecer «Abrir Google Drive» y «Elegir el PDF descargado».
5. ⏳ iPhone (XS o posterior): chip → Safari → guía de instalación → «Activar con un enlace» en la app instalada.
6. ⏳ Cambio de teléfono: generar un enlace nuevo y activar en otro dispositivo; el anterior queda «Reemplazado».
7. ⏳ Cámara real: «Escanear código QR» en Mis documentos con el QR de una tarjeta impresa.
8. ⏳ Imprimir la tarjeta con QR en papel y escanearla.
9. ⏳ Con el documento ya activado, tocar el chip o escanear el QR otra vez, con Internet y en modo avión: debe abrir el documento directamente.
10. ⏳ Modos: crea un chip «Ambas» con 2 teléfonos y comprueba guardar en un teléfono, leer en línea en otro, «Liberar cupo» y reactivar en un tercero; y un chip «Solo en línea» abierto desde dos teléfonos.
11. ⏳ Teléfono sin cupo: con el chip «Ambas» y los cupos llenos, toca el chip desde otro teléfono con Internet (debe abrir en línea con el aviso) y luego sin Internet (debe avisar que hace falta conexión).
12. ⏳ Actualización: tras publicar una versión nueva debe aparecer «Hay una versión nueva de MotoBite» con el botón Actualizar.

## Limitaciones de la prueba automática
- No se probó en Safari/iOS, con chips físicos ni con la cámara o la impresora de un teléfono real: se usaron un lector NFC simulado y una cámara simulada.
- En Firefox automatizado, la apertura sin conexión falló de forma intermitente (la carga del script de la app quedaba colgada); en Chromium fue estable.
