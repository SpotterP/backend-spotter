# LOG

Registre d'ús d'eines d'IA en el desenvolupament dels entrenaments en grup al backend (`backend-spotter`).

## Eines utilitzades
- **Google Gemini** (Model Gemini Helio)
- **GitHub Copilot** (autocompletat i comentaris puntuals a VS Code)

## Consultes i adaptacions al codi

### 1. Models `Group` i `GroupMessage` i gestió d'invitacions
**Prompt:** `"esquema mongoose per un grup d'entrenament amb owner, members, invited i una referencia opcional a workout, i com moure un usuari d'invited a members sense duplicats"`

Es va partir de l'esquema proposat per definir `src/models/Group.ts` (amb índexs a `members` i `invited`) i `src/models/GroupMessage.ts` (amb índex `{ group: 1, createdAt: -1 }`). A `src/services/GroupService.ts` es va descartar fer `push` i `save()` manual sobre el document i es va deixar `findOneAndUpdate` filtrant `{ _id: groupId, invited: userId }` amb `$pull` i `$addToSet` per acceptar invitacions en un sol pas. A més, en crear el grup es comprova amb `Workout.exists({ _id: data.workout, owner: ownerId, isDeleted: false })` que la rutina triada sigui realment del propietari i no estigui esborrada (`422` en cas contrari).

### 2. Xat del grup i avisos amb Socket.IO
**Prompt:** `"consulta mongoose per portar els ultims 50 missatges d'un xat del mes antic al mes nou i avisar els membres per socket.io"`

L'exemple inicial proposava crear sales per grup (`socket.join(groupId)`) i ordenar amb `createdAt: 1` abans del `limit(50)` (cosa que retornava els 50 primers missatges i no pas els últims). Com que `src/socket.ts` ja autentica cada usuari a la seva sala personal, a `GroupService.ts` es va reutilitzar directament `emitToUser` per emetre `group:message` als membres i `group:invitation` a l'usuari convidat, i a `listMessages` es fa `.sort({ createdAt: -1 }).limit(50)` seguit de `messages.reverse()`.

### 3. Estadístiques agregades del grup (`getGroupStats`)
**Prompt:** `"sumar el volum per grup muscular i per membre d'un grup en els ultims N dies reutilitzant una funcio existent per usuari"`

En lloc d'escriure un `aggregate` nou sobre `WorkoutSession`, a `getGroupStats` (`src/services/GroupService.ts`) s'ha reutilitzat `getPeriodMuscles` de `ProgressService` per a cada membre de `group.members`, inicialitzant totes les categories d'`EXERCISE_CATEGORIES` a `0`, buscant el nom amb `User.findById(memberId).select('name')` i sumant `1 ms` al límit final (`to.getTime() + 1`, igual que ja feia `compareMuscles`). Per validar `?days=` (d'1 a 365, per defecte 30) s'ha reutilitzat `Schemas.query.compare` a `src/routes/Group.ts`.

### 4. Validacions Joi, rutes `/users/me/groups` i tests
**Prompt:** `"validacio joi per crear grup amb data iso i objectId opcional i tests amb node:test pel flux de grups"`

S'ha afegit `Schemas.group` a `src/middleware/Joi.ts` (validant `workout` amb el patró `OBJECT_ID` del projecte), s'ha registrat l'etiqueta `My groups` a `src/config/swagger.ts` perquè passés `swagger.test.ts` i s'ha muntat `/users/me/groups` amb `VerifyToken` abans de `/users` a `src/server.ts` perquè `"me"` no es confongui amb `:userId`. Els tests d'integració (`test/groups.test.ts`) es van adaptar a l'estil de la resta del repo generant correus únics amb `Date.now()` i verificant que els permisos retornin `404` quan qui fa la petició no és membre o propietari, `409` si ja està convidat i `422` en casos invàlids.
