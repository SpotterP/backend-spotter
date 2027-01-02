import { HydratedDocument } from 'mongoose';

import BodyMeasurement from '../models/BodyMeasurement';
import BodyWeight from '../models/BodyWeight';
import ReadinessSignal from '../models/ReadinessSignal';
import Friendship from '../models/Friendship';
import HeartRate from '../models/HeartRate';
import Meal from '../models/Meal';
import Supplement from '../models/Supplement';
import User, { freeUsername, IUser, IUserModel } from '../models/User';
import Workout from '../models/Workout';
import WorkoutSession from '../models/WorkoutSession';
import { verifyPassword } from '../utils/password';
import { MEDIA_EXTENSIONS } from './ExerciseService';
import * as StorageService from './StorageService';
import { buildPageInfo, buildSort, escapeRegex, getSkip } from '../utils/pagination';
import SessionPhotoService from './SessionPhotoService';
import ProgressPhotoService from './ProgressPhotoService';
import MusicConnection from '../models/MusicConnection';
import { enqueue } from './PendingDeletionService';
import Logging from '../library/Logging';
import { config } from '../config/config';

// Datos que hacen falta para crear un usuario.
// El nombre, el email y la contraseña son obligatorios; el rol es opcional
// (si no se indica, el modelo asigna USER por defecto).
export type NewUser = Pick<IUser, 'name' | 'email' | 'password'> & { role?: IUser['role'] };

// Datos que se pueden actualizar de un usuario. Todos son opcionales.
export type UpdateUserInput = Partial<Pick<IUser, 'name' | 'email' | 'role' | 'password'>>;

// Funcion que se encarga de crear un usuario en la base de datos
export const createUser = (data: NewUser): Promise<HydratedDocument<IUserModel>> => {

    // Creamos un nuevo usuario usando los datos que hemos recibido.
    // No ciframos aqui la contraseña: el hook pre('save') del modelo se encarga de hacerlo.
    const user = new User(data);

    // Guardamos el usuario en la base de datos y devolvemos el resultado.
    // Si el email ya existe entre los usuarios activos, MongoDB lanza un error 11000.
    return user.save();

};

// Pone nombre de usuario a las cuentas que se crearon antes de que existiera. Se llama al arrancar el servidor
export const fillMissingUsernames = async (): Promise<number> => {

    const users = await User.find({ username: { $exists: false }, isDeleted: false }).select('name');

    for (const user of users) {

        // updateOne y no save: asi un dato antiguo que hoy no pasaria la validacion no lo impide
        await User.updateOne({ _id: user._id }, { username: await freeUsername(user.name) });

    }

    return users.length;

};

// Funcion que busca un usuario por su ID en la base de datos
export const getUserById = (userId: string): Promise<HydratedDocument<IUserModel> | null> => {

    // Buscamos el usuario usando el ID que hemos recibido.
    // Esta ruta es solo para ADMIN, que puede ver tambien los usuarios borrados logicamente
    return User.findById(userId);

};

// Datos del perfil del propio usuario (id, nombre, email y rol). Devuelve null si ya no existe o esta borrado
export const getMe = (userId: string): Promise<HydratedDocument<IUserModel> | null> => {

    // El rol va en la respuesta para que la app no tenga que guardarlo del login ni suponerlo
    return User.findOne({ _id: userId, isDeleted: false }).select('name email username role sex weightKg weightGoalKg calorieGoal weeklyGoal avatarUrl');

};

// El usuario edita su propio perfil: nombre y/o email. El rol no se toca nunca por aqui.
// Si el email ya lo usa otro usuario activo, MongoDB lanza un error 11000 y el ErrorHandler responde 409.
// Devuelve el perfil ya actualizado (con la misma forma que getMe) o null si el usuario ya no existe.
export const updateMe = async (userId: string, data: { name?: string; email?: string; username?: string; weightKg?: number; weightGoalKg?: number | null; calorieGoal?: number; weeklyGoal?: number }): Promise<HydratedDocument<IUserModel> | null> => {

    const user = await User.findOne({ _id: userId, isDeleted: false });

    if (!user) {

        return null;

    }

    // El nombre de usuario ocupado se avisa con su propio mensaje, para no confundirlo con el del email
    if (data.username && (await User.exists({ _id: { $ne: userId }, username: data.username.toLowerCase().trim(), isDeleted: false }))) {

        throw Object.assign(new Error('Ese nombre de usuario ya está cogido'), { status: 409 });

    }

    const { weightGoalKg, ...rest } = data;

    Object.assign(user, rest);

    // Con null se quita el objetivo de peso; si no viene, se deja como estaba
    if (weightGoalKg === null) {

        user.set('weightGoalKg', undefined);

    } else if (weightGoalKg !== undefined) {

        user.weightGoalKg = weightGoalKg;

    }

    await user.save();

    return getMe(userId);

};

// El usuario sube su foto de perfil: se guarda en el servidor de ficheros y su direccion queda en el perfil.
// Si ya tenia una foto, se borra la anterior despues de guardar la nueva, para no dejar archivos que nadie usa.
// Devuelve el perfil ya actualizado (con la misma forma que getMe) o null si el usuario ya no existe.
export const setMyAvatar = async (userId: string, file: { buffer: Buffer; mimetype: string }): Promise<HydratedDocument<IUserModel> | null> => {

    const user = await User.findOne({ _id: userId, isDeleted: false });

    if (!user) {

        return null;

    }

    const anterior = user.avatarUrl;
    const extension = MEDIA_EXTENSIONS[file.mimetype] ?? 'bin';
    // La clave lleva el id y la fecha, para que dos subidas seguidas no se pisen a medias
    const key = `avatar-${userId}-${Date.now()}.${extension}`;

    user.avatarUrl = await StorageService.uploadObject(key, file.buffer, file.mimetype);

    await user.save();

    if (anterior) {

        await StorageService.deleteObject(StorageService.keyFromUrl(anterior));

    }

    return getMe(userId);

};

// El usuario quita su foto de perfil: la borra del servidor de ficheros y deja el perfil sin ella.
// Si no tenia foto no pasa nada. Devuelve false si el usuario ya no existe.
export const removeMyAvatar = async (userId: string): Promise<boolean> => {

    const user = await User.findOne({ _id: userId, isDeleted: false });

    if (!user) {

        return false;

    }

    const anterior = user.avatarUrl;

    user.avatarUrl = null;

    await user.save();

    if (anterior) {

        await StorageService.deleteObject(StorageService.keyFromUrl(anterior));

    }

    return true;

};

// El usuario cambia su propia contraseña. Hay que dar la actual: asi, si alguien se encuentra la
// sesion abierta o roba el token, no puede cambiar la contraseña sin saberla.
// Devuelve null si el usuario ya no existe y 'WRONG_PASSWORD' si la actual no es correcta.
// Al cambiarla sube la version de tokens, asi que todas sus sesiones se cierran, tambien esta:
// hay que volver a iniciar sesion con la contraseña nueva.
export const changePassword = async (userId: string, currentPassword: string, newPassword: string) => {

    // La contraseña tiene select: false en el modelo, asi que hay que pedirla a proposito
    const user = await User.findOne({ _id: userId, isDeleted: false }).select('+password');

    if (!user) {

        return null;

    }

    if (!(await verifyPassword(currentPassword, user.password))) {

        return 'WRONG_PASSWORD' as const;

    }

    // El hook pre('save') del modelo cifra la contraseña nueva
    user.password = newPassword;
    user.tokenVersion = (user.tokenVersion ?? 0) + 1;

    await user.save();

    return user;

};

// Borrado logico: el usuario sigue en la base de datos, pero marcado como borrado.
// Deja de salir en los listados y su email queda libre (indice unico parcial del modelo).
// Subimos tambien la version de tokens: asi los tokens que tuviera dejan de servir para siempre,
// tambien si despues se recupera la cuenta. Al recuperarla hay que volver a iniciar sesion.
// Devuelve null si no existe o ya estaba borrado.
export const softDeleteUser = (userId: string): Promise<HydratedDocument<IUserModel> | null> => {

    return User.findOneAndUpdate({ _id: userId, isDeleted: false }, { isDeleted: true, deletedAt: new Date(), $inc: { tokenVersion: 1 } }, { new: true });

};

// Borrado logico de varios usuarios a la vez. Devuelve cuantos se han borrado.
export const softDeleteManyUsers = async (ids: string[]): Promise<number> => {

    const result = await User.updateMany({ _id: { $in: ids }, isDeleted: false }, { isDeleted: true, deletedAt: new Date(), $inc: { tokenVersion: 1 } });

    return result.modifiedCount;

};

// Cascada: lo que era de un usuario se elimina de verdad. La usan el borrado de la propia cuenta y el
// borrado definitivo de un ADMIN. No hay borrado logico para sus datos porque nadie los va a recuperar,
// y asi no quedan rutinas, comidas, pesos, medidas ni fotos de una cuenta que ya no existe.
// Las amistades se borran en las dos direcciones, asi desaparece tambien de la lista de sus amigos.
// Lo de los demas usuarios no se toca: todas las consultas van filtradas por el dueño.
// avatarUrl es la foto de perfil que tenia, leida antes de que el usuario cambie o desaparezca.
const purgeUserData = async (userId: string, avatarUrl?: string | null): Promise<void> => {

    // Las fotos de sus entrenamientos, antes de borrar los entrenamientos que dicen como se llaman
    await SessionPhotoService.deleteAllPhotos(userId);

    // Sus fotos de progreso: los registros y los archivos del bucket privado
    await ProgressPhotoService.deleteAllPhotos(userId);

    await Promise.all([
        Workout.deleteMany({ owner: userId }),
        WorkoutSession.deleteMany({ user: userId }),
        BodyWeight.deleteMany({ owner: userId }),
        BodyMeasurement.deleteMany({ owner: userId }),
        HeartRate.deleteMany({ owner: userId }),
        ReadinessSignal.deleteMany({ owner: userId }),
        Meal.deleteMany({ user: userId }),
        // Sus tokens de musica se van con la cuenta, si o si
        MusicConnection.deleteMany({ userId }),
        Supplement.deleteMany({ owner: userId }),
        Friendship.deleteMany({ $or: [{ requester: userId }, { recipient: userId }] })
    ]);

    // La foto se borra del servidor de ficheros. Si falla, no se deshace el borrado (la cuenta ya no existe):
    // se apunta como borrado pendiente y se reintenta mas tarde
    if (avatarUrl) {

        let objectName: string;

        try {

            objectName = StorageService.keyFromUrl(avatarUrl);

        } catch (error) {

            // Una avatarUrl ilegible no dice que fichero borrar: no hay nada que apuntar y el borrado sigue
            Logging.error(`No se pudo calcular el fichero de la foto de perfil de la cuenta ${userId}, no se borra: ${error}`);

            return;

        }

        try {

            await StorageService.deleteObject(objectName);

        } catch (error) {

            await enqueue(config.storage.bucket, objectName, error);

        }

    }

};

// Borrado definitivo de varios usuarios a la vez, con todos sus datos y fotos. Devuelve cuantos se han borrado.
// Los ids que no existen no se tocan.
export const hardDeleteManyUsers = async (ids: string[]): Promise<number> => {

    // Se leen antes de borrarlos: hace falta saber quienes existen y cual era su foto de perfil
    const users = await User.find({ _id: { $in: ids } }).select('avatarUrl');

    const result = await User.deleteMany({ _id: { $in: users.map((user) => user._id) } });

    for (const user of users) {

        await purgeUserData(String(user._id), user.avatarUrl);

    }

    return result.deletedCount;

};

// Borrado definitivo: el usuario desaparece de la base de datos para siempre, con todos sus datos y fotos.
// Funciona tambien con usuarios ya borrados logicamente. Devuelve null si no existe.
export const hardDeleteUser = async (userId: string): Promise<HydratedDocument<IUserModel> | null> => {

    // El documento borrado trae todavia la direccion de su foto de perfil
    const user = await User.findByIdAndDelete(userId);

    if (user) {

        await purgeUserData(userId, user.avatarUrl);

    }

    return user;

};

// Funcion que se encarga de actualizar un usuario
export const updateUser = (userId: string, data: UpdateUserInput): Promise<HydratedDocument<IUserModel> | null> => {

    // Buscamos primero el usuario que queremos actualizar.
    // Filtramos isDeleted: false para que un usuario borrado logicamente no se pueda actualizar
    // (devolvera null y el controlador respondera 404).
    return User.findOne({ _id: userId, isDeleted: false }).then(async (user) => {

        // Si no existe ningun usuario con ese ID devolvemos null
        if (!user) {

            return null;

        }

        // Actualizamos los datos del usuario con los nuevos datos recibidos.
        // Usamos save() en lugar de update para que el hook pre('save')
        // vuelva a cifrar la contraseña si ha cambiado.
        Object.assign(user, data);

        // Si el cambio trae contraseña, cerramos las sesiones que tuviera abiertas: subimos la
        // version de tokens y sus access y refresh tokens dejan de valer. Cambiar solo el nombre
        // o el email no cierra nada. Si quien cambia la contraseña es un ADMIN sobre otro usuario,
        // las sesiones que se cierran son las del afectado, no las del admin.
        if (data.password !== undefined) {
            user.tokenVersion = (user.tokenVersion ?? 0) + 1;
        }

        // Guardamos los cambios en la base de datos
        return user.save();

    });

};

// Parametros de un listado: los que llegan ya validados por ValidateQuery
// (sort es la columna por la que ordenar y order el sentido: asc o desc)
export type ListUsersInput = { page: number; limit: number; search?: string; sort?: string; order?: 'asc' | 'desc' };

// Devuelve una pagina de usuarios: solo _id, name e isDeleted.
// Solo lo llama un ADMIN, asi que el filtro no esconde los usuarios borrados logicamente.
// El buscador mira SOLO el nombre y la proyeccion no lleva el email, asi que este listado
// no permite descubrir emails de otros (por eso tampoco hay filtro por rol).
export const listUsers = async ({ page, limit, search, sort, order }: ListUsersInput) => {

    // El ADMIN ve tambien los usuarios borrados, asi que el filtro empieza vacio
    const filter: Record<string, unknown> = {};

    // Buscador: el nombre contiene el texto, sin distinguir mayusculas
    if (search) {
        filter.name = new RegExp(escapeRegex(search), 'i');
    }

    // El nombre no es unico, asi que desempatamos con _id para que el orden sea estable entre paginas
    const [users, total] = await Promise.all([
        // Ordenamos por la columna pedida (por defecto el nombre)
        User.find(filter).select('_id name isDeleted').sort(buildSort(sort, order, 'name')).skip(getSkip(page, limit)).limit(limit).lean(),
        User.countDocuments(filter)
    ]);

    return { users, pagination: buildPageInfo(page, limit, total) };

};

// Recuperar: deshace el borrado logico, o sea isDeleted vuelve a false.
// Devuelve null si no existe o si no estaba borrado.
// Si ya hay otro activo con el mismo nombre/email, MongoDB da error 11000 (409).
export const restoreUser = (userId: string): Promise<HydratedDocument<IUserModel> | null> => {

    return User.findOneAndUpdate({ _id: userId, isDeleted: true }, { isDeleted: false, deletedAt: null }, { new: true });

};

// Exportamos todas las funciones para poder utilizarlas desde el controlador
// Borra la cuenta del propio usuario después de comprobar su contraseña. El usuario se marca como
// borrado (isDeleted + deletedAt) y sube tokenVersion, asi que el token deja de valer de inmediato y
// el login responde 401 porque los usuarios borrados quedan fuera. La cuenta se puede deshacer desde
// la base, pero sus datos no: la cascada que los elimina de verdad la hace el llamador (tarjeta MD-04).
export const deleteMyAccount = async (userId: string, password: string): Promise<void> => {

    const user = await User.findOne({ _id: userId, isDeleted: false }).select('+password');

    if (!user) {

        throw Object.assign(new Error('Not found'), { status: 404 });
    }

    // La contraseña se compara con verifyPassword: nunca a mano, y siempre en tiempo constante
    if (!(await verifyPassword(password, user.password))) {

        throw Object.assign(new Error('La contraseña no es correcta'), { status: 400, code: 'WRONG_PASSWORD' });
    }

    // La aplicacion no puede quedarse sin administradores: si es el ultimo que queda, no se borra.
    // Se cuentan los activos, porque los borrados ya no pueden entrar.
    if (user.role === 'ADMIN' && (await User.countDocuments({ role: 'ADMIN', isDeleted: false })) <= 1) {

        throw Object.assign(new Error('No puedes borrar la única cuenta de administrador'), { status: 409 });
    }

    const foto = user.avatarUrl;

    // La cuenta queda marcada como borrada, y el salto de version de los tokens hace que la sesion
    // abierta en cualquier dispositivo deje de valer en el acto. Ademas se vacian sus datos personales:
    // el email pasa a uno inventado (asi el suyo queda libre para registrarse otra vez) y la contraseña
    // a un valor que nunca coincide con ninguna. Se usa updateOne para saltarse el hook que cifra.
    await User.updateOne(
        { _id: userId, isDeleted: false },
        {
            $set: {
                isDeleted: true,
                deletedAt: new Date(),
                name: 'Usuario borrado',
                email: `borrado-${userId}@borrado.invalid`,
                password: '!',
                avatarUrl: null
            },
            $unset: { weightKg: '', weightGoalKg: '', calorieGoal: '', weeklyGoal: '', passwordResetTokenHash: '', passwordResetExpires: '' },
            $inc: { tokenVersion: 1 }
        }
    );

    // Cascada: lo que era suyo se elimina de verdad, fotos incluidas
    await purgeUserData(userId, foto);

};

export default {

    createUser,

    getUserById,

    getMe,

    updateMe,

    setMyAvatar,

    removeMyAvatar,

    changePassword,

    deleteMyAccount,

    updateUser,

    softDeleteUser,

    restoreUser,

    hardDeleteUser,

    softDeleteManyUsers,

    hardDeleteManyUsers,

    listUsers

};
