import express from 'express';

import controller from '../controllers/Auth';

import { Schemas, ValidateJoi } from '../middleware/Joi';
import { AuthLimiter, RefreshLimiter } from '../middleware/RateLimit';
import { VerifyToken } from '../middleware/VerifyToken';

// Rutas de autenticacion. Son publicas: no piden token (refresh se autentica con su propio
// refresh token: en la cookie HttpOnly refreshToken para un navegador, en el body para la app). Cada una valida el body con Joi y llama a su controlador.
const router = express.Router();
router.post('/register', AuthLimiter, ValidateJoi(Schemas.auth.register), controller.register);
router.post('/login', AuthLimiter, ValidateJoi(Schemas.auth.login), controller.login);
// Entrar con Google: la app manda el ID token de Google y recibe la misma sesion que con /auth/login
router.post('/google', AuthLimiter, ValidateJoi(Schemas.auth.google), controller.googleLogin);
// Entrar con Keycloak (IAM): el cliente manda el access token de Keycloak y recibe la sesion de Spotter
router.post('/keycloak', AuthLimiter, ValidateJoi(Schemas.auth.keycloak), controller.keycloakLogin);
// El login del backoffice: el mismo cuerpo que /auth/login, pero solo entra un ADMIN
router.post('/admin/login', AuthLimiter, ValidateJoi(Schemas.auth.login), controller.adminLogin);
router.post('/refresh', RefreshLimiter, ValidateJoi(Schemas.auth.refresh), controller.refresh);
// Cerrar sesion. A diferencia de las otras cuatro, esta si pide el access token: hay que saber
// de quien es la sesion. Sube la version de tokens del usuario, asi que el access token y el
// refresh token que ya existian dejan de valer en la siguiente peticion, en este dispositivo
// y en cualquier otro donde tuviera la sesion abierta.
router.post('/logout', VerifyToken, controller.logout);
// Recuperar la contraseña. Son publicas (no hay sesion si se ha olvidado la contraseña) y llevan el
// mismo limite de intentos que el login, para que nadie las use para llenar de correos a otra persona
router.post('/forgot-password', AuthLimiter, ValidateJoi(Schemas.auth.forgotPassword), controller.forgotPassword);
router.post('/reset-password', AuthLimiter, ValidateJoi(Schemas.auth.resetPassword), controller.resetPassword);
export = router;

// Documentacion de Swagger de las rutas.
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
 *       Devuelve el access token (para la cabecera Authorization) y el usuario. El refresh token llega
 *       en la cookie HttpOnly refreshToken (Path=/auth); solo con la cabecera X-Client: mobile (la app)
 *       va en el cuerpo, como refreshToken.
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
 * /auth/google:
 *   post:
 *     tags: [Auth]
 *     summary: Inicia sesion con Google
 *     description: >
 *       Recibe el ID token que Google da a la app y lo comprueba. Si ya hay un usuario con ese email entra
 *       en su cuenta; si no, crea uno con el rol USER. Devuelve lo mismo que /auth/login. Un token falso,
 *       caducado o con el email sin verificar responde 401; sin GOOGLE_CLIENT_ID en el servidor, 503.
 *       Una cuenta creada con Google no tiene contraseña, asi que no puede entrar con /auth/login.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/GoogleLoginInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/LoginOk' }
 *       401: { $ref: '#/components/responses/BadCredentials' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       503:
 *         description: Entrar con Google no está configurado (falta GOOGLE_CLIENT_ID)
 *         content:
 *           application/json:
 *             example: { message: Entrar con Google no está configurado }
 *
 * /auth/keycloak:
 *   post:
 *     tags: [Auth]
 *     summary: Inicia sesion con Keycloak (IAM)
 *     description: >
 *       Recibe el access token que Keycloak da al cliente spotter-app y lo comprueba (firma, emisor, audiencia y
 *       caducidad). Si ya hay un usuario con ese email entra en su cuenta; si no, lo crea. El rol se gestiona en
 *       Keycloak: ADMIN si el token trae ese rol del realm y USER si no. Devuelve lo mismo que /auth/login.
 *       Un token no valido o con el email sin verificar responde 401; sin KEYCLOAK_URL, o si Keycloak no responde, 503.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/KeycloakLoginInput' }
 *     responses:
 *       200: { $ref: '#/components/responses/LoginOk' }
 *       401: { $ref: '#/components/responses/BadCredentials' }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *       503:
 *         description: Keycloak no está configurado o no responde
 *         content:
 *           application/json:
 *             example: { message: El inicio de sesión con Keycloak no está configurado }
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
 *       Se usa cuando el access token ha caducado. Un navegador no manda cuerpo: el refresh token va en
 *       la cookie refreshToken (hay que enviar credenciales). La app, con X-Client: mobile, lo manda en
 *       el cuerpo. Sin refresh token responde 401.
 *       Si el usuario ya no existe, o esta borrado, el refresh token deja de servir y responde 401.
 *     security: []
 *     requestBody:
 *       required: false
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
 *
 * /auth/forgot-password:
 *   post:
 *     tags: [Auth]
 *     summary: Pide un correo para recuperar la contraseña
 *     description: >
 *       Si el email es de un usuario activo, se le envia un correo con un enlace y un codigo de un solo uso que caducan
 *       en 1 hora. Responde 204 exista el email o no, para no revelar que emails estan registrados. Pedir otro correo anula
 *       el anterior. Con limite de intentos por IP, igual que el login. Sin servidor de correo (SMTP_HOST), en desarrollo el
 *       correo se escribe en la consola de la API.
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ForgotPasswordInput' }
 *     responses:
 *       204: { description: Peticion recibida (haya o no una cuenta con ese email) }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 *
 * /auth/reset-password:
 *   post:
 *     tags: [Auth]
 *     summary: Elige una contraseña nueva con el token del correo
 *     description: >
 *       Con el token que llego por correo y una contraseña nueva (8 caracteres o mas). El token se gasta al usarlo. Se cierran
 *       todas las sesiones del usuario, asi que hay que iniciar sesion con la contraseña nueva. Si el token no existe, ya se uso o ha
 *       caducado, responde 400 con code INVALID_RESET_TOKEN (no es un 401, para que los clientes no lo tomen por una sesion caducada).
 *     security: []
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema: { $ref: '#/components/schemas/ResetPasswordInput' }
 *     responses:
 *       204: { description: Contraseña cambiada }
 *       400: { description: El enlace no es valido o ha caducado, content: { application/json: { example: { message: El enlace no es válido o ha caducado, code: INVALID_RESET_TOKEN } } } }
 *       422: { $ref: '#/components/responses/Unprocessable' }
 *       429: { $ref: '#/components/responses/TooManyRequests' }
 */
