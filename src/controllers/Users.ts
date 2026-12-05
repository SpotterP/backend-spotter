import { NextFunction, Request, Response } from 'express';
import ExportService from '../services/ExportService';
import ImportService from '../services/ImportService';
import UserService from '../services/UserService';

// Devuelve los datos básicos de los usuarios (id y nombre) con paginación y buscador,
// para que el backoffice pueda mostrarlos. Solo ADMIN (lo exige la ruta), así que la vista
// incluye también los usuarios borrados lógicamente.
const listUsers = async (req: Request, res: Response, next: NextFunction) => {
    try {
        // ValidateQuery ya ha comprobado y convertido los parametros de la URL
        const result = await UserService.listUsers(res.locals.query);

        // Devolvemos { users, pagination }
        res.status(200).json(result);
    } catch (error) {
        // El middleware de errores de Express se encarga de responder ante fallos.
        next(error);
    }
};

// Función para crear un usuario nuevo
// El rol es opcional: si no se envía, el modelo asigna USER por defecto
const createUser = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const user = await UserService.createUser(req.body);

        // Si se ha creado correctamente devolvemos el usuario creado
        // El codigo 201 indica que se ha creado un recurso nuevo
        res.status(201).json({ user });
    } catch (error) {
        // Si ocurre algun error lo pasamos al siguiente middleware
        // para que se encargue de gestionarlo
        next(error);
    }
};

// Función para ver el perfil del usuario de la sesión (GET /users/me)
// El id sale del token (req.user), no de la URL, asi que cada usuario solo ve el suyo
// Descarga todo lo que la app sabe del usuario en un archivo, para que se lo pueda llevar
const exportMyData = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const data = await ExportService.exportMyData(req.user!.id);

        // El CSV lleva solo los entrenamientos, una fila por serie; el JSON lleva todo
        if (res.locals.query?.format === 'csv') {

            res.setHeader('Content-Disposition', 'attachment; filename="spotter-datos.csv"');
            res.type('text/csv');

            res.status(200).send(ExportService.sessionsToCsv(data.sessions));

            return;
        }

        // Se descarga como archivo, no se abre en el navegador
        res.setHeader('Content-Disposition', 'attachment; filename="spotter-datos.json"');
        res.status(200).json(data);
    } catch (error) {
        next(error);
    }
};

// Guarda en la cuenta del usuario lo que trae el archivo del export (POST /users/me/import)
const importMyData = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await ImportService.importMyData(req.body, req.user!.id);

        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

const readMe = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const user = await UserService.getMe(req.user!.id);

        if (user) {
            // Devolvemos _id, name, email y role
            res.status(200).json({ user });
        } else {
            // El usuario del token ya no existe (por ejemplo, lo han borrado)
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para que el usuario edite su propio perfil (PUT /users/me): nombre y/o email.
// El id sale del token, asi que solo se puede editar el perfil propio
const updateMe = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const user = await UserService.updateMe(req.user!.id, req.body);

        if (user) {
            res.status(200).json({ user });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        // Si el email ya existe, el ErrorHandler responde 409
        next(error);
    }
};

// Función para que el usuario suba su foto de perfil (PUT /users/me/avatar).
// El middleware de subida ya ha comprobado el archivo: llega en req.file
const uploadMyAvatar = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const user = await UserService.setMyAvatar(req.user!.id, req.file!);

        if (user) {
            res.status(200).json({ user });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para que el usuario quite su foto de perfil (DELETE /users/me/avatar). Responde 204 sin cuerpo
const removeMyAvatar = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const found = await UserService.removeMyAvatar(req.user!.id);

        if (found) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para que el usuario cambie su propia contraseña (PUT /users/me/password)
const changeMyPassword = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const result = await UserService.changePassword(req.user!.id, req.body.currentPassword, req.body.newPassword);

        if (result === null) {
            res.status(404).json({ message: 'not found' });
        } else if (result === 'WRONG_PASSWORD') {
            // Es un 400 y no un 401: los clientes entienden un 401 como "tu sesion ya no vale" y cerrarian la sesion
            res.status(400).json({ message: 'La contraseña actual no es correcta', code: 'WRONG_PASSWORD' });
        } else {
            // 204: se ha cambiado y no hay nada que devolver
            res.status(204).send();
        }
    } catch (error) {
        next(error);
    }
};

// Función para buscar un usuario concreto a partir de su ID
// El modelo quita la contraseña en el toJSON, asi que la respuesta nunca la lleva
const readUser = async (req: Request<{ userId: string }>, res: Response, next: NextFunction) => {
    // Cogemos el ID del usuario que viene en los parametros de la URL
    const userId = req.params.userId;

    try {
        // Buscamos el usuario usando el servicio
        const user = await UserService.getUserById(userId);

        // Comprobamos si hemos encontrado el usuario
        if (user) {
            // Si existe devolvemos sus datos
            res.status(200).json({ user });
        } else {
            // Si no existe devolvemos un error 404
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        // En caso de error lo pasamos al siguiente middleware
        next(error);
    }
};

// Función para modificar los datos de un usuario
const updateUser = async (req: Request<{ userId: string }>, res: Response, next: NextFunction) => {
    // Cogemos el ID del usuario de los parametros de la URL
    const userId = req.params.userId;

    try {
        // Pasamos al servicio el ID del usuario y los nuevos datos
        const user = await UserService.updateUser(userId, req.body);

        // Comprobamos si se ha encontrado y actualizado el usuario
        if (user) {
            // Si todo ha ido bien devolvemos el usuario actualizado
            res.status(200).json({ user });
        } else {
            // Si no existe el usuario devolvemos un error 404
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        // Si ocurre algun error lo gestionamos mediante el siguiente middleware
        next(error);
    }
};

// Función para el borrado lógico: marca al usuario como borrado (isDeleted) sin quitarlo de la base de datos
const softDeleteUser = async (req: Request<{ userId: string }>, res: Response, next: NextFunction) => {
    // Un admin no puede borrarse a si mismo: se quedaria sin acceso al backoffice
    if (req.user?.id === req.params.userId) {
        return res.status(403).json({ message: 'No puedes borrarte a ti mismo' });
    }

    try {
        const user = await UserService.softDeleteUser(req.params.userId);

        if (user) {
            // 204: se ha hecho y no hay nada que devolver
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para el borrado definitivo: elimina al usuario de la base de datos para siempre
const hardDeleteUser = async (req: Request<{ userId: string }>, res: Response, next: NextFunction) => {
    if (req.user?.id === req.params.userId) {
        return res.status(403).json({ message: 'No puedes borrarte a ti mismo' });
    }

    try {
        const user = await UserService.hardDeleteUser(req.params.userId);

        if (user) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Borrado logico de varios usuarios a la vez: recibe { ids: [...] } y devuelve cuantos se han borrado
const softDeleteManyUsers = async (req: Request, res: Response, next: NextFunction) => {
    // Un admin no puede borrarse a si mismo: se quedaria sin acceso al backoffice
    if (req.user && req.body.ids.includes(req.user.id)) {
        return res.status(403).json({ message: 'No puedes borrarte a ti mismo' });
    }

    try {
        const deleted = await UserService.softDeleteManyUsers(req.body.ids);
        res.status(200).json({ deleted });
    } catch (error) {
        next(error);
    }
};

// Borrado definitivo de varios usuarios a la vez: recibe { ids: [...] } y devuelve cuantos se han eliminado
const hardDeleteManyUsers = async (req: Request, res: Response, next: NextFunction) => {
    // Un admin no puede borrarse a si mismo: se quedaria sin acceso al backoffice
    if (req.user && req.body.ids.includes(req.user.id)) {
        return res.status(403).json({ message: 'No puedes borrarte a ti mismo' });
    }

    try {
        const deleted = await UserService.hardDeleteManyUsers(req.body.ids);
        res.status(200).json({ deleted });
    } catch (error) {
        next(error);
    }
};

// Función para recuperar el usuario borrado lógicamente (isDeleted vuelve a false)
const restoreUser = async (req: Request<{ userId: string }>, res: Response, next: NextFunction) => {
    try {
        const user = await UserService.restoreUser(req.params.userId);

        if (user) {
            // Devolvemos el usuario ya recuperado
            res.status(200).json({ user });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Exportamos todas las funciones para poder utilizarlas desde las rutas
// Borra la cuenta del usuario de la sesión. Pide la contraseña actual como confirmación
const deleteMyAccount = async (req: Request, res: Response, next: NextFunction) => {
    try {
        await UserService.deleteMyAccount(req.user!.id, req.body.password);

        res.status(204).send();
    } catch (error) {
        next(error);
    }
};

export default { listUsers, readMe, exportMyData, importMyData, deleteMyAccount, updateMe, uploadMyAvatar, removeMyAvatar, changeMyPassword, createUser, readUser, updateUser, softDeleteUser, restoreUser, hardDeleteUser, softDeleteManyUsers, hardDeleteManyUsers };
