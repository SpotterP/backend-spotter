// Quita de una foto los datos que viajan escondidos en el archivo (ubicacion, camara, fecha, textos),
// sin volver a comprimir la imagen. Si el archivo no se puede leer, devuelve null.

const EXIF = Buffer.from('Exif\0\0', 'latin1');

const startsWith = (data: Buffer, text: string) => data.subarray(0, text.length).toString('latin1') === text;

// La orientacion (1 a 8) que guarda el movil dentro del bloque EXIF
const readOrientation = (data: Buffer): number | undefined => {

    const tiff = data.subarray(EXIF.length);

    if (tiff.length < 8) {
        return undefined;
    }

    const little = startsWith(tiff, 'II');
    const read16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
    const first = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);

    if (first + 2 > tiff.length) {
        return undefined;
    }

    for (let index = 0; index < read16(first); index++) {

        const entry = first + 2 + index * 12;

        if (entry + 12 > tiff.length) {
            break;
        }

        if (read16(entry) === 0x0112) {

            const value = read16(entry + 8);

            return value >= 1 && value <= 8 ? value : undefined;
        }
    }

    return undefined;
};

// Un bloque EXIF nuevo que solo dice la orientacion
const orientationSegment = (orientation: number) => Buffer.from([
    0xff, 0xe1, 0x00, 0x22,
    ...EXIF,
    0x4d, 0x4d, 0x00, 0x2a, 0x00, 0x00, 0x00, 0x08,
    0x00, 0x01,
    0x01, 0x12, 0x00, 0x03, 0x00, 0x00, 0x00, 0x01, 0x00, orientation, 0x00, 0x00,
    0x00, 0x00, 0x00, 0x00
]);

// De los bloques de aplicacion solo se quedan los que hacen falta para ver bien los colores
const keepJpegSegment = (marker: number, data: Buffer) => {

    if (marker === 0xfe) {
        return false;
    }

    if (marker < 0xe0 || marker > 0xef) {
        return true;
    }

    return (marker === 0xe0 && startsWith(data, 'JFIF\0'))
        || (marker === 0xe2 && startsWith(data, 'ICC_PROFILE\0'))
        || (marker === 0xee && startsWith(data, 'Adobe'));
};

const stripJpeg = (file: Buffer): Buffer | null => {

    const parts: Buffer[] = [];
    let orientation: number | undefined;
    let hasImage = false;
    let at = 2;

    while (at + 1 < file.length) {

        if (file[at] !== 0xff) {
            return null;
        }

        const marker = file[at + 1];

        // Bytes de relleno entre bloques
        if (marker === 0xff) {
            at++;
            continue;
        }

        // Fin de la imagen: lo que venga detras (miniaturas, videos de las fotos en movimiento) se tira
        if (marker === 0xd9) {
            break;
        }

        if (at + 4 > file.length) {
            return null;
        }

        const length = file.readUInt16BE(at + 2);
        let end = at + 2 + length;

        if (length < 2 || end > file.length) {
            return null;
        }

        const data = file.subarray(at + 4, end);

        if (marker === 0xe1 && data.subarray(0, EXIF.length).equals(EXIF)) {
            orientation = readOrientation(data) ?? orientation;
        }

        // Despues de la cabecera SOS van los pixeles, hasta el siguiente marcador
        if (marker === 0xda) {

            hasImage = true;

            while (end < file.length) {

                const next = file[end + 1];

                if (file[end] === 0xff && next !== undefined && next !== 0x00 && next !== 0xff && (next < 0xd0 || next > 0xd7)) {
                    break;
                }

                end++;
            }
        }

        if (keepJpegSegment(marker, data)) {
            parts.push(file.subarray(at, end));
        }

        at = end;
    }

    if (!hasImage) {
        return null;
    }

    const rotation = orientation && orientation > 1 ? [orientationSegment(orientation)] : [];

    return Buffer.concat([file.subarray(0, 2), ...rotation, ...parts, Buffer.from([0xff, 0xd9])]);
};

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// Los bloques que forman la imagen. Los textos, la fecha y el EXIF no estan, asi que se quitan
const PNG_CHUNKS = new Set(['IHDR', 'PLTE', 'IDAT', 'IEND', 'tRNS', 'gAMA', 'cHRM', 'sRGB', 'iCCP', 'cICP', 'sBIT', 'bKGD', 'pHYs', 'hIST', 'sPLT', 'acTL', 'fcTL', 'fdAT']);

const stripPng = (file: Buffer): Buffer | null => {

    if (!file.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        return null;
    }

    const parts: Buffer[] = [PNG_SIGNATURE];
    let at = PNG_SIGNATURE.length;

    while (at + 12 <= file.length) {

        const end = at + 12 + file.readUInt32BE(at);
        const type = file.toString('latin1', at + 4, at + 8);

        if (end > file.length) {
            return null;
        }

        if (PNG_CHUNKS.has(type)) {
            parts.push(file.subarray(at, end));
        }

        if (type === 'IEND') {
            return Buffer.concat(parts);
        }

        at = end;
    }

    return null;
};

// Los bloques que forman una imagen WebP. El EXIF y el XMP no estan, asi que se quitan
const WEBP_CHUNKS = new Set(['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP']);

const stripWebp = (file: Buffer): Buffer | null => {

    const parts: Buffer[] = [];
    let hasImage = false;
    let at = 12;

    while (at + 8 <= file.length) {

        const type = file.toString('latin1', at, at + 4);
        const length = file.readUInt32LE(at + 4);
        // Los bloques de longitud impar llevan un byte de relleno
        const end = at + 8 + length + (length % 2);

        if (at + 8 + length > file.length) {
            return null;
        }

        if (WEBP_CHUNKS.has(type)) {

            const chunk = Buffer.from(file.subarray(at, end));

            // La cabecera ampliada avisa de que hay EXIF o XMP: se apagan esos avisos
            if (type === 'VP8X' && length > 0) {
                chunk[8] &= ~0x0c;
            }

            parts.push(chunk);
            hasImage ||= type === 'VP8 ' || type === 'VP8L' || type === 'ANMF';
        }

        at = end;
    }

    if (!hasImage) {
        return null;
    }

    const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...parts]);
    const header = Buffer.alloc(8);

    header.write('RIFF', 'latin1');
    header.writeUInt32LE(body.length, 4);

    return Buffer.concat([header, body]);
};

// El tipo de la imagen segun su contenido, que es mas de fiar que el que dice el cliente
export const imageType = (file: Buffer): 'image/jpeg' | 'image/png' | 'image/webp' | null => {

    if (file[0] === 0xff && file[1] === 0xd8 && file[2] === 0xff) {
        return 'image/jpeg';
    }

    if (file.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) {
        return 'image/png';
    }

    return startsWith(file, 'RIFF') && file.toString('latin1', 8, 12) === 'WEBP' ? 'image/webp' : null;
};

const STRIPPERS: Record<string, (file: Buffer) => Buffer | null> = {
    'image/jpeg': stripJpeg,
    'image/png': stripPng,
    'image/webp': stripWebp
};

export const stripMetadata = (file: Buffer, contentType: string): Buffer | null => STRIPPERS[contentType]?.(file) ?? null;

export default stripMetadata;
