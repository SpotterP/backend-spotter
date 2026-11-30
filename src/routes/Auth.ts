import express from 'express';

import controller from '../controllers/Auth';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { AuthLimiter, RefreshLimiter } from '../middleware/RateLimit';
import { VerifyToken } from '../middleware/VerifyToken';

// Rutas de autenticacion. Son publicas: no piden token (refresh se autentica con su propio
// refresh token, que va en el body). Cada una valida el body con Joi y llama a su controlador.
const router = express.Router();
router.post('/register', AuthLimiter, ValidateJoi(Schemas.auth.register), controller.register);
router.post('/login', AuthLimiter, ValidateJoi(Schemas.auth.login), controller.login);
// El login del backoffice: el mismo cuerpo que /auth/login, pero solo entra un ADMIN
router.post('/admin/login', AuthLimiter, ValidateJoi(Schemas.auth.login), controller.adminLogin);
router.post('/refresh', RefreshLimiter, ValidateJoi(Schemas.auth.refresh), controller.refresh);
// Cerrar sesion. A diferencia de las otras cuatro, esta si pide el access token: hay que saber
// de quien es la sesion. Sube la version de tokens del usuario, asi que el access token y el
// refresh token que ya existian dejan de valer en la siguiente peticion, en este dispositivo
// y en cualquier otro donde tuviera la sesion abierta.
router.post('/logout', VerifyToken, controller.logout);
export = router;

// Documentacion de Swagger de las cinco rutas.
// security: [] quita el candado: son las unicas rutas que no necesitan token.

/**
 * @openapi
 * /auth/register:
 *   post:
 *     tags: [Auth]
 *     summary: Registra un usuario nuevo
 *     description: El usuario se crea siempre con el rol user. No devuelve token, hay que hacer login despues.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/RegisterInput' }
 *     responses:
 *       201:
 *         description: Usuario creado
 *         content:
 *           application/json:
 *             schema: { type: object, properties: { user: { $ref: '#/components/schemas/User' } } }
 *       409: { $ref: '#/components/responses/Conflict' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *
 * /auth/login:
 *   post:
 *     tags: [Auth]
 *     summary: Inicia sesion
 *     description: >
 *       Devuelve el access token (para la cabecera Authorization), el refresh token y el usuario.
 *       Un usuario borrado no puede entrar: sus credenciales responden 401 igual que unas incorrectas.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/LoginInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/LoginOk' }
 *       401: { $ref: '#/components/responses/BadCredentials' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *
 * /auth/admin/login:
 *   post:
 *     tags: [Auth]
 *     summary: Inicia sesion en el backoffice (solo ADMIN)
 *     description: >
 *       Es el login del panel de administracion. Las credenciales se comprueban igual que en
 *       /auth/login, pero despues se exige el rol ADMIN, asi que un usuario normal recibe un 403.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/LoginInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/LoginOk' }
 *       401: { $ref: '#/components/responses/BadCredentials' }
 *       403: { $ref: '#/components/responses/Forbidden' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *
 * /auth/refresh:
 *   post:
 *     tags: [Auth]
 *     summary: Pide un access token nuevo
 *     description: >
 *       Se usa cuando el access token ha caducado. Se envia el refresh token que devolvio el login.
 *       Si el usuario ya no existe, o esta borrado, el refresh token deja de servir y responde 401.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/RefreshInput' }
 *     responses:
 *       200:
 *         description: Access token nuevo
 *         content:
 *           application/json:
 *             example: { token: eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9... }
 *       401: { $ref: '#/components/responses/Unauthorized' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *
 * /auth/logout:
 *   post:
 *     tags: [Auth]
 *     summary: Cierra la sesion
 *     description: >
 *       Sube la version de tokens del usuario, asi que el access token con el que se llama y el
 *       refresh token de esa sesion dejan de valer en la siguiente peticion. No hay que esperar
 *       a que caduquen: el access token duraba 15 minutos. Cerrar sesion en un dispositivo la
 *       cierra en todos, porque la version es del usuario, no del dispositivo.
 *     responses:
 *       204:
 *         description: Sesion cerrada. Los tokens anteriores ya no sirven.
 *       401: { $ref: '#/components/responses/Unauthorized' }
 */
