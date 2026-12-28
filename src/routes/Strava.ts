import express from 'express';
import controller from '../controllers/Strava';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { RequireRole } from '../middleware/RequireRole';

// Rutas de la conexion con Strava del propio usuario. Se montan en /users/me/strava
// (ver server.ts), antes que /users para que "me" no se confunda con un :userId.
// Solo para el rol USER: cada usuario conecta unicamente su cuenta.
//
// El flujo de OAuth: el usuario autoriza la app en Strava y Strava vuelve a la web con un
// codigo en la URL; ese codigo se manda aqui a POST /users/me/strava y la API lo cambia por
// los tokens de Strava, que se guardan solo en el servidor.
const router = express.Router();

router.use(RequireRole('USER'));

/**
 * @openapi
 * /users/me/strava:
 *   get:
 *     tags: [My strava]
 *     summary: Estado de mi cuenta de Strava
 *     description: >
 *       Si la cuenta esta conectada, trae el atleta (`athleteId` y `athleteName`). Si no lo está,
 *       trae `clientId` y `authorizeUrl` para poder guiar al usuario al flujo de autorización de
 *       Strava. `configured` es false si la API no tiene credenciales de Strava. Los tokens de
 *       Strava nunca salen de la API.
 *     responses:
 *       200:
 *         description: El estado de la conexión
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 connected: { type: boolean, example: true }
 *                 configured: { type: boolean, example: true }
 *                 clientId: { type: string, example: '123456' }
 *                 authorizeUrl: { type: string, example: 'https://www.strava.com/oauth/authorize?client_id=123456&...' }
 *                 athleteId: { type: string, example: '2659941' }
 *                 athleteName: { type: string, example: 'Marta Robles' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *   post:
 *     tags: [My strava]
 *     summary: Conecta mi cuenta con Strava
 *     description: >
 *       Cambia el código de autorización que Strava mandó a la web (`code`) por los tokens de
 *       acceso, que se guardan solo en el servidor. Responde 200 con el atleta conectado, o 422
 *       si el código falta, está vacío o Strava lo rechaza.
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/StravaConnectInput' }
 *     responses:
 *       200:
 *         description: La cuenta conectada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 connected: { type: boolean, example: true }
 *                 athleteId: { type: string, example: '2659941' }
 *                 athleteName: { type: string, example: 'Marta Robles' }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       503:
 *         description: La API no tiene credenciales de Strava configuradas
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { message: { type: string } } }
 *             example: { message: 'La integración con Strava no está configurada' }
 *   delete:
 *     tags: [My strava]
 *     summary: Desconecta mi cuenta de Strava
 *     description: >
 *       Borra los tokens guardados del servidor y avisa a Strava. Responde 200 con
 *       `connected: false` aunque no estuviera conectada: el resultado es el mismo.
 *       Tras desconectar, los entrenamientos ya no se mandan a Strava.
 *     responses:
 *       200:
 *         description: La cuenta desconectada
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 connected: { type: boolean, example: false }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 */
router.get('/', controller.getStatus);
router.post('/', ValidateJoi(Schemas.strava.connect), controller.connect);
router.delete('/', controller.disconnect);

export = router;