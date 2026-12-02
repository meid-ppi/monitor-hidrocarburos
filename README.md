# Monitor Producción Hidrocarburos Argentina (PPI)

Dashboard interactivo para monitorear la evolución mensual, anual y YTD de la producción de crudo y gas de Argentina a partir del **Capítulo IV** de la Secretaría de Energía (`datos.energia.gob.ar` / `datos.gob.ar`).

## Cómo publicarlo gratis en GitHub Pages (5 pasos)

1. Creá un repositorio **público** nuevo en tu cuenta de GitHub (por ejemplo, `monitor-hidrocarburos`).
2. Subí todos los archivos de esta carpeta respetando la estructura (`.github/workflows/update_data.yml`, `scripts/update_data.py`, `index.html`, `styles.css`, `app.js`, `requirements.txt`).
3. En tu repositorio, andá a **Settings → Actions → General → Workflow permissions**, seleccioná **Read and write permissions** y guardá.
4. Andá a la pestaña **Actions**, elegí **Actualizar Datos Capítulo IV (Datos Argentina)** y hacé clic en **Run workflow** para hacer la primera carga de la serie histórica (luego correrá automáticamente todos los días a las 12:00 ART).
5. Andá a **Settings → Pages**, en *Source* elegí **Deploy from a branch**, rama **main** (carpeta `/ (root)`) y guardá. En 1–2 minutos tu monitor quedará online en `https://TU_USUARIO.github.io/monitor-hidrocarburos/`.
