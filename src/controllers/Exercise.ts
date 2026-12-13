import { NextFunction, Request, Response } from 'express';
import ExerciseService from '../services/ExerciseService';

// Función para crear un ejercicio nuevo
// Cogemos los datos que nos llegan en el body y se los pasamos al servicio
const createExercise = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.createExercise(req.body);

        // Si se ha creado correctamente devolvemos el ejercicio creado
        // El codigo 201 indica que se ha creado un recurso nuevo
        res.status(201).json({ exercise });
    } catch (error) {
        // Si ocurre algun error lo pasamos al siguiente middleware
        // para que se encargue de gestionarlo
        next(error);
    }
};

// Función para buscar un ejercicio concreto a partir de su ID
// Sube la foto o el GIF de un ejercicio. Solo ADMIN: el catalogo lo escribe el backoffice.
// El archivo se guarda en el servidor de ficheros y en el ejercicio queda solo su direccion.
const uploadMedia = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.setExerciseMedia(req.params.exerciseId, req.file!);

        if (exercise) {
            res.status(201).json({ exercise });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

const readExercise = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {    // Cogemos el ID del ejercicio que viene en los parametros de la URL
    const exerciseId = req.params.exerciseId;

    try {
        // El servicio necesita saber el rol de la sesion: solo un ADMIN ve los ejercicios borrados
        const isAdmin = req.user?.role === 'ADMIN';

        // Buscamos el ejercicio usando el servicio
        const exercise = await ExerciseService.getExerciseById(exerciseId, isAdmin, req.user?.id);

        // Comprobamos si hemos encontrado el ejercicio
        if (exercise) {
            // Si existe devolvemos sus datos
            res.status(200).json({ exercise });
        } else {
            // Si no existe devolvemos un error 404
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        // En caso de error lo pasamos al siguiente middleware
        next(error);
    }
};

// Función para modificar los datos de un ejercicio
const updateExercise = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    // Cogemos el ID del ejercicio de los parametros de la URL
    const exerciseId = req.params.exerciseId;

    try {
        // Pasamos al servicio el ID del ejercicio y los nuevos datos
        const exercise = await ExerciseService.updateExercise(exerciseId, req.body);

        // Comprobamos si se ha encontrado y actualizado el ejercicio
        if (exercise) {
            // Si todo ha ido bien devolvemos el ejercicio actualizado
            res.status(200).json({ exercise });
        } else {
            // Si no existe el ejercicio devolvemos un error 404
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        // Si ocurre algun error lo gestionamos mediante el siguiente middleware
        next(error);
    }
};

// Función para listar ejercicios con paginación y buscador
const listExercises = async (req: Request, res: Response, next: NextFunction) => {
    try {
        // El servicio necesita saber el rol de la sesion: el ADMIN ve todos los ejercicios
        // y cualquier otra sesion solo los activos
        const isAdmin = req.user?.role === 'ADMIN';

        // ValidateQuery ya ha comprobado y convertido los parametros de la URL
        const result = await ExerciseService.listExercises(res.locals.query, isAdmin, req.user?.id);

        // Devolvemos la pagina de ejercicios junto con los datos de paginacion
        res.status(200).json(result);
    } catch (error) {
        next(error);
    }
};

// Función para el borrado lógico: marca el ejercicio como borrado (isDeleted) sin quitarlo de la base de datos
const softDeleteExercise = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.softDeleteExercise(req.params.exerciseId);

        if (exercise) {
            // 204: se ha hecho y no hay nada que devolver
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Función para el borrado definitivo: elimina el ejercicio de la base de datos para siempre
const hardDeleteExercise = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.hardDeleteExercise(req.params.exerciseId);

        if (exercise) {
            res.status(204).send();
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Borrado logico de varios ejercicios a la vez: recibe { ids: [...] } y devuelve cuantos se han borrado
const softDeleteManyExercises = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const deleted = await ExerciseService.softDeleteManyExercises(req.body.ids);
        res.status(200).json({ deleted });
    } catch (error) {
        next(error);
    }
};

// Borrado definitivo de varios ejercicios a la vez: recibe { ids: [...] } y devuelve cuantos se han eliminado
const hardDeleteManyExercises = async (req: Request, res: Response, next: NextFunction) => {
    try {
        const deleted = await ExerciseService.hardDeleteManyExercises(req.body.ids);
        res.status(200).json({ deleted });
    } catch (error) {
        next(error);
    }
};

// Función para recuperar el ejercicio borrado lógicamente (isDeleted vuelve a false)
const restoreExercise = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.restoreExercise(req.params.exerciseId);

        if (exercise) {
            // Devolvemos el ejercicio ya recuperado
            res.status(200).json({ exercise });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Exportamos todas las funciones para poder utilizarlas desde las rutas
// Cambia la imagen de un ejercicio: la nueva sustituye a la anterior, que se borra del servidor
const replaceMedia = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.replaceExerciseMedia(req.params.exerciseId, req.file!);

        if (exercise) {
            res.status(200).json({ exercise });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

// Quita la imagen de un ejercicio: el ejercicio sigue existiendo, sin imagen
const removeMedia = async (req: Request<{ exerciseId: string }>, res: Response, next: NextFunction) => {
    try {
        const exercise = await ExerciseService.removeExerciseMedia(req.params.exerciseId);

        if (exercise) {
            res.status(200).json({ exercise });
        } else {
            res.status(404).json({ message: 'not found' });
        }
    } catch (error) {
        next(error);
    }
};

export default { createExercise, readExercise, uploadMedia, replaceMedia, removeMedia, updateExercise, softDeleteExercise, restoreExercise, hardDeleteExercise, softDeleteManyExercises, hardDeleteManyExercises, listExercises };
