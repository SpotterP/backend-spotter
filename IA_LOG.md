### Uso de IA generativa

**Herramienta y modelo utilizado**: Claude Opus 5.6

---

### Prompts

#### Prompt 1:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"Implementar tests end-to-end i tests de contracte, i integrar-ne l'execució a les pipelines de CI/CD. Esto de aquí ya lo tenemos, ¿no?"*
- **Respuesta de la IA**:
  Que solo en parte. Los tests de `test/` ya arrancan el servidor real con un MongoDB en memoria y hacen flujos completos por HTTP, y el CI los ejecuta. Lo que faltaba eran los tests de contrato: `test/swagger.test.ts` revisa que la documentación esté bien escrita, pero no que la API responda lo que dice Swagger.
- **Incoherencias detectadas**:
  Miró primero otro repositorio (`EA-Minim-Backend`, una copia aparte) y dijo que el CI no se ejecutaba nunca. En `backend-spotter` sí se ejecuta.
- **Solución / Adaptación manual**:
  Se le indicó que ese era un repo aparte y repitió la revisión en los de SpotterP.

---

#### Prompt 2:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"Crea las tarjetas en el proyecto de GitHub: el test del backend de contrato, luego el test de interfaz y lo último lo de CI."*
- **Respuesta de la IA**:
  Creó las tres tarjetas en ese orden. El CI va al final porque ejecuta los tests de las otras dos. En el backend, los tests de contrato tienen su propio job, separado de `npm test`, y la imagen de Docker no se publica si falla alguno de los dos.
- **Incoherencias detectadas**:
  El workflow solo se lanzaba con `dev` y `main`, así que al subir la rama `minim2_moha` no se habría ejecutado nada.
- **Solución / Adaptación manual**:
  Se añadió `minim2_moha` a las ramas de `.github/workflows/ci.yml`. La imagen se sigue publicando solo desde `dev` y `main`.

---

#### Prompt 3:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"Quiero arreglar un error del backend, ya que me está dando error al arrancarlo y no sé dónde está el error"*
- **Respuesta de la IA**:
  El fallo estaba en `test/progress-summary.test.ts`, no en la API. El test crea entrenos de hoy, ayer y anteayer y esperaba los tres en la semana actual, pero los lunes y martes alguno cae en la semana anterior.
- **Incoherencias detectadas**:
  - Su primera solución calculaba en qué semana caía cada entreno: funcionaba, pero era demasiado complicada para lo que comprueba el test.
  - La primera vez que quiso demostrar el fallo, el test pasó, porque ya lo había modificado antes de ejecutarlo.
- **Solución / Adaptación manual**:
  Se le pidió simplificarlo y ahora solo comprueba la suma de las semanas. A cambio, el test ya no mira en qué semana cae cada entreno. Se simularon los siete días de la semana: el test antiguo falla lunes y martes, y el nuevo pasa todos.

```ts
```
---

#### Prompt 4:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"Quiero que los tests de contrato sean contra la documentación de Swagger. ¿Cómo lo hago?"*
- **Respuesta de la IA**:
  La API ya publica su documentación en `/api-docs`, así que no hace falta escribir los esquemas otra vez en los tests. Se hace en tres pasos: descargar esa documentación, llamar al endpoint real y comparar la respuesta con el esquema documentado para esa ruta y ese código, usando la librería `ajv`. Todo queda en una función, `checkContract`, y los tests se ejecutan con `npm run test:contract`.
- **Incoherencias detectadas**:
  Al comparar con la API real salieron errores en el Swagger que ya teníamos:
  - `nameEn` y `nameCa` salían siempre como texto, pero la API devuelve `null` cuando no hay traducción. A `mediaType` le faltaba `null` entre sus valores.
  - Al guardar un entrenamiento, la documentación decía que cada ejercicio vuelve entero, pero la API devuelve solo su id.
  - Casi ningún campo estaba marcado como `required`, así que si la API dejaba de enviarlo el test no lo notaba.
- **Solución / Adaptación manual**:
  Se corrigió la documentación y no la API, para no cambiar lo que reciben la web y la app. Se añadió el esquema `SessionCreated` y los `required` de los datos principales. Al terminar pasaban los 14 tests de contrato.

```ts
const docs = await loadDocs(server.baseUrl);

// Falla si la respuesta no coincide con lo que dice Swagger
checkContract(docs, 'post', '/auth/login', 200, body);
```

---

#### Prompt 5:
- **Model**: Claude Opus 5.6
- **Prompt literal**:
  > *"En teoría, según lo que veo, los tests de la app ya están implementados, ¿no?"*
- **Respuesta de la IA**:
  Que el test ya existe (`test/app_flow_test.dart` en `app-spotter`), pero en el CI usa una API simulada. Si la app y el backend dejan de entenderse, ese test no se entera. Propuso ejecutarlo también contra el backend real, sin escribir uno nuevo.
- **Solución / Adaptación manual**:
  Se creó una tarjeta aparte para la app, para implementar lo que faltaba.
