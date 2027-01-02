import express from 'express';
import controller from '../controllers/Users';

import { Schemas, ValidateId, ValidateJoi, ValidateQuery } from '../middleware/Joi';
import { AuthLimiter } from '../middleware/RateLimit';
import { uploadAvatar } from '../middleware/UploadAvatar';
import { RequireRole } from '../middleware/RequireRole';

// Agrupa las rutas relacionadas con los usuarios.
const router = express.Router();

/**
 * @openapi
 * /users:
 *   get:
 *     tags: [Users]
 *     summary: Lista los usuarios
 *     description: >
 *       Devuelve solo el id y el nombre de cada usuario, con paginación y buscador por nombre.
 *       Solo ADMIN, que es el único que puede ver también los usuarios borrados lógicamente;
 *       cualquier otro usuario recibe 403.
 *     parameters:
 *       - in: query
 *         name: page
 *         schema: { type: integer, minimum: 1, default: 1 }
 *       - in: query
 *         name: limit
 *         schema: { type: integer, minimum: 1, maximum: 100, default: 10 }
 *       - in: query
 *         name: search
 *         description: Texto que debe contener el nombre (sin distinguir mayúsculas)
 *         schema: { type: string }
 *       - in: query
 *         name: sort
 *         description: Columna por la que se ordena (por defecto name)
 *         schema: { type: string, enum: [name] }
 *       - in: query
 *         name: order
 *         description: Sentido del orden (por defecto asc)
 *         schema: { type: string, enum: [asc, desc], default: asc }
 *     responses:
 *       200:
 *         description: Una página de usuarios con su id y su nombre
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 users:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       _id: { type: string, example: 6ab3f2fe9c500204a7d5f8a1 }
 *                       name: { type: string, example: Admin }
 *                 pagination:
 *                   type: object
 *                   properties:
 *                     page: { type: integer }
 *                     limit: { type: integer }
 *                     total: { type: integer }
 *                     totalPages: { type: integer }
 *                     hasNextPage: { type: boolean }
 *                     hasPrevPage: { type: boolean }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */

// Listado de usuarios. Solo ADMIN: el backoffice es quien lo consume, y el listado lleva
// tambien los usuarios borrados logicamente, que un usuario normal no debe ver
router.get('/', RequireRole('ADMIN'), ValidateQuery(Schemas.query.user), controller.listUsers);

/**
 * @openapi
 * /users:
 *   post:
 *     tags: [Users]
 *     summary: Crea un usuario
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/UserInput' }
 *     responses:
 *       201: { $ref: '#/components/responses/UserOne' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */

// Ruta para crear un usuario nuevo
// Las escrituras son solo para ADMIN: un usuario normal no puede crearse ni crearse a si mismo
// como ADMIN. Despues comprobamos que los datos cumplen el esquema de Joi.
router.post('/', RequireRole('ADMIN'), ValidateJoi(Schemas.user.create), controller.createUser);

/**
 * @openapi
 * /users:
 *   delete:
 *     tags: [Users]
 *     summary: Borrado lógico de varios usuarios
 *     description: >
 *       Marca como borrados (isDeleted) los usuarios cuyos ids se envían en el cuerpo. Los que no existen
 *       o ya estaban borrados no cuentan. Si la lista incluye al propio admin responde 403. Solo ADMIN.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids]
 *             properties:
 *               ids:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 100
 *                 items: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: Cuántos se han borrado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 deleted: { type: integer }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */

// Borrado logico multiple. Va antes de las rutas con :id para que "hard" no se tome por un id
router.delete('/', RequireRole('ADMIN'), ValidateJoi(Schemas.bulkDelete), controller.softDeleteManyUsers);

/**
 * @openapi
 * /users/hard:
 *   delete:
 *     tags: [Users]
 *     summary: Borrado definitivo de varios usuarios
 *     description: >
 *       Elimina de la base de datos los usuarios cuyos ids se envían en el cuerpo. No se puede deshacer.
 *       Si la lista incluye al propio admin responde 403. Solo ADMIN.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [ids]
 *             properties:
 *               ids:
 *                 type: array
 *                 minItems: 1
 *                 maxItems: 100
 *                 items: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200:
 *         description: Cuántos se han eliminado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 deleted: { type: integer }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */

// Borrado definitivo multiple
router.delete('/hard', RequireRole('ADMIN'), ValidateJoi(Schemas.bulkDelete), controller.hardDeleteManyUsers);

/**
 * @openapi
 * /users/me/export:
 *   get:
 *     tags: [Users]
 *     summary: Descarga todos mis datos
 *     description: >
 *       Devuelve un archivo con el perfil, las rutinas, los entrenamientos y los pesos del usuario de la
 *       sesión, para que se los pueda llevar. Solo trae sus datos y nunca la contraseña ni los tokens.
 *       Las fotos de progreso salen solo con sus datos (id, día, tipo y fecha de subida), de la más reciente a la
 *       más antigua: ni la imagen, ni la clave del archivo, ni una dirección. Al importar el archivo se ignoran.
 *       Con `format=json` (lo que viene por defecto) llega todo; con `format=csv` llega una tabla de los
 *       entrenamientos, con una fila por serie: fecha, ejercicio, repeticiones y peso. Un `format` que no
 *       exista responde 422.
 *     parameters:
 *       - { in: query, name: format, schema: { type: string, enum: [json, csv], default: json } }
 *     responses:
 *       200:
 *         description: El archivo con mis datos
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 profile: { type: object }
 *                 routines: { type: array, items: { $ref: '#/components/schemas/Workout' } }
 *                 sessions: { type: array, items: { $ref: '#/components/schemas/Session' } }
 *                 bodyWeights: { type: array, items: { $ref: '#/components/schemas/BodyWeight' } }
 *                 bodyMeasurements: { type: array, items: { $ref: '#/components/schemas/BodyMeasurement' } }
 *                 progressPhotos: { type: array, items: { $ref: '#/components/schemas/ProgressPhoto' } }
 *                 heartRates: { type: array, items: { $ref: '#/components/schemas/HeartRate' } }
 *                 readinessSignals: { type: array, items: { $ref: '#/components/schemas/ReadinessSignal' } }
 *                 supplements: { type: array, items: { $ref: '#/components/schemas/Supplement' } }
 *           text/csv:
 *             schema: { type: string }
 *             example: |
 *               fecha,ejercicio,repeticiones,peso
 *               2026-11-21,Sentadilla,10,60
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
// Va antes de /me y de /:userId: "me" y "me/export" nunca se toman por un id
router.get('/me/export', ValidateQuery(Schemas.query.export), controller.exportMyData);

/**
 * @openapi
 * /users/me/import:
 *   post:
 *     tags: [Users]
 *     summary: Importa mis datos desde el archivo del export
 *     description: >
 *       Lee el archivo que se descargó con `GET /users/me/export` y lo guarda en la cuenta del usuario de la
 *       sesión. Todo se guarda a su nombre: el perfil, el id y el dueño que traiga el archivo se ignoran, y
 *       su nombre, su email y su rol no cambian. Una rutina cuyo nombre ya tiene se importa como
 *       "Pierna (2)" y la suya no se toca. Los entrenamientos y los pesos que ya tiene no se repiten: un
 *       entrenamiento es el mismo si empezó y acabó en las mismas fechas, un peso si es del mismo día con los
 *       mismos kilos y unas medidas si son del mismo día con los mismos centímetros. Si el archivo no es de Spotter o nombra un ejercicio que no existe
 *       responde 422 con el motivo y no se importa nada.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             required: [routines]
 *             properties:
 *               routines: { type: array, items: { $ref: '#/components/schemas/Workout' } }
 *               sessions: { type: array, items: { $ref: '#/components/schemas/Session' } }
 *               bodyWeights: { type: array, items: { $ref: '#/components/schemas/BodyWeight' } }
 *               bodyMeasurements: { type: array, items: { $ref: '#/components/schemas/BodyMeasurement' } }
 *     responses:
 *       200:
 *         description: Cuántas cosas nuevas se han guardado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 routines: { type: integer, example: 1 }
 *                 sessions: { type: integer, example: 1 }
 *                 bodyWeights: { type: integer, example: 1 }
 *                 bodyMeasurements: { type: integer, example: 1 }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
router.post('/me/import', ValidateJoi(Schemas.importFile), controller.importMyData);

/**
 * @openapi
 * /users/me:
 *   get:
 *     tags: [Users]
 *     summary: Devuelve mi perfil
 *     description: >
 *       Devuelve el id, el nombre, el email y el rol del usuario de la sesión. El usuario sale del token,
 *       así que cada uno solo ve el suyo. Lo puede usar cualquier usuario con token.
 *     responses:
 *       200:
 *         description: Mi perfil
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   type: object
 *                   properties:
 *                     _id: { type: string, example: 6ab3f2fe9c500204a7d5f8a1 }
 *                     name: { type: string, example: Marta }
 *                     email: { type: string, example: marta@example.com }
 *                     role: { type: string, enum: [ADMIN, USER], example: USER }
 *                     weightGoalKg: { type: number, example: 64, description: 'Objetivo de peso corporal en kg, de 20 a 400. No sale si no se ha puesto' }
 *                     calorieGoal: { type: integer, example: 2500, description: 'Objetivo de calorías al día. No sale si no se ha puesto' }
 *                     weeklyGoal: { type: integer, example: 3, description: 'Objetivo de entrenos por semana, de 1 a 7. Vale 3 si no se cambia' }
 *                     avatarUrl: { type: string, nullable: true, example: 'http://localhost:9000/exercise-media/avatar-6ab3f2fe9c500204a7d5f8a1-1764000000000.jpg', description: 'Foto de perfil. Es null si no se ha subido' }
 *                     sex: { type: string, enum: [hombre, mujer], example: mujer, description: 'Sexo declarado al registrarse. Es opcional: solo sale si se envio al crear la cuenta' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */

// Perfil del usuario de la sesion. Tiene que ir ANTES de /:userId, porque si no "me" se tomaria como un id
router.get('/me', controller.readMe);

/**
 * @openapi
 * /users/me:
 *   delete:
 *     tags: [Users]
 *     summary: Borra mi cuenta
 *     description: >
 *       Borra la cuenta del usuario de la sesión después de comprobar su contraseña. La cuenta queda
 *       marcada como borrada y se eliminan sus rutinas, entrenamientos, pesos, comidas, amistades y foto.
 *       También se vacían sus datos personales (nombre, email, contraseña, peso y objetivo de calorías),
 *       su email queda libre para registrarse otra vez y la sesión deja de valer en todos los dispositivos.
 *       Con la contraseña equivocada responde 400 con `code: WRONG_PASSWORD` y no borra nada.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/DeleteMeInput' }
 *     responses:
 *       204: { description: La cuenta se ha borrado }
 *       400:
 *         description: La contraseña no es correcta
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message: { type: string }
 *                 code: { type: string, enum: [WRONG_PASSWORD] }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409:
 *         description: No se puede borrar la única cuenta de administrador
 *         content:
 *           application/json:
 *             example: { message: No puedes borrar la única cuenta de administrador }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */
// Tambien antes de /:userId, para que "me" nunca se tome por un id
router.delete('/me', ValidateJoi(Schemas.user.deleteMe), controller.deleteMyAccount);

/**
 * @openapi
 * /users/me:
 *   put:
 *     tags: [Users]
 *     summary: Edita mi perfil
 *     description: >
 *       El usuario de la sesión cambia su nombre, su email, su peso, su objetivo de peso (con null se quita) y/o su objetivo de calorías al día (al menos uno). El rol no se puede cambiar:
 *       si se envía, la API responde 422. El usuario sale del token, así que cada uno solo edita el suyo.
 *       Lo puede usar cualquier usuario con token.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/UpdateMeInput' }
 *     responses:
 *       200:
 *         description: Mi perfil ya actualizado
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   type: object
 *                   properties:
 *                     _id: { type: string, example: 6ab3f2fe9c500204a7d5f8a1 }
 *                     name: { type: string, example: Marta }
 *                     email: { type: string, example: marta@example.com }
 *                     role: { type: string, enum: [ADMIN, USER], example: USER }
 *                     weightGoalKg: { type: number, example: 64, description: 'Objetivo de peso corporal en kg, de 20 a 400. No sale si no se ha puesto' }
 *                     calorieGoal: { type: integer, example: 2500, description: 'Objetivo de calorías al día. No sale si no se ha puesto' }
 *                     weeklyGoal: { type: integer, example: 3, description: 'Objetivo de entrenos por semana, de 1 a 7. Vale 3 si no se cambia' }
 *                     avatarUrl: { type: string, nullable: true, example: 'http://localhost:9000/exercise-media/avatar-6ab3f2fe9c500204a7d5f8a1-1764000000000.jpg', description: 'Foto de perfil. Es null si no se ha subido' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */

// Editar mi perfil. Tambien va ANTES de /:userId, porque ahi PUT es solo para ADMIN
router.put('/me', ValidateJoi(Schemas.user.updateMe), controller.updateMe);

/**
 * @openapi
 * /users/me/avatar:
 *   put:
 *     tags: [Users]
 *     summary: Sube o cambia mi foto de perfil
 *     description: >
 *       Sube la foto del usuario de la sesión al servidor de imágenes y deja su dirección en el perfil
 *       (`avatarUrl`). Si ya tenía foto, se sustituye y la anterior se borra. Se aceptan JPEG, PNG y WebP de
 *       hasta 2 MB; cualquier otra cosa (un PDF, un GIF, una imagen más grande o un formulario sin archivo)
 *       responde 422 y no guarda nada.
 *     requestBody:
 *       required: true
 *       content:
 *         multipart/form-data:
 *           schema:
 *             type: object
 *             properties:
 *               file:
 *                 type: string
 *                 format: binary
 *     responses:
 *       200:
 *         description: El perfil con su nueva foto
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 user:
 *                   type: object
 *                   properties:
 *                     _id: { type: string, example: 6ab3f2fe9c500204a7d5f8a1 }
 *                     name: { type: string, example: Marta }
 *                     email: { type: string, example: marta@example.com }
 *                     role: { type: string, enum: [ADMIN, USER], example: USER }
 *                     avatarUrl: { type: string, example: 'http://localhost:9000/exercise-media/avatar-6ab3f2fe9c500204a7d5f8a1-1764000000000.jpg' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *   delete:
 *     tags: [Users]
 *     summary: Quita mi foto de perfil
 *     description: >
 *       Borra la foto del usuario de la sesión del servidor de imágenes y deja el perfil sin ella
 *       (`avatarUrl` pasa a null). Si no tenía foto, responde 204 igual.
 *     responses:
 *       204:
 *         description: Foto quitada. Sin cuerpo
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */

// Foto de perfil. Tambien antes de /:userId, para que "me" nunca se tome por un id
router.put('/me/avatar', uploadAvatar, controller.uploadMyAvatar);
router.delete('/me/avatar', controller.removeMyAvatar);

/**
 * @openapi
 * /users/me/password:
 *   put:
 *     tags: [Users]
 *     summary: Cambia mi contraseña
 *     description: >
 *       Hay que enviar la contraseña actual y la nueva (8 caracteres o más). Si la actual no es correcta responde
 *       400 con code WRONG_PASSWORD (no es un 401, para que los clientes no lo tomen por una sesión caducada).
 *       Al cambiarla se cierran todas las sesiones del usuario, también esta: hay que iniciar sesión con la contraseña nueva.
 *       Tiene límite de intentos por IP, igual que el login.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ChangePasswordInput' }
 *     responses:
 *       204: { description: Contraseña cambiada }
 *       400: { description: La contraseña actual no es correcta, content: { application/json: { example: { message: La contraseña actual no es correcta, code: WRONG_PASSWORD } } } }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */

// Cambiar mi contraseña. Con limite de intentos: con un token robado se podria ir probando la contraseña actual
router.put('/me/password', AuthLimiter, ValidateJoi(Schemas.user.changePassword), controller.changeMyPassword);

/**
 * @openapi
 * /users/{userId}:
 *   get:
 *     tags: [Users]
 *     summary: Devuelve un usuario
 *     description: La respuesta nunca lleva la contraseña; el modelo la quita en el toJSON.
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *         example: 6ab2d1ad9ada2730451295a7
 *     responses:
 *       200: { $ref: '#/components/responses/UserOne' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */

// Ruta para buscar un usuario por su ID
// Solo ADMIN: el detalle devuelve el email y el rol de otro usuario, y eso no lo necesita el listado
// (para eso esta el listado de arriba, que solo lleva el id y el nombre).
// Antes de llamar al controlador comprobamos que el ID tiene el formato correcto
router.get('/:userId', RequireRole('ADMIN'), ValidateId('userId'), controller.readUser);

/**
 * @openapi
 * /users/{userId}:
 *   put:
 *     tags: [Users]
 *     summary: Reemplaza los datos de un usuario
 *     description: >
 *       Hay que enviar el usuario entero, no solo los campos que cambian.
 *       La contraseña es opcional: si no se envia, se queda la que ya tenia.
 *       La respuesta nunca lleva la contraseña.
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/UserInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/UserOne' }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 */

// Ruta para actualizar un usuario
// Solo ADMIN: si no, cualquier usuario podria cambiarse el rol o la contraseña de otro.
// Primero comprobamos que el ID sea correcto y despues validamos los datos recibidos
router.put('/:userId', RequireRole('ADMIN'), ValidateId('userId'), ValidateJoi(Schemas.user.update), controller.updateUser);

/**
 * @openapi
 * /users/{userId}:
 *   delete:
 *     tags: [Users]
 *     summary: Borrado lógico de un usuario
 *     description: >
 *       Marca al usuario como borrado (isDeleted). Sigue en la base de datos, pero deja de salir
 *       en los listados y su email queda libre. Solo ADMIN. Un admin no puede borrarse a sí mismo (403).
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: Usuario borrado lógicamente }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */

// Borrado logico: solo ADMIN
router.delete('/:userId', RequireRole('ADMIN'), ValidateId('userId'), controller.softDeleteUser);

/**
 * @openapi
 * /users/{userId}/restore:
 *   patch:
 *     tags: [Users]
 *     summary: Recupera el usuario borrado lógicamente
 *     description: Deshace el borrado lógico (isDeleted vuelve a false). Solo ADMIN.
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       200: { description: Recuperado }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 *       409: { $ref: '#/components/responses/Conflict' }
 */

// Recuperar: solo ADMIN
router.patch('/:userId/restore', RequireRole('ADMIN'), ValidateId('userId'), controller.restoreUser);

/**
 * @openapi
 * /users/{userId}/hard:
 *   delete:
 *     tags: [Users]
 *     summary: Borrado definitivo de un usuario
 *     description: >
 *       Elimina al usuario de la base de datos para siempre. No se puede deshacer.
 *       Solo ADMIN. Un admin no puede borrarse a sí mismo (403).
 *     parameters:
 *       - in: path
 *         name: userId
 *         required: true
 *         schema: { type: string, pattern: '^[0-9a-fA-F]{24}$' }
 *     responses:
 *       204: { description: Usuario eliminado de la base de datos }
 *       400: { $ref: '#/components/responses/BadRequest' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       404: { $ref: '#/components/responses/NotFound' }
 */

// Borrado definitivo: solo ADMIN
router.delete('/:userId/hard', RequireRole('ADMIN'), ValidateId('userId'), controller.hardDeleteUser);

export = router;
