import mongoose, { HydratedDocument } from 'mongoose';
import Exercise, { ExerciseCategory, IExercise } from '../models/Exercise';
import Workout from '../models/Workout';
import * as StorageService from './StorageService';
import { buildPageInfo, buildSort, escapeRegex, getSkip } from '../utils/pagination';

// Datos necesarios para crear un ejercicio.
export type NewExercise = Pick<IExercise, 'name' | 'category'> & Partial<Pick<IExercise, 'nameEn' | 'muscle' | 'equipment' | 'instructions' | 'mediaUrl'>>;

// Datos que se pueden actualizar de un ejercicio
export type UpdateExerciseInput = Partial<Pick<IExercise, 'name' | 'nameEn' | 'category' | 'met'>>;

// Tipo de un documento de ejercicio ya cargado por Mongoose
type ExerciseDocument = HydratedDocument<IExercise>;

// Funcion que se encarga de crear un ejercicio en la base de datos
export const createExercise = (data: NewExercise): Promise<ExerciseDocument> => {

    // Creamos un nuevo ejercicio usando los datos que hemos recibido
    const exercise = new Exercise(data);

    // Guardamos el ejercicio en la base de datos y devolvemos el resultado.
    // Si el nombre ya existe en el catalogo entre los no borrados, MongoDB devuelve
    // el error 11000 (clave duplicada) por el indice unico parcial del modelo.
    return exercise.save();

};

// Quita el indice antiguo, que no dejaba repetir el nombre entre cuentas. Se llama al arrancar el servidor
export const dropOldNameIndex = async (): Promise<boolean> => {

    // Esperamos a que esten creados los indices nuevos
    await Exercise.init();

    const indexes = await Exercise.collection.indexes();

    if (!indexes.some((index) => index.name === 'name_1')) {
        return false;
    }

    await Exercise.collection.dropIndex('name_1');

    return true;

};

// Los ejercicios personales siempre quedan asociados a la cuenta autenticada.
// La imagen del ejercicio del catalogo que se llama igual (en ingles o en español), para que un ejercicio
// propio tenga el mismo GIF que el resto de la app. No mira mayusculas ni acentos. null si no hay ninguno con imagen.
export const findCatalogMedia = async (names: (string | null | undefined)[]): Promise<Pick<IExercise, 'mediaUrl' | 'mediaType'> | null> => {

    const wanted = names.map((name) => name?.trim()).filter((name): name is string => Boolean(name));

    if (wanted.length === 0) return null;

    const match = await Exercise.findOne({
        owner: null,
        isDeleted: false,
        mediaUrl: { $ne: null },
        $or: [{ nameEn: { $in: wanted } }, { name: { $in: wanted } }]
    })
        .collation({ locale: 'es', strength: 1 })
        // Si hay dos parecidos, siempre el mismo (el mas antiguo)
        .sort({ _id: 1 })
        .select('mediaUrl mediaType');

    return match ? { mediaUrl: match.mediaUrl, mediaType: match.mediaType } : null;

};

// Si el ejercicio propio llega sin imagen, se le pone la del ejercicio del catalogo que se llama igual
export const createMyExercise = async (data: NewExercise, ownerId: string): Promise<ExerciseDocument> => {

    const media = data.mediaUrl ? null : await findCatalogMedia([data.nameEn, data.name]);

    return new Exercise({ ...data, ...(media ?? {}), owner: new mongoose.Types.ObjectId(ownerId), source: 'manual' }).save();

};

// Un GIF del catalogo puede estar tambien en ejercicios propios: el archivo solo se borra
// del servidor de ficheros cuando ya no lo usa ningun otro ejercicio
const deleteMediaIfUnused = async (url: string, exerciseId: string): Promise<void> => {

    const inUse = await Exercise.exists({ _id: { $ne: exerciseId }, mediaUrl: url });

    if (!inUse) {

        await StorageService.deleteObject(StorageService.keyFromUrl(url));
    }

};

export const listMyExercises = (ownerId: string) =>
    Exercise.find({ owner: ownerId, isDeleted: false }).sort({ name: 1 });

// Funcion que busca un ejercicio por su ID en la base de datos.
// El ADMIN consulta todos los ejercicios, tambien los que estan borrados logicamente.
// Cualquier otra sesion solo ve los activos: si el ejercicio esta borrado se comporta
// como si no existiera y el controlador responde 404.
export const getExerciseById = (exerciseId: string, isAdmin: boolean, userId?: string): Promise<ExerciseDocument | null> => {

    // Con el rol ADMIN buscamos por ID a secas; el resto exige ademas isDeleted: false
    return isAdmin
        ? Exercise.findById(exerciseId)
        : Exercise.findOne({ _id: exerciseId, isDeleted: false, $or: [{ owner: null }, ...(userId ? [{ owner: userId }] : [])] });

};

// Borrado logico: el ejercicio sigue en la base de datos, pero marcado como borrado.
// Deja de salir en los listados y su nombre queda libre (indice unico parcial del modelo).
// Devuelve null si no existe o ya estaba borrado.
export const softDeleteExercise = (exerciseId: string): Promise<ExerciseDocument | null> => {

    return Exercise.findOneAndUpdate({ _id: exerciseId, isDeleted: false }, { isDeleted: true, deletedAt: new Date() }, { new: true });

};

// Borrado definitivo: el ejercicio desaparece de la base de datos para siempre.
// Tambien se quita de las rutinas que lo usaban, para que no queden ids que apunten a nada.
// Funciona tambien con ejercicios que ya estaban borrados logicamente. Devuelve null si no existe.
export const hardDeleteExercise = async (exerciseId: string): Promise<ExerciseDocument | null> => {

    const exercise = await Exercise.findByIdAndDelete(exerciseId);

    if (exercise) {
        await Workout.updateMany({ 'exercises.exercise': exercise._id }, { $pull: { exercises: { exercise: exercise._id } } });
    }

    return exercise;

};

// Borrado logico de varios ejercicios a la vez. Devuelve cuantos se han borrado
// (los que no existen o ya estaban borrados no cuentan).
export const softDeleteManyExercises = async (ids: string[]): Promise<number> => {

    const result = await Exercise.updateMany({ _id: { $in: ids }, isDeleted: false }, { isDeleted: true, deletedAt: new Date() });

    return result.modifiedCount;

};

// Borrado definitivo de varios ejercicios a la vez. Tambien los quita de las rutinas que los usaban.
export const hardDeleteManyExercises = async (ids: string[]): Promise<number> => {

    const result = await Exercise.deleteMany({ _id: { $in: ids } });

    if (result.deletedCount > 0) {
        await Workout.updateMany({ 'exercises.exercise': { $in: ids } }, { $pull: { exercises: { exercise: { $in: ids } } } });
    }

    return result.deletedCount;

};

// Funcion que se encarga de actualizar un ejercicio
export const updateExercise = (exerciseId: string, data: UpdateExerciseInput): Promise<ExerciseDocument | null> => {

    // Actualizamos el ejercicio filtrando isDeleted: false para que un ejercicio borrado
    // logicamente no se pueda actualizar (devolvera null y el controlador respondera 404).
    // Con new: true devolvemos el documento actualizado.
    return Exercise.findOneAndUpdate({ _id: exerciseId, isDeleted: false }, data, { new: true });

};

// Parametros de un listado: los que llegan ya validados por ValidateQuery
// (sort es la columna por la que ordenar y order el sentido: asc o desc)
export type ListExercisesInput = { page: number; limit: number; search?: string; category?: ExerciseCategory; sort?: string; order?: 'asc' | 'desc' };

// Devuelve una pagina de ejercicios, filtrada por categoria y/o por texto en el nombre (en espanol, ingles o catalan).
// El ADMIN ve todos los ejercicios; cualquier otra sesion solo los activos (isDeleted: false).
export const listExercises = async ({ page, limit, search, category, sort, order }: ListExercisesInput, isAdmin: boolean, userId?: string) => {

    // El ADMIN consulta todo, asi que su filtro empieza vacio; el resto empieza solo con los activos
    const filter: Record<string, unknown> = isAdmin ? {} : {
        isDeleted: false,
        $or: [{ owner: null }, ...(userId ? [{ owner: userId }] : [])]
    };

    // Filtro exacto por categoria, si se ha pedido
    if (category) {
        filter.category = category;
    }

    // Buscador: el texto esta en el nombre en espanol, en ingles o en catalan, sin distinguir mayusculas ('i').
    // Asi el cliente encuentra el ejercicio por el nombre que esta viendo, sea cual sea su idioma
    if (search) {
        const text = new RegExp(escapeRegex(search), 'i');

        filter.$or = [{ name: text }, { nameEn: text }, { nameCa: text }];
    }

    // Pedimos la pagina y el total a la vez, usando el MISMO filtro en las dos consultas
    const [exercises, total] = await Promise.all([
        // Ordenamos por la columna pedida (por defecto el nombre)
        Exercise.find(filter).sort(buildSort(sort, order, 'name')).skip(getSkip(page, limit)).limit(limit),
        Exercise.countDocuments(filter)
    ]);

    return { exercises, pagination: buildPageInfo(page, limit, total) };

};

// Recuperar: deshace el borrado logico, o sea isDeleted vuelve a false.
// Devuelve null si no existe o si no estaba borrado.
// Si ya hay otro activo con el mismo nombre/email, MongoDB da error 11000 (409).
export const restoreExercise = (exerciseId: string): Promise<ExerciseDocument | null> => {

    return Exercise.findOneAndUpdate({ _id: exerciseId, isDeleted: true }, { isDeleted: false, deletedAt: null }, { new: true });

};

// Exportamos todas las funciones para poder utilizarlas desde el controlador
// Extension del archivo segun el tipo, para que la direccion publica diga lo que es
export const MEDIA_EXTENSIONS: Record<string, string> = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp'
};

// Sube la imagen de un ejercicio al servidor de ficheros y deja la direccion en el ejercicio.
// Devuelve null si el ejercicio no existe o esta borrado, y el controlador responde 404.
// La clave lleva el id y la fecha, para que dos subidas del mismo ejercicio no se pisen a medias.
export const setExerciseMedia = async (
    exerciseId: string,
    file: { buffer: Buffer; mimetype: string }
): Promise<HydratedDocument<IExercise> | null> => {

    const exercise = await Exercise.findOne({ _id: exerciseId, isDeleted: false });

    if (!exercise) {

        return null;
    }

    const extension = MEDIA_EXTENSIONS[file.mimetype] ?? 'bin';
    const key = `exercise-${exerciseId}-${Date.now()}.${extension}`;

    exercise.mediaUrl = await StorageService.uploadObject(key, file.buffer, file.mimetype);
    exercise.mediaType = file.mimetype === 'image/gif' ? 'GIF' : 'IMAGE';
    exercise.mediaCustom = true;

    return exercise.save();

};

// Cambia la imagen de un ejercicio: sube la nueva, guarda su direccion y borra del servidor de
// ficheros la anterior, para no dejar archivos que ya nadie usa. Devuelve null si el ejercicio no existe.
export const replaceExerciseMedia = async (
    exerciseId: string,
    file: { buffer: Buffer; mimetype: string }
): Promise<HydratedDocument<IExercise> | null> => {

    const exercise = await Exercise.findOne({ _id: exerciseId, isDeleted: false });

    if (!exercise) {

        return null;
    }

    const anterior = exercise.mediaUrl;
    const extension = MEDIA_EXTENSIONS[file.mimetype] ?? 'bin';
    const key = `exercise-${exerciseId}-${Date.now()}.${extension}`;

    exercise.mediaUrl = await StorageService.uploadObject(key, file.buffer, file.mimetype);
    exercise.mediaType = file.mimetype === 'image/gif' ? 'GIF' : 'IMAGE';
    exercise.mediaCustom = true;

    const guardado = await exercise.save();

    // La vieja se borra despues de guardar la nueva: si algo falla antes, el ejercicio sigue con
    // una imagen que existe, en vez de quedarse sin ninguna
    if (anterior) {

        await deleteMediaIfUnused(anterior, exerciseId);
    }

    return guardado;

};

// Quita la imagen de un ejercicio: la borra del servidor de ficheros y deja el ejercicio sin ella.
// El ejercicio no se toca mas que esos dos campos. Devuelve null si el ejercicio no existe.
export const removeExerciseMedia = async (exerciseId: string): Promise<HydratedDocument<IExercise> | null> => {

    const exercise = await Exercise.findOne({ _id: exerciseId, isDeleted: false });

    if (!exercise) {

        return null;
    }

    const anterior = exercise.mediaUrl;

    exercise.mediaUrl = null;
    exercise.mediaType = null;
    exercise.mediaCustom = true;

    const guardado = await exercise.save();

    if (anterior) {

        await deleteMediaIfUnused(anterior, exerciseId);
    }

    return guardado;

};

export default {

    createExercise,

    createMyExercise,

    findCatalogMedia,

    listMyExercises,

    setExerciseMedia,

    replaceExerciseMedia,

    removeExerciseMedia,

    getExerciseById,

    updateExercise,

    softDeleteExercise,

    restoreExercise,

    hardDeleteExercise,

    softDeleteManyExercises,

    hardDeleteManyExercises,

    listExercises

};
