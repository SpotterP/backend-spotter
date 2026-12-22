# LOG
Aquest document és la bitàcola del projecte: serveix per registrar el que s'ha fet i quins prompts d'IA s'han fet servir per fer-ho.

## Eines i models d'IA utilitzats
- **Google Gemini**: Model Gemini Helio.
- **Copilot de VS Code**: Utilitzat per generar els comentaris necessaris al codi.

## Registre d'usos de la IA

### Ús 1
**Prompt literal:**
"Com puc fer amb Mongoose un model de grup d'entrenament amb propietari, membres, convidats pendents i una rutina opcional, i passar un usuari de convidat a membre de manera atòmica quan accepta?"

**Resposta de la IA:** Va proposar un esquema amb `owner`, `members`, `invited` i `workout`, afegint convidats amb `group.invited.push(user._id)` i `group.save()`, i acceptant amb `$pull` i `$push` sense comprovar si la rutina pertanyia al propietari.

**Incoherències detectades:** Fer `$push` a `members` podia duplicar l'usuari si es feia doble petició, `push` sobre l'array donava problemes de tipus a TypeScript i qualsevol usuari podia assignar l'`_id` de la rutina d'una altra persona o d'una rutina esborrada.

**Solució/adaptació manual:** Es va crear `src/models/Group.ts` amb índexs a `members` i `invited`, i a `src/services/GroupService.ts` es va validar la rutina amb `Workout.exists({ _id: data.workout, owner: ownerId, isDeleted: false })` (retornant `422` si no és seva), es va usar `findByIdAndUpdate` amb `$push` per convidar i `findOneAndUpdate` filtrant `{ _id: groupId, invited: userId }` amb `$pull` i `$addToSet` per acceptar.

---

### Ús 2
**Prompt literal:**
"Com puc obtenir els últims 50 missatges del xat d'un grup ordenats del més antic al més nou amb Mongoose i enviar cada missatge nou en temps real amb Socket.IO als membres?"

**Resposta de la IA:** Va suggerir fer `GroupMessage.find({ group: groupId }).sort({ createdAt: 1 }).limit(50)` i crear sales de Socket.IO amb `socket.join(groupId)` per emetre amb `io.to(groupId).emit(...)`.

**Incoherències detectades:** Ordenar amb `createdAt: 1` abans de `limit(50)` retorna els 50 primers missatges de la història del grup en comptes dels 50 més recents; a més, el backend ja autentica cada usuari a la seva sala personal a `src/socket.ts` amb `emitToUser`.

**Solució/adaptació manual:** Es va crear `src/models/GroupMessage.ts` amb índex `{ group: 1, createdAt: -1 }`, a `listMessages` (`src/services/GroupService.ts`) es va fer `.sort({ createdAt: -1 }).limit(50)` seguit de `messages.reverse()`, i es va reutilitzar `emitToUser` per enviar `group:message` als membres i `group:invitation` al convidat, muntant `/users/me/groups` abans de `/users` a `src/server.ts`.

---

### Ús 3
**Prompt literal:**
"Com puc calcular a Express les estadístiques agregades de volum muscular d'un grup sumant les sessions de tots els membres dels últims N dies?"

**Resposta de la IA:** Va escriure una agregació nova de MongoDB sobre `WorkoutSession` amb un paràmetre `days` fix de `7` o `30` i passant `to = new Date()` com a límit final.

**Incoherències detectades:** Duplicava la lògica que ja existia a `getPeriodMuscles` (`src/services/ProgressService.ts`), no incloïa les categories musculars amb volum `0` i, com que `getPeriodMuscles` filtra amb `< end` estricte, deixar `to` sense sumar `1 ms` podia excloure l'últim instant.

**Solució/adaptació manual:** A `getGroupStats` (`src/services/GroupService.ts`) es van inicialitzar totes les categories d'`EXERCISE_CATEGORIES` a `0`, es va reutilitzar `getPeriodMuscles` amb `end = new Date(to.getTime() + 1)` i `User.findById(memberId).select('name')`, validant `?days=` amb `Schemas.query.compare` (d'1 a 365 dies) a `src/routes/Group.ts` i afegint els tests a `test/groups.test.ts`.

---

### Ús 4
**Prompt literal:**
"Com puc escoltar l'event 'group:message' amb socket.io-client en una pàgina de React amb useEffect per afegir missatges en temps real al xat d'un grup?"

**Resposta de la IA:** Va obrir el socket dins del `useEffect` fent `setMessages((prev) => [...prev, msg])` en rebre `group:message` i també afegint a la llista el missatge retornat pel `POST` d'enviament.

**Incoherències detectades:** Quan l'autor enviava un missatge, li arribava tant per la resposta del `POST` com per l'event `group:message` del socket i apareixia duplicat; tampoc filtrava si el missatge rebut era d'un altre grup ni actualitzava les gràfiques en expulsar un membre.

**Solució/adaptació manual:** Es van crear `connectGroupChat` i `connectGroupInvitations` a `src/api/realtime.ts`, i a `src/pages/GroupPage.tsx` es va comprovar `message.group !== groupId` i `old.some((m) => m._id === message._id)` per evitar duplicats, es va cridar `loadStats()` dins d'`onRemove`, es va afegir `ConfirmDialog` abans d'esborrar el grup i es van traduir els textos i errors (`404`/`409`/`422`) a `es.ts`, `ca.ts` i `en.ts`.

---

### Ús 5
**Prompt literal:**
"Com puc fer el fromJson d'un model Group a Dart quan un endpoint retorna 'members' i 'workout' com una llista d'IDs i un altre endpoint els retorna com a objectes JSON poblats?"

**Resposta de la IA:** Va mapejar directament `(json['members'] as List).map((e) => Friend.fromJson(e)).toList()` i `GroupWorkout.fromJson(json['workout'])` si no era nul.

**Incoherències detectades:** En cridar `GET /users/me/groups`, `members` arriba com a `List<String>` d'ObjectIds i `workout` com a `String`, de manera que el cast a `Map<String, dynamic>` llançava una excepció en temps d'execució; tampoc controlava si un exercici de la rutina havia estat esborrat (`exercise: null`).

**Solució/adaptació manual:** A `lib/models/group.dart` es va filtrar amb `.whereType<Map<String, dynamic>>()` dins de `_people`, es va guardar `membersCount` amb la longitud real de la llista, es va comprovar `json['workout'] is Map<String, dynamic>` abans de parsejar la rutina i es va posar un text per defecte si `exercise` arriba nul.

---

### Ús 6
**Prompt literal:**
"Com puc dibuixar barres horitzontals proporcionals al volum màxim a Flutter sense llibreries externes i canviar entre 7 i 30 dies amb SegmentedButton?"

**Resposta de la IA:** Va proposar `FractionallySizedBox` calculant `item.volume / maxVal` amb `maxVal` igual al màxim de la llista (començant en `0`), i un botó de refrescar que només tornava a carregar el grup i els missatges.

**Incoherències detectades:** Si tots els membres tenien volum `0`, dividir `0 / 0` generava `NaN` al `widthFactor` i fallava el pintat; a més, en prémer el botó d'actualitzar a `GroupScreen` entraven els membres nous però les gràfiques quedaven desactualitzades.

**Solució/adaptació manual:** A `lib/screens/group_screen.dart` es va calcular `maxVal` amb `fold<double>(1, ...)` i `.clamp(0.0, 1.0)` per evitar divisions per zero, es va fer que tant el botó d'actualitzar com `_removeMember` cridin `_load()` i `_loadStats()`, i es va connectar l'accés a `GroupsScreen` des de `lib/widgets/profile_shortcuts.dart` i `lib/screens/profile_screen.dart`.

---

### Ús 7
**Prompt literal:**
"Com puc validar amb Joi el cos de les peticions per crear un grup (nom obligatori, data ISO opcional i id de rutina opcional), convidar per username i enviar un missatge de xat, i documentar les rutes amb Swagger?"

**Resposta de la IA:** Va definir tres esquemes Joi amb `workout: Joi.string().optional()` i va afegir blocs `@openapi` a les rutes amb l'etiqueta `My groups` sense registrar-la a la configuració general d'OpenAPI.

**Incoherències detectades:** Acceptar qualsevol string a `workout` feia que un identificador mal format arribés a Mongoose i provoqués un error `500` en lloc de `422`, i no declarar l'etiqueta nova a la configuració de Swagger feia fallar `swagger.test.ts`.

**Solució/adaptació manual:** A `src/middleware/Joi.ts` es va crear `Schemas.group` validant `workout` amb `.pattern(OBJECT_ID)`, `name` amb `trim().max(60)`, `username` amb `max(21)` i `text` amb `trim().max(500)`; a `src/routes/Group.ts` es va afegir `ValidateId` als paràmetres de ruta i a `src/config/swagger.ts` es va registrar l'etiqueta `My groups`.

---

### Ús 8
**Prompt literal:**
"Com puc fer tests d'integració amb node:test i fetch per comprovar el flux complet d'un grup, els permisos del propietari i els codis d'error 400, 401, 404, 409 i 422?"

**Resposta de la IA:** Va generar tests registrant usuaris amb correus fixos (`marta@example.com`) i esperant codi `403` quan un membre que no és propietari intenta convidar algú o esborrar el grup.

**Incoherències detectades:** Els correus fixos xocaven entre diferents `it(...)` en reutilitzar la mateixa instància del servidor de test, i el projecte retorna `404` (filtrant per `{ _id: groupId, owner: ownerId }`) en comptes de `403` per no revelar si el recurs existeix.

**Solució/adaptació manual:** Es va crear `test/groups.test.ts` amb 5 tests d'integració generant correus únics amb `Date.now()` a `createUser` i comprovant `404` per a no membres i no propietaris, `409` per invitacions repetides i `422` per autoconvidar-se, expulsar-se sent propietari o usar una rutina d'un altre usuari.

---

### Ús 9
**Prompt literal:**
"Com puc fer a React un formulari per crear un grup amb nom, data datetime-local opcional i un desplegable amb les meves rutines carregades de l'API?"

**Resposta de la IA:** Va enviar directament els estats `date` i `workoutId` al cos del `POST` i va renderitzar sempre el `<select>` de rutines encara que la llista estigués buida.

**Incoherències detectades:** Quan l'usuari deixava la data o la rutina en blanc s'enviava una cadena buida `""` que Joi rebutjava amb `422`, a un usuari sense rutines li apareixia un desplegable buit innecessari i a la llista de grups sortia `"1 miembros"` en plural.

**Solució/adaptació manual:** A `src/pages/GroupsPage.tsx` es va convertir la data amb `date ? new Date(date).toISOString() : undefined` i `workoutId || undefined`, es va mostrar el desplegable només quan `workouts.length > 0`, es va escoltar `connectGroupInvitations` per refrescar invitacions en viu, es va distingir singular/plural amb `groups.oneMember` i es van afegir les rutes `/grupos` i `/grupos/:groupId` a `src/App.tsx` i `src/components/AppLayout.tsx`.

---

### Ús 10
**Prompt literal:**
"Com puc mostrar a React les gràfiques de volum per múscul i per membre amb barres CSS proporcionals i fer que el xat tingui scroll intern?"

**Resposta de la IA:** Va calcular el percentatge dividint `muscle.volume / maxMuscle` amb `Math.max(...stats.muscles.map((m) => m.volume))` i va pintar directament `item.exercise.name` a la llista d'exercicis de la rutina del grup.

**Incoherències detectades:** Si tots els volums eren `0` la divisió donava `NaN%` a l'amplada de la barra, i si el propietari havia esborrat un exercici del catàleg `item.exercise` arribava `null` i trencava el renderitzat.

**Solució/adaptació manual:** Es van definir els tipus a `src/types.ts`, a `src/pages/GroupPage.tsx` es va reutilitzar `barPercent` (`src/pages/compareMath.ts`) amb `Math.max(0, ...)` i les classes `.compare__*`, es va controlar `item.exercise ? item.exercise.name : t('edit.missingName')` i es van afegir `.group-chat__list` (amb scroll vertical) i `.group-chat__field` a `src/styles/index.css`.

---

### Ús 11
**Prompt literal:**
"Com puc afegir un selector de data opcional amb showDatePicker i un DropdownButton de rutines per crear un grup a Flutter, i demanar confirmació amb AlertDialog abans d'esborrar-lo?"

**Resposta de la IA:** Va enviar `date.toIso8601String()` sense passar-la a UTC, no mostrava cap avís si es premia "Crear" amb el nom buit i al `DropdownButton` posava només el nom de la rutina seleccionada.

**Incoherències detectades:** Sense `.toUtc()` l'hora canviava segons el fus local, amb el camp de nom buit el botó semblava no fer res i, un cop triada una rutina (per exemple `"Pierna"`), ja no es veia a què corresponia aquell desplegable.

**Solució/adaptació manual:** A `lib/services/group_service.dart` es va enviar `date.toUtc().toIso8601String()` i `workout` opcional, a `lib/screens/groups_screen.dart` es va mostrar l'error `'Escribe un nombre para el grupo'`, textos en castellà al `showDatePicker` i el prefix `'Rutina del grupo: ${workout.name}'` a cada opció, i a `lib/screens/group_screen.dart` es va comprovar `confirmed == true && mounted` després de `showDialog<bool>` abans d'esborrar.
