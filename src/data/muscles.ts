import { ExerciseCategory } from '../models/Exercise';

// Catálogo estático de músculos organizado en tres niveles: grupo muscular (categoría de ejercicio),
// parte del grupo (por ejemplo, bíceps o tríceps en brazos) y subparte o componente concreto
// (por ejemplo, braquial cabeza larga o braquial cabeza corta).

// Un componente concreto dentro de una parte muscular: su id es lo que se guarda en la serie
export interface MuscleSubpart {
    // Id estable en minúsculas con guiones
    id: string;

    // Nombre en español que ven la app y la web
    name: string;

    // Id de la parte muscular a la que pertenece
    part: string;

    // Grupo muscular general al que pertenece
    group: ExerciseCategory;
}

// Una parte dentro de un grupo muscular, con sus componentes
export interface MusclePart {
    // Id estable en minúsculas con guiones
    id: string;

    // Nombre en español de la parte muscular
    name: string;

    // Grupo muscular al que pertenece
    group: ExerciseCategory;

    // Componentes o cabezas que forman esta parte
    subparts: MuscleSubpart[];
}

// Un grupo muscular principal del catálogo (coincide con las 7 categorías de ejercicio)
export interface MuscleGroup {
    // Categoría de ejercicio del grupo
    id: ExerciseCategory;

    // Nombre en español del grupo muscular
    name: string;

    // Partes que componen el grupo
    parts: MusclePart[];
}

// Construye un grupo rellenando en cada parte y subparte las referencias a su parte y a su grupo
const buildGroup = (
    id: ExerciseCategory,
    name: string,
    parts: { id: string; name: string; subparts: { id: string; name: string }[] }[]
): MuscleGroup => ({
    id,
    name,
    parts: parts.map((part) => ({
        id: part.id,
        name: part.name,
        group: id,
        subparts: part.subparts.map((subpart) => ({
            id: subpart.id,
            name: subpart.name,
            part: part.id,
            group: id
        }))
    }))
});

// Jerarquía completa de los 7 grupos musculares en el mismo orden que EXERCISE_CATEGORIES
export const MUSCLE_CATALOG: MuscleGroup[] = [
    buildGroup('CHEST', 'Pecho', [
        {
            id: 'pectoral-mayor',
            name: 'Pectoral mayor',
            subparts: [
                { id: 'pectoral-superior', name: 'Pectoral superior' },
                { id: 'pectoral-medio', name: 'Pectoral medio' },
                { id: 'pectoral-inferior', name: 'Pectoral inferior' }
            ]
        },
        {
            id: 'pectoral-menor',
            name: 'Pectoral menor y serrato',
            subparts: [
                { id: 'pectoral-menor-interno', name: 'Pectoral menor' },
                { id: 'serrato-anterior', name: 'Serrato anterior' }
            ]
        }
    ]),
    buildGroup('BACK', 'Espalda', [
        {
            id: 'dorsal',
            name: 'Dorsal',
            subparts: [
                { id: 'dorsal-ancho', name: 'Dorsal ancho' },
                { id: 'redondo-mayor', name: 'Redondo mayor' }
            ]
        },
        {
            id: 'trapecio',
            name: 'Trapecio',
            subparts: [
                { id: 'trapecio-superior', name: 'Trapecio superior' },
                { id: 'trapecio-medio', name: 'Trapecio medio' },
                { id: 'trapecio-inferior', name: 'Trapecio inferior' }
            ]
        },
        {
            id: 'romboides',
            name: 'Romboides',
            subparts: [
                { id: 'romboides-mayor', name: 'Romboides mayor' },
                { id: 'romboides-menor', name: 'Romboides menor' }
            ]
        },
        {
            id: 'lumbares',
            name: 'Lumbares',
            subparts: [
                { id: 'erector-espinal', name: 'Erector espinal' },
                { id: 'cuadrado-lumbar', name: 'Cuadrado lumbar' }
            ]
        }
    ]),
    buildGroup('LEGS', 'Piernas', [
        {
            id: 'cuadriceps',
            name: 'Cuádriceps',
            subparts: [
                { id: 'recto-femoral', name: 'Recto femoral' },
                { id: 'vasto-lateral', name: 'Vasto lateral' },
                { id: 'vasto-medial', name: 'Vasto medial' },
                { id: 'vasto-intermedio', name: 'Vasto intermedio' }
            ]
        },
        {
            id: 'isquiotibiales',
            name: 'Isquiotibiales',
            subparts: [
                { id: 'biceps-femoral', name: 'Bíceps femoral' },
                { id: 'semitendinoso', name: 'Semitendinoso' },
                { id: 'semimembranoso', name: 'Semimembranoso' }
            ]
        },
        {
            id: 'gluteos',
            name: 'Glúteos',
            subparts: [
                { id: 'gluteo-mayor', name: 'Glúteo mayor' },
                { id: 'gluteo-medio', name: 'Glúteo medio' },
                { id: 'gluteo-menor', name: 'Glúteo menor' }
            ]
        },
        {
            id: 'pantorrillas',
            name: 'Pantorrillas',
            subparts: [
                { id: 'gemelo-medial', name: 'Gemelo medial' },
                { id: 'gemelo-lateral', name: 'Gemelo lateral' },
                { id: 'soleo', name: 'Sóleo' }
            ]
        },
        {
            id: 'aductores',
            name: 'Aductores',
            subparts: [
                { id: 'aductor-mayor', name: 'Aductor mayor' },
                { id: 'aductor-largo', name: 'Aductor largo' }
            ]
        }
    ]),
    buildGroup('SHOULDERS', 'Hombros', [
        {
            id: 'deltoides',
            name: 'Deltoides',
            subparts: [
                { id: 'deltoides-anterior', name: 'Deltoides anterior' },
                { id: 'deltoides-lateral', name: 'Deltoides lateral' },
                { id: 'deltoides-posterior', name: 'Deltoides posterior' }
            ]
        },
        {
            id: 'manguito-rotador',
            name: 'Manguito rotador',
            subparts: [
                { id: 'supraespinoso', name: 'Supraespinoso' },
                { id: 'infraespinoso', name: 'Infraespinoso' },
                { id: 'redondo-menor', name: 'Redondo menor' },
                { id: 'subescapular', name: 'Subescapular' }
            ]
        }
    ]),
    buildGroup('ARMS', 'Brazos', [
        {
            id: 'biceps',
            name: 'Bíceps',
            subparts: [
                { id: 'braquial-cabeza-larga', name: 'Braquial cabeza larga' },
                { id: 'braquial-cabeza-corta', name: 'Braquial cabeza corta' },
                { id: 'braquial-anterior', name: 'Braquial anterior' }
            ]
        },
        {
            id: 'triceps',
            name: 'Tríceps',
            subparts: [
                { id: 'triceps-cabeza-larga', name: 'Tríceps cabeza larga' },
                { id: 'triceps-cabeza-lateral', name: 'Tríceps cabeza lateral' },
                { id: 'triceps-cabeza-medial', name: 'Tríceps cabeza medial' }
            ]
        },
        {
            id: 'antebrazos',
            name: 'Antebrazos',
            subparts: [
                { id: 'flexores-antebrazo', name: 'Flexores del antebrazo' },
                { id: 'extensores-antebrazo', name: 'Extensores del antebrazo' },
                { id: 'braquiorradial', name: 'Braquiorradial' }
            ]
        }
    ]),
    buildGroup('CORE', 'Core', [
        {
            id: 'recto-abdominal',
            name: 'Recto abdominal',
            subparts: [
                { id: 'abdomen-superior', name: 'Abdomen superior' },
                { id: 'abdomen-inferior', name: 'Abdomen inferior' }
            ]
        },
        {
            id: 'oblicuos',
            name: 'Oblicuos',
            subparts: [
                { id: 'oblicuo-externo', name: 'Oblicuo externo' },
                { id: 'oblicuo-interno', name: 'Oblicuo interno' }
            ]
        },
        {
            id: 'core-profundo',
            name: 'Core profundo',
            subparts: [
                { id: 'transverso-abdominal', name: 'Transverso abdominal' },
                { id: 'flexores-cadera', name: 'Flexores de cadera' }
            ]
        }
    ]),
    buildGroup('CARDIO', 'Cardio', [
        {
            id: 'cardiorrespiratorio',
            name: 'Sistema cardiorrespiratorio',
            subparts: [
                { id: 'resistencia-aerobica', name: 'Resistencia aeróbica' },
                { id: 'potencia-anaerobica', name: 'Potencia anaeróbica' }
            ]
        },
        {
            id: 'cuerpo-completo',
            name: 'Cuerpo completo',
            subparts: [
                { id: 'tren-inferior-cardio', name: 'Tren inferior dinámico' },
                { id: 'tren-superior-cardio', name: 'Tren superior dinámico' }
            ]
        }
    ])
];

const ALL_MUSCLE_SUBPARTS: MuscleSubpart[] = MUSCLE_CATALOG.flatMap((group) => group.parts.flatMap((part) => part.subparts));

// Lista plana de todos los ids de subparte válidos (usada por el modelo Mongoose y por Joi)
export const MUSCLE_SUBPART_IDS: string[] = ALL_MUSCLE_SUBPARTS.map((subpart) => subpart.id);

// Busca una subparte muscular por su id. Devuelve undefined si no existe en el catálogo
export const findMuscleSubpart = (id: string): MuscleSubpart | undefined => ALL_MUSCLE_SUBPARTS.find((subpart) => subpart.id === id);
