# Probar la estimación de comidas con IA en local

La web, la app, la API y el almacenamiento pueden ejecutarse en local. La API llama a Helmcode/Gemma y USDA; las claves se configuran solo en el backend.

## Antes de empezar

- Node.js 22.12 o posterior.
- MongoDB escuchando en `127.0.0.1:27017`.
- Flutter 3.x solo para probar la app móvil.
- Las claves de proyecto `HELMCODE_API_KEY` y `USDA_FDC_API_KEY`, compartidas con el equipo mediante un gestor de contraseñas como 1Password o Bitwarden Teams.

Los GitHub Actions secrets guardan las claves para los workflows, pero sus valores no se copian al hacer `git pull` ni se pueden leer desde el backend local. El workflow de CI no inicia un servidor compartido. Si no se configuran estas dos variables en el backend local, la estimación responderá que el proveedor no está disponible; el catálogo manual seguirá funcionando.

Las direcciones de backend son otra configuración: `VITE_API_URL` (web) y `API_URL` (builds de app y backoffice) son Actions variables, no claves. Ahora apuntan a `https://ea1-api.upc.edu/` y se mantienen así. En desarrollo local, web, app y backoffice usan `localhost:1337` por defecto o mediante sus ficheros locales; no cambies las Actions variables a localhost, porque esa dirección solo existe dentro de cada ordenador.

No pongas ninguna clave en la web, la app, `VITE_*`, un commit, correo/chat o una captura. Aunque `backend-spotter/.env` está excluido de Git, si el clon está dentro de OneDrive es preferible usar variables de usuario de Windows para que OneDrive no sincronice el fichero.

## 1. Arrancar el almacenamiento local

En una terminal PowerShell:

```powershell
cd images-spotter
npm ci
$env:STORAGE_ROOT_USER = 'local-dev'
$env:STORAGE_ROOT_PASSWORD = 'local-dev'
$env:STORAGE_DATA_DIR = './data'
npm run dev
```

Mantén esta terminal abierta. El backend usa los mismos valores S3 de desarrollo que trae `backend-spotter/.env.example`.

## 2. Configurar y arrancar la API

En otra terminal, desde `backend-spotter`:

```powershell
Copy-Item .env.example .env
npm ci
```

Configura `HELMCODE_API_KEY` y `USDA_FDC_API_KEY` como variables de usuario de Windows desde **Configuración avanzada del sistema → Variables de entorno**, copiando los valores desde el gestor de contraseñas del equipo. Cierra y vuelve a abrir PowerShell para que los reciba. También se pueden escribir en el `.env` local ignorado por Git, siempre que ese fichero no se sincronice fuera del PC.

Deja `MONGO_URL` en la base local `mongodb://127.0.0.1:27017/proyecto` y conserva `S3_ENDPOINT`, `S3_KEY` y `S3_SECRET` alineados con el almacenamiento del paso anterior.

Para una base MongoDB local nueva y vacía, carga los datos de ejemplo y arranca el backend:

```powershell
npm run seed
npm run dev
```

El usuario de prueba del seed es `user@example.com` / `seminari7`. `npm run seed` no recrea los usuarios si la base ya contiene datos; no uses `npm run seed -- --reset` para probar, porque borra los datos locales.

Comprueba que la API responde en <http://localhost:1337/ping> y que Swagger abre en <http://localhost:1337/api-docs>.

## 3. Arrancar la web

En otra terminal, desde `webapp-spotter`:

```powershell
npm ci
Copy-Item .env.example .env.local
npm run dev
```

`.env.local` debe mantener `VITE_API_URL=http://localhost:1337`. Abre <http://localhost:5173/comidas> e inicia sesión con el usuario local del seed.

## 4. Arrancar la app móvil (opcional)

Desde `app-spotter`:

```powershell
flutter pub get
flutter run
```

En el emulador Android la app usa `http://10.0.2.2:1337` por defecto; en web, iOS y escritorio usa `http://localhost:1337`.

## Probar el flujo

1. En **Comidas**, escribe una descripción como `200 g de pasta cocida con salsa de tomate`.
2. Pulsa **Estimar calorías** y revisa los alimentos, gramos, calorías y la referencia de USDA.
3. Confirma para guardar en el diario. La estimación por sí sola no guarda la comida.

La llamada a Helmcode y USDA sale únicamente del backend local. Si un proveedor falla o las claves faltan, se puede seguir apuntando desde el catálogo.
