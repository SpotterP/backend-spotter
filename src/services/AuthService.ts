import { createHash, randomBytes } from 'node:crypto';

import { OAuth2Client } from 'google-auth-library';
import jwt from 'jsonwebtoken';
import { HydratedDocument } from 'mongoose';
import { config } from '../config/config';
import User, { IUser, IUserModel } from '../models/User';
import type { AccessTokenPayload, RefreshTokenPayload } from '../types/auth';
import Logging from '../library/Logging';
import { KeycloakUnavailableError, verifyKeycloakToken } from '../utils/keycloak';
import { verifyPassword } from '../utils/password';
import { sendMail } from './MailService';

// Firma el access token: el que se envia en cada peticion en la cabecera Authorization.
// Dura poco (JWT_EXPIRES_IN, 15 minutos por defecto) para que, si alguien lo roba, le sirva poco tiempo.
// jwt.sign añade solo el claim exp a partir de expiresIn.
// Lleva la version de tokens del usuario: al cerrar sesion sube esa version y este token deja
// de valer en la siguiente peticion, sin esperar a que caduque.
export const signAccessToken = (user: IUserModel) => {
    const payload: AccessTokenPayload = { sub: String(user._id), role: user.role, tokenVersion: user.tokenVersion ?? 0 };

    return jwt.sign(payload, config.jwt.secret, { expiresIn: config.jwt.expiresIn });
};

// Firma el refresh token: solo sirve para pedir un access token nuevo en POST /auth/refresh.
// Dura mas (JWT_REFRESH_EXPIRES_IN, 7 dias por defecto) y se firma con otro secreto, asi que
// no se puede usar como access token. Tambien lleva la version de tokens: cerrar sesion lo corta.
export const signRefreshToken = (user: IUserModel) => {
    const payload: RefreshTokenPayload = { sub: String(user._id), tokenVersion: user.tokenVersion ?? 0 };

    return jwt.sign(payload, config.jwt.refreshSecret, { expiresIn: config.jwt.refreshExpiresIn });
};

// Registra un usuario nuevo. Siempre se crea con el rol user (el valor por defecto del modelo).
// Si el email ya existe, MongoDB lanza un error 11000 y el ErrorHandler responde 409.
export const register = (data: Pick<IUser, 'name' | 'email' | 'password'>) => {
    const user = new User({ name: data.name, email: data.email, password: data.password });

    return user.save();
};

// Comprueba el email y la contraseña. Si son correctos devuelve los dos tokens y el usuario;
// si no, devuelve null y el controlador responde 401.
// Los usuarios borrados logicamente no pueden entrar: se buscan como si no existieran.
export const login = async (email: string, password: string) => {
    // La contraseña tiene select: false en el modelo, asi que hay que pedirla a proposito
    const user = await User.findOne({ email: email.toLowerCase(), isDeleted: false }).select('+password');

    // Si el email no existe o la contraseña no coincide, devolvemos lo mismo (null).
    // Asi el que llama no puede saber que emails estan registrados, ni cuales estan borrados.
    if (!user || !(await verifyPassword(password, user.password))) {
        return null;
    }

    return {
        token: signAccessToken(user),
        refreshToken: signRefreshToken(user),
        // toJSON() quita la contraseña del usuario antes de devolverlo
        user: user.toJSON()
    };
};

// Entrar con Google. Recibe el ID token que le da Google a la app y lo comprueba con la libreria de Google
// (firma, caducidad y que sea para nuestro client ID). Devuelve la misma sesion que login().
// y 'NOT_CONFIGURED' si falta GOOGLE_CLIENT_ID en el .env (503).
// Si ya hay un usuario con ese email, se entra en su cuenta; si no, se crea uno con el rol USER.
export const googleLogin = async (idToken: string) => {
    const clientId = config.google.clientId;

    if (!clientId) {
        return 'NOT_CONFIGURED' as const;
    }

    let payload;

    try {
        const ticket = await new OAuth2Client(clientId).verifyIdToken({ idToken, audience: clientId });
        payload = ticket.getPayload();
    } catch {
        // Token falso, mal firmado, caducado o de otra aplicacion
        return null;
    }

    // Sin email verificado no sabemos que sea de quien dice: no se crea ni se entra en nada
    if (!payload?.email || !payload.email_verified) {
        return null;
    }

    const email = payload.email.toLowerCase();
    let user = await User.findOne({ email, isDeleted: false });

    if (!user) {
        // Una cuenta de Google no tiene contraseña. El modelo la exige, asi que se guarda una aleatoria
        // que nadie conoce: con /auth/login no se puede entrar nunca. El rol es USER (el valor por defecto)
        user = await User.create({ name: payload.name || email.split('@')[0], email, password: randomBytes(32).toString('hex') });
    }

    return {
        token: signAccessToken(user),
        refreshToken: signRefreshToken(user),
        user: user.toJSON()
    };
};

// y 'UNAVAILABLE' si Keycloak no contesta (503).
export const keycloakLogin = async (accessToken: string) => {
    const { issuer, clientId } = config.keycloak;

    if (!issuer) {
        return 'NOT_CONFIGURED' as const;
    }

    let claims;

    try {
        claims = await verifyKeycloakToken(accessToken, issuer, clientId);
    } catch (error) {
        if (error instanceof KeycloakUnavailableError) {
            Logging.error(error.message);

            return 'UNAVAILABLE' as const;
        }

        throw error;
    }

    if (!claims?.email || claims.email_verified !== true) {
        return null;
    }

    const email = claims.email.toLowerCase();
    const role: IUser['role'] = claims.realm_access?.roles?.includes('ADMIN') ? 'ADMIN' : 'USER';
    let user = await User.findOne({ email, isDeleted: false });

    if (!user) {
        // Como con Google: la contraseña es aleatoria y nadie la conoce
        user = await User.create({ name: claims.name || email.split('@')[0], email, role, password: randomBytes(32).toString('hex') });
    } else if (user.role !== role) {
        // Al cambiar de rol se cierran las sesiones que hubiera: el token lleva el rol dentro, y uno de ADMIN
        // no puede seguir valiendo despues de quitarlo en Keycloak
        user.tokenVersion = (user.tokenVersion ?? 0) + 1;

        if (role === 'ADMIN') {
            // El registro no verifica emails: cualquiera pudo crear antes esta cuenta y saber su contraseña.
            // Antes de hacerla ADMIN se cambia la contraseña
            user.password = randomBytes(32).toString('hex');
            user.passwordResetTokenHash = undefined;
            user.passwordResetExpires = undefined;
        }

        user.role = role;
        await user.save();
    }

    return {
        token: signAccessToken(user),
        refreshToken: signRefreshToken(user),
        user: user.toJSON()
    };
};

// Login del backoffice: el mismo email y la misma contraseña que /auth/login, pero solo entra un ADMIN.
// Reutiliza login() para no repetir la comprobacion de las credenciales y despues mira el rol.
// Devuelve null si las credenciales no son correctas, 'FORBIDDEN' si son correctas pero el usuario
// no es ADMIN, y la sesion ({ token, refreshToken, user }) si es ADMIN.
export const adminLogin = async (email: string, password: string) => {
    const session = await login(email, password);

    if (!session) {
        return null;
    }

    // El rol se lee del usuario que acabamos de cargar de la base de datos, no de lo que manda el cliente
    if (session.user.role !== 'ADMIN') {
        return 'FORBIDDEN' as const;
    }

    return session;
};

// Recibe un refresh token y, si es valido, devuelve un access token nuevo.
// Si el token esta caducado o mal firmado, jwt.verify lanza un error y el ErrorHandler responde 401.
// Si el usuario ya no existe, o esta borrado logicamente, devuelve null y el controlador responde 401.
// Si el usuario cerro sesion despues de firmarlo, devuelve 'REVOKED' y tambien responde 401.
export const refresh = async (refreshToken: string) => {
    const payload = jwt.verify(refreshToken, config.jwt.refreshSecret) as RefreshTokenPayload;

    // Volvemos a leer el usuario de la base de datos: asi el token nuevo lleva su rol actual.
    // Exigimos isDeleted: false para que borrar un usuario le corte tambien la renovacion.
    const user = await User.findOne({ _id: payload.sub, isDeleted: false });

    if (!user) {
        return null;
    }

    // La version del token tiene que ser la del usuario: si cerro sesion, ya no lo es.
    // Los tokens firmados antes de existir este campo no lo llevan y cuentan como version 0.
    if ((payload.tokenVersion ?? 0) !== (user.tokenVersion ?? 0)) {
        return 'REVOKED' as const;
    }

    return { token: signAccessToken(user) };
};

// Cierra la sesion del usuario: sube su version de tokens, asi el access token y el refresh token
// que ya existian dejan de valer en la siguiente peticion. Eso incluye los de otros dispositivos:
// cerrar sesion en uno cierra la sesion en todos. Devuelve null si el usuario ya no existe.
export const logout = (userId: string): Promise<HydratedDocument<IUserModel> | null> => {

    return User.findOneAndUpdate({ _id: userId, isDeleted: false }, { $inc: { tokenVersion: 1 } }, { new: true });

};

// Cuanto dura el enlace de recuperar la contraseña
const RESET_TOKEN_MINUTES = 60;

// De un token solo se guarda su hash: si alguien lee la base de datos no puede usarlo.
// No hace falta un hash lento como el de las contraseñas: el token es aleatorio y largo
const hashToken = (token: string) => createHash('sha256').update(token).digest('hex');

// Recuperar la contraseña, paso 1: crea un token de un solo uso y lo envia por correo.
// Si el email no es de ningun usuario activo no hace nada, y quien llama no puede saberlo (el
// controlador responde igual): asi nadie descubre que emails estan registrados.
// El correo no se espera: un fallo del servidor de correo no se nota desde fuera, y la respuesta
// tarda parecido exista el email o no.
// Pedir otro enlace anula el anterior (solo hay uno activo por usuario).
export const forgotPassword = async (email: string): Promise<void> => {
    const user = await User.findOne({ email: email.toLowerCase(), isDeleted: false });

    if (!user) {
        return;
    }

    const token = randomBytes(32).toString('hex');

    user.passwordResetTokenHash = hashToken(token);
    user.passwordResetExpires = new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000);
    await user.save();

    const link = `${config.mail.webUrl}/restablecer?token=${token}`;

    void sendMail({
        to: user.email,
        subject: 'Restablece tu contraseña de Spotter',
        text: [
            `Hola ${user.name},`,
            '',
            `Has pedido restablecer tu contraseña de Spotter. Abre este enlace en los próximos ${RESET_TOKEN_MINUTES} minutos:`,
            '',
            link,
            '',
            'Si lo haces desde la app, copia este código y pégalo en "Restablecer contraseña":',
            '',
            token,
            '',
            'Si no has sido tú, ignora este correo: tu contraseña no cambia.'
        ].join('\n')
    }).catch((error) => Logging.error(error));
};

// Recuperar la contraseña, paso 2: con el token del correo se elige una contraseña nueva.
// Devuelve null si el token no existe, ya se uso o ha caducado (el controlador responde 400).
// El token se gasta al usarlo, y se cierran todas las sesiones del usuario (sube la version de
// tokens): si alguien habia entrado con la contraseña vieja, queda fuera.
export const resetPassword = async (token: string, newPassword: string): Promise<HydratedDocument<IUserModel> | null> => {
    const user = await User.findOne({
        passwordResetTokenHash: hashToken(token),
        passwordResetExpires: { $gt: new Date() },
        isDeleted: false
    });

    if (!user) {
        return null;
    }

    // El hook pre('save') del modelo cifra la contraseña nueva
    user.password = newPassword;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;
    user.passwordResetTokenHash = undefined;
    user.passwordResetExpires = undefined;

    return user.save();
};

export default { register, login, googleLogin, keycloakLogin, adminLogin, refresh, logout, forgotPassword, resetPassword };
