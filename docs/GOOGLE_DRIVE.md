# Descarga directa desde Google Drive

Sin esta configuración, el cliente usa el respaldo: abre Drive, descarga el PDF y lo elige. Con ella, **un toque en
«Descargar desde Google Drive» guarda el PDF en el teléfono**.

Se usa una **clave de API pública de navegador**. No es una credencial privada ni da acceso a tu cuenta de Google: solo
permite pedir a la API de Drive archivos que ya están compartidos con «cualquier persona con el enlace». Va dentro del código
del sitio (es normal que sea visible); lo que la protege son sus **restricciones**.

## 1. Crear la clave en Google Cloud
1. Entra a https://console.cloud.google.com con tu cuenta de Google.
2. Arriba, en el selector de proyectos, elige **Proyecto nuevo**, ponle `MotoBite` y crea.
3. Menú → **APIs y servicios → Biblioteca**. Busca **Google Drive API** y pulsa **Habilitar**.
4. **APIs y servicios → Credenciales → Crear credenciales → Clave de API**. Copia la clave.
5. En la clave (Editar) configura las dos restricciones y guarda:
   - **Restricciones de la aplicación → Sitios web (referentes HTTP)** → agrega `https://TU-USUARIO.github.io/*`
     (con tu usuario real de GitHub; por ejemplo `https://1kilmonger95.github.io/*`).
   - **Restricciones de API → Restringir clave →** marca solo **Google Drive API**.
6. Los cambios pueden tardar unos minutos en aplicarse.

Opcional: en **APIs y servicios → Google Drive API → Cuotas** puedes bajar el límite diario para acotar cualquier abuso.
Documentación de Google sobre restricciones: https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys

## 2. Guardarla en GitHub
1. Repositorio → **Settings → Secrets and variables → Actions → Variables → New repository variable**.
2. Nombre: `VITE_GOOGLE_API_KEY`. Valor: la clave. Guardar.
3. Abre `.github/workflows/deploy.yml` y, en el paso `npm run build`, agrega la última línea de este bloque:
   ```yaml
         - run: npm run build
           env:
             VITE_SUPABASE_URL: ${{ vars.VITE_SUPABASE_URL }}
             VITE_SUPABASE_ANON_KEY: ${{ vars.VITE_SUPABASE_ANON_KEY }}
             VITE_BASE_PATH: /${{ github.event.repository.name }}/
             VITE_GOOGLE_API_KEY: ${{ vars.VITE_GOOGLE_API_KEY }}
   ```
4. Guarda (commit). La Action vuelve a compilar el sitio.

## 3. Compartir el PDF en Drive
En Drive: clic derecho en el PDF → **Compartir → Acceso general → Cualquier persona con el enlace → Lector**.
Debe ser un **archivo PDF subido** (no un Documento de Google).

## 4. Probar
Panel → chip → tarjeta **Descarga directa desde Drive** → **Probar descarga desde Drive**.

| Mensaje del panel | Qué corregir |
|---|---|
| Descarga correcta | Nada: ya funciona |
| Clave de API: no configurada | Falta el paso 2 (variable y línea del workflow) |
| La clave de API no es válida | Clave mal copiada |
| Falta habilitar «Google Drive API» | Paso 1.3 |
| La clave está restringida a otro sitio | Paso 1.5: revisa la dirección del sitio web |
| La clave no permite Google Drive API | Paso 1.5: restricciones de API |
| No se encontró el archivo / no está compartido | Paso 3 o enlace equivocado en el chip |
| Es un documento de Google | Sube el archivo como PDF |
| Google limitó las descargas | Espera; es un límite de Google por archivo |

Si falla por cualquier motivo, el cliente sigue teniendo el respaldo (abrir Drive y elegir el PDF).
Límite de MotoBite: 50 MB por archivo.
