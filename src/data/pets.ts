// Catálogo de mascotas: las especies que ofrece la API. Es estático (vive en el código, no en la
// base de datos): cada especie lleva un id estable (lo que se guarda en el usuario), un nombre en
// español y un estilo. El dibujo de cada mascota queda en la app y la web; aquí solo van los datos.

// Los dos estilos del catálogo: una especie es masculina o mono
export const PET_STYLES = ['masculino', 'mono'] as const;
export type PetStyle = (typeof PET_STYLES)[number];

// Una especie del catálogo
export interface PetSpecies {
    // Id estable: lo que se guarda en el campo petSpecies del usuario
    id: string;

    // Nombre en español, el que se ve en la app
    name: string;

    // Estilo de la especie: masculino o mono
    style: PetStyle;
}

// Las especies del catálogo. El orden de la lista es el orden en que se sirven
export const PET_SPECIES: PetSpecies[] = [
    // Las tres originales de la app, con el mismo id que su dibujo
    { id: 'osi', name: 'Osi', style: 'masculino' },
    { id: 'zori', name: 'Zori', style: 'mono' },
    { id: 'michi', name: 'Michi', style: 'mono' },
    { id: 'dragon', name: 'Dragón', style: 'masculino' },
    { id: 'panda', name: 'Panda', style: 'mono' },
    { id: 'perro', name: 'Perro', style: 'masculino' },
    { id: 'gato', name: 'Gato', style: 'mono' },
    { id: 'tigre', name: 'Tigre', style: 'masculino' },
    { id: 'zorro', name: 'Zorro', style: 'mono' },
    { id: 'lobo', name: 'Lobo', style: 'masculino' },
    { id: 'conejo', name: 'Conejo', style: 'mono' },
    { id: 'tiburon', name: 'Tiburón', style: 'masculino' },
    { id: 'buho', name: 'Búho', style: 'mono' },
    { id: 'pinguino', name: 'Pingüino', style: 'mono' },
    { id: 'unicornio', name: 'Unicornio', style: 'mono' },
    { id: 'koala', name: 'Koala', style: 'mono' },
    // Las 16 especies nuevas del artboard (mismo id, nombre y estilo que el dibujo de la app y la web)
    { id: 'leon', name: 'León', style: 'masculino' },
    { id: 'elefante', name: 'Elefante', style: 'masculino' },
    { id: 'jirafa', name: 'Jirafa', style: 'mono' },
    { id: 'mono', name: 'Mono', style: 'masculino' },
    { id: 'rana', name: 'Rana', style: 'mono' },
    { id: 'tortuga', name: 'Tortuga', style: 'masculino' },
    { id: 'ballena', name: 'Ballena', style: 'masculino' },
    { id: 'delfin', name: 'Delfín', style: 'mono' },
    { id: 'pulpo', name: 'Pulpo', style: 'masculino' },
    { id: 'abeja', name: 'Abeja', style: 'mono' },
    { id: 'mariposa', name: 'Mariposa', style: 'mono' },
    { id: 'dinosaurio', name: 'Dinosaurio', style: 'masculino' },
    { id: 'hipopotamo', name: 'Hipopótamo', style: 'masculino' },
    { id: 'canguro', name: 'Canguro', style: 'mono' },
    { id: 'erizo', name: 'Erizo', style: 'masculino' },
    { id: 'mapache', name: 'Mapache', style: 'mono' }
];

// Los ids que se pueden guardar en un usuario (los usan el modelo y la validación Joi)
export const PET_SPECIES_IDS: string[] = PET_SPECIES.map((species) => species.id);

// Busca una especie por su id. Devuelve undefined si no existe en el catálogo
export const findPetSpecies = (id: string): PetSpecies | undefined => PET_SPECIES.find((species) => species.id === id);