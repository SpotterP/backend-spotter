import { CookieOptions, NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { Schemas } from '../middleware/Joi';
import AuthService from '../services/AuthService';

// El refresh token de un navegador viaja en una cookie HttpOnly: JavaScript no puede leerla, así que
// un script malicioso en la página (XSS) no se lo lleva, a diferencia de lo que pasa con localStorage.
// - path /auth: el navegador solo la manda a las rutas de auth, no a cada petición de la API.
// - sameSite strict: no se envía desde otras webs (protege de CSRF).
// - secure en producción: solo por HTTPS (en desarrollo se usa http://localhost).
const REFRESH_COOKIE = 'refreshToken';

const refreshCookieOptions = (): CookieOptions => ({
    httpOnly: true,
    sameSite: 'strict',
    secure: process.env.NODE_ENV === 'production',
    path: '/auth'
});

// La app móvil no tiene cookies: guarda el refresh token ella misma y lo sigue recibiendo y enviando
// en el cuerpo. Se identifica con la cabecera X-Client: mobile. Cualquier otro cliente es un navegador.
const isMobileClient = (req: Request) => req.get('X-Client') === 'mobile';

// Responde con la sesión ({ token, refreshToken, user }): a la app le deja el refresh token en el
// cuerpo y a un navegador se lo quita del cuerpo y lo pone en la cookie.
const sendSession = (req: Request, res: Response, session: { token: string; refreshToken: string; user: unknown }) => {
    if (isMobileClient(req)) {
        return res.status(200).json(session);
    }

    const { refreshToken, ...body } = session;
    // La cookie dura lo mismo que el refresh token: se lee su exp (en segundos) y no se vuelve a configurar
    const exp = (jwt.decode(refreshToken) as { exp?: number } | null)?.exp;
    const maxAge = exp ? Math.max(Math.round((exp * 1000 - Date.now()) / 1000) * 1000, 0) : undefined;

    res.cookie(REFRESH_COOKIE, refreshToken, { ...refreshCookieOptions(), maxAge });

    return res.status(200).json(body);
};

// Función para registrar un usuario nuevo
// Según el contrato, el registro no devuelve token: el frontend lleva al usuario a la página de login
const register = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const user = await AuthService.register(req.body);

        // 201 porque se ha creado un recurso nuevo
        res.status(201).json({ user });
    } catch (error) {
        // Si el email ya existe, el ErrorHandler responde 409
        next(error);
    }
};

// Función para iniciar sesión
const login = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await AuthService.login(req.body.email, req.body.password);

        if (result) {
            // Devolvemos { token, user } y el refresh token en la cookie (o en el cuerpo para la app)
            sendSession(req, res, result);
        } else {
            // 401: no se ha podido identificar al usuario
            res.status(401).json({ message: 'Email o contraseña incorrectos' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para iniciar sesión con Google
const googleLogin = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await AuthService.googleLogin(req.body.idToken);

        if (result === 'NOT_CONFIGURED') {
            // 503: el servidor no tiene el client ID de Google en su .env
            res.status(503).json({ message: 'Entrar con Google no está configurado' });
        } else if (result) {
            // Devolvemos la sesión igual que en el login normal
            sendSession(req, res, result);
        } else {
            res.status(401).json({ message: 'La cuenta de Google no es válida' });
        }
    } catch (error) {
        next(error);
    }
};

const keycloakLogin = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await AuthService.keycloakLogin(req.body.accessToken);

        if (result === 'NOT_CONFIGURED') {
            res.status(503).json({ message: 'El inicio de sesión con Keycloak no está configurado' });
        } else if (result === 'UNAVAILABLE') {
            res.status(503).json({ message: 'El servicio de identidades no responde. Vuelve a probar en unos minutos' });
        } else if (result) {
            sendSession(req, res, result);
        } else {
            res.status(401).json({ message: 'El token de Keycloak no es válido' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para iniciar sesión en el backoffice: solo entra un usuario con rol ADMIN
const adminLogin = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await AuthService.adminLogin(req.body.email, req.body.password);

        if (!result) {
            // 401: no se ha podido identificar al usuario, igual que en /auth/login
            res.status(401).json({ message: 'Email o contraseña incorrectos' });
        } else if (result === 'FORBIDDEN') {
            // 403: sé quién eres, pero no eres administrador.
            // El mensaje es el mismo que devuelve RequireRole, así el frontend muestra uno solo
            res.status(403).json({ message: 'Necesitas el rol ADMIN' });
        } else {
            // Es ADMIN: devolvemos la sesión igual que en el login normal
            sendSession(req, res, result);
        }
    } catch (error) {
        next(error);
    }
};

// Función para pedir un access token nuevo con el refresh token
const refresh = async (req: Request, res: Response, next: NextFunction) => {
    try {
        // Un navegador manda el refresh token en la cookie; la app, en el cuerpo. A la app, sin él,
        // se le responde 422 como siempre (el ErrorHandler convierte el error de Joi)
        if (isMobileClient(req)) {
            await Schemas.auth.refreshMobile.validateAsync(req.body);
        }

        const refreshToken = isMobileClient(req) ? req.body.refreshToken : req.cookies?.[REFRESH_COOKIE];

        if (typeof refreshToken !== 'string' || refreshToken.length === 0) {
            return res.status(401).json({ message: 'Falta el refresh token', code: 'TOKEN_MISSING' });
        }

        const result = await AuthService.refresh(refreshToken);

        // Ojo con el orden: 'REVOKED' es un string, asi que es "verdadero" y hay que mirarlo
        // antes que el caso bueno, o se colaria como una sesion valida con un 200.
        if (result === 'REVOKED') {
            // 401: el usuario cerró sesión después de que se firmara este refresh token.
            // SESSION_REVOKED: renovar no lo arregla, hay que volver a iniciar sesión
            res.status(401).json({ message: 'La sesión ya no es válida', code: 'SESSION_REVOKED' });
        } else if (result) {
            // Devolvemos { token }
            res.status(200).json(result);
        } else {
            res.status(401).json({ message: 'El usuario ya no existe', code: 'SESSION_REVOKED' });
        }
    } catch (error) {
        // Si el refresh token está caducado o no es válido, el ErrorHandler responde 401
        next(error);
    }
};

// Función para cerrar la sesión: el usuario deja de poder usar los tokens que tenía
const logout = async (req: Request, res: Response, next: NextFunction) => {
    // VerifyToken ha dejado el usuario del token en req.user
    const userId = req.user?.id;

    if (!userId) {
        return res.status(401).json({ message: 'Falta el token', code: 'TOKEN_MISSING' });
    }

    try {
        await AuthService.logout(userId);

        // Un navegador deja de tener la cookie. La app no usa cookies: no se le manda nada
        if (!isMobileClient(req)) {
            res.clearCookie(REFRESH_COOKIE, refreshCookieOptions());
        }

        // 204: la sesión está cerrada y no hay nada que devolver
        res.status(204).send();
    } catch (error) {
        next(error);
    }
};

// Recuperar la contraseña, paso 1: pide el correo con el enlace.
// Responde 204 exista el email o no, para no revelar que emails estan registrados
const forgotPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await AuthService.forgotPassword(req.body.email);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
};

// Recuperar la contraseña, paso 2: elige la contraseña nueva con el token del correo
const resetPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const user = await AuthService.resetPassword(req.body.token, req.body.newPassword);

        if (user) {
            res.status(204).send();
        } else {
            // 400: el token no vale (no existe, ya se uso o ha caducado). No se dice cual de las tres.
            // Es un 400 y no un 401: los clientes entienden un 401 como "tu sesion ya no vale"
            res.status(400).json({ message: 'El enlace no es válido o ha caducado', code: 'INVALID_RESET_TOKEN' });
        }
    } catch (error) {
        next(error);
    }
};

export default { register, login, googleLogin, keycloakLogin, adminLogin, refresh, logout, forgotPassword, resetPassword };
