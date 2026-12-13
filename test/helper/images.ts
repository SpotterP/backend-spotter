// Imagenes pequeñas pero bien formadas, para los tests que suben fotos. El tamaño es el del archivo entero

export const jpeg = (size = 1024, fill = 1) => {
    const start = Buffer.from([0xff, 0xd8, 0xff, 0xda, 0x00, 0x02]);

    return Buffer.concat([start, Buffer.alloc(size - start.length - 2, fill), Buffer.from([0xff, 0xd9])]);
};

export const pngChunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4);

    length.writeUInt32BE(data.length);

    return Buffer.concat([length, Buffer.from(type, 'latin1'), data, Buffer.alloc(4)]);
};

export const PNG_START = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

export const png = (size = 1024, fill = 2) =>
    // La firma y los tres bloques ocupan 44 bytes sin los datos
    Buffer.concat([PNG_START, pngChunk('IHDR', Buffer.alloc(0)), pngChunk('IDAT', Buffer.alloc(size - 44, fill)), pngChunk('IEND', Buffer.alloc(0))]);
