import sharp from 'sharp';
import { config } from '../config/config';
import Exercise, { IExercise } from '../models/Exercise';
import * as StorageService from './StorageService';
import { EXERCISE_STYLE_REFERENCE_JPEG_BASE64 } from '../data/exerciseStyleReference';

type ProviderReply = { data?: Array<{ b64_json?: string }> };

// Genera la imagen del ejercicio: manda la foto de la máquina a Helmcode con un fotograma
// de estilo del catálogo y devuelve un GIF 360x360 (GIF89a) como los del catálogo de la app.
// La foto se valida (presente, imagen, tamaño razonable), se llama a /images/edits, se
// convierte el JPEG de respuesta a GIF, se sube a S3 y se actualiza el ejercicio.
// Devuelve el ejercicio actualizado; 503 si Helmcode no está configurado o falla.

const serviceUnavailable = () => Object.assign(new Error('La generación de imagen no está disponible ahora'), { status: 503 });

const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB, razonable para una foto de máquina

const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/jpg', 'image/png', 'image/webp']);

// Genera una clave única para el GIF del ejercicio
const imageKey = (exerciseId: string): string => `my-exercise-${exerciseId}-${Date.now()}.gif`;

// Llama a Helmcode /images/edits con la foto de la máquina y el fotograma de estilo
const generateImage = async (photoBase64: string, exerciseName: string): Promise<string> => {
    const form = new FormData();
    form.append('model', 'flux-2-klein');
    form.append('prompt', `Anatomical illustration in grays on white background. ${exerciseName} exercise.`);
    form.append('dimensions', '512x512');
    // La foto de la máquina (input image) como multipart file
    form.append('image', new File([new Uint8Array(Buffer.from(photoBase64, 'base64'))], 'maquina.jpg', { type: 'image/jpeg' }));
    // El fotograma de referencia del catálogo de la app (style reference) como multipart file
    form.append('image', new File([new Uint8Array(Buffer.from(EXERCISE_STYLE_REFERENCE_JPEG_BASE64, 'base64'))], 'estilo.jpg', { type: 'image/jpeg' }));
    // Campo adicional esperado por la API de Helmcode
    form.append('b64_json', '');

    let response: Response;
    try {
        response = await fetch(`${config.helmcode.baseUrl}/images/edits`, {
            method: 'POST',
            headers: { Authorization: `Bearer ${config.helmcode.apiKey}` },
            body: form
        });
    } catch {
        throw serviceUnavailable();
    }
    if (!response.ok) throw serviceUnavailable();

    let reply: ProviderReply;
    try {
        reply = (await response.json()) as ProviderReply;
    } catch {
        throw serviceUnavailable();
    }
    const b64 = reply.data?.[0]?.b64_json;
    if (!b64 || typeof b64 !== 'string') throw serviceUnavailable();

    return b64;
};

// Convierte un JPEG base64 a GIF 360x360 (GIF89a) con sharp
const jpegToGif = async (jpegBase64: string): Promise<Buffer> => {
    const jpeg = Buffer.from(jpegBase64, 'base64');
    const gif = await sharp(jpeg)
        .resize(360, 360, { fit: 'cover', position: 'centre' })
        .gif()
        .toBuffer();
    return gif;
};

export const generateExerciseImage = async (
    exerciseId: string,
    userId: string,
    photo: { buffer: Buffer; mimetype: string; originalname: string }
): Promise<IExercise> => {
    // Validar foto
    if (!ALLOWED_IMAGE_TYPES.has(photo.mimetype)) {
        throw Object.assign(new Error('Solo se aceptan imágenes JPEG, PNG, JPG o WebP'), { status: 422 });
    }
    if (photo.buffer.length > MAX_IMAGE_BYTES) {
        throw Object.assign(new Error('La foto no puede pasar de 10 MB'), { status: 422 });
    }

    // Buscar el ejercicio: tiene que existir, ser de este usuario y no estar borrado
    const exercise = await Exercise.findOne({ _id: exerciseId, owner: userId, isDeleted: false });
    if (!exercise) {
        throw Object.assign(new Error('not found'), { status: 404 });
    }

    // Si Helmcode no está configurado, 503
    if (!config.helmcode.apiKey) {
        throw serviceUnavailable();
    }

    // Convertir la foto a base64 para enviarla
    const photoBase64 = photo.buffer.toString('base64');

    // Generar la imagen
    const resultB64 = await generateImage(photoBase64, exercise.name);

    // Convertir JPEG a GIF 360x360
    const gif = await jpegToGif(resultB64);

    // Subir a S3
    const key = imageKey(exerciseId);
    const url = await StorageService.uploadObject(key, gif, 'image/gif');

    // Actualizar el ejercicio
    exercise.mediaUrl = url;
    exercise.mediaType = 'GIF';
    exercise.mediaCustom = true;

    return exercise.save();
};

export default { generateExerciseImage };