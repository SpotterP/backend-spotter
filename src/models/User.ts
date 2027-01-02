import mongoose, { Document, Schema } from 'mongoose';

import { PET_SPECIES_IDS } from '../data/pets';
import Logging from '../library/Logging';
import { hashPassword } from '../utils/password';

// Roles que puede tener un usuario.
// ADMIN gestiona el backoffice (ejercicios, rutinas y usuarios); USER no tiene acceso al backoffice.
export const USER_ROLES = ['ADMIN', 'USER'] as const;
export type UserRole = (typeof USER_ROLES)[number];

// Sexos que puede declarar una persona al registrarse. Se guardan en español, como los datos de la tarjeta.
// Mas adelante servira para adaptar los entrenos en funcion del ciclo mensual.
export const USER_SEXES = ['hombre', 'mujer'] as const;
export type UserSex = (typeof USER_SEXES)[number];

// Definimos los datos que puede tener un usuario.
// Un usuario es quien inicia sesion en la aplicacion; no es un dato del gimnasio como un ejercicio o una rutina.
export interface IUser {
    name: string;

    email: string;

    // Nombre de usuario unico, para que le puedan añadir de amigo sin saber su email
    username?: string;

    password: string;

    role: UserRole;

    // Sexo declarado al registrarse ('hombre' o 'mujer'). Es opcional: solo se guarda si se declara.
    // Mas adelante servira para adaptar los entrenos en funcion del ciclo mensual; sin declarar, no se guarda nada.
    sex?: UserSex;

    // Peso del usuario en kg. Es opcional: sirve para calcular las calorias de un entrenamiento.
    weightKg?: number;

    // Objetivo de calorias al dia. Es opcional: la app y la web lo comparan con lo que come el usuario.
    calorieGoal?: number;

    // Objetivo de peso corporal en kg. Es opcional: sin objetivo no existe.
    weightGoalKg?: number;

    // Objetivo de entrenos por semana, de 1 a 7. Si no lo cambia, vale 3. Con el se cuenta la racha semanal.
    weeklyGoal?: number;

    // Direccion publica de la foto de perfil, en el servidor de ficheros. Es opcional: sin foto no existe.
    avatarUrl?: string | null;

    // Especie de mascota que ha elegido el usuario (id del catalogo estatico, ver src/data/pets.ts).
    // Es opcional: si no ha elegido ninguna, la API responde null en GET /users/me/pet.
    petSpecies?: string;

    // Version de los tokens del usuario. Sube al cerrar sesion, y con ella dejan de valer todos
    // los tokens firmados antes (ver VerifyToken y POST /auth/logout). Opcional porque los
    // documentos que ya estaban en la base no tienen el campo y valen como version 0.
    tokenVersion?: number;

    // Recuperar la contraseña: del token que se envia por correo solo se guarda su hash (como con
    // las contraseñas, si alguien lee la base de datos no puede usarlo) y cuando caduca.
    // Son opcionales: solo existen mientras hay una recuperacion pedida y sin usar.
    passwordResetTokenHash?: string;

    passwordResetExpires?: Date;
}

// De 3 a 20 letras minusculas, numeros, puntos o guiones bajos
export const USERNAME_PATTERN = /^[a-z0-9._]{3,20}$/;

// Esta interfaz junta los datos del usuario con las propiedades de un documento de MongoDB
export interface IUserModel extends IUser, Document {}

const UserSchema: Schema = new Schema(
    {
        // El nombre es el que se ve en la aplicacion (por ejemplo, en la lista de usuarios)
        name: { type: String, required: true, trim: true },

        // El email es con lo que se inicia sesion, asi que no puede repetirse.
        // Lo guardamos en minusculas para que Ana@example.com y ana@example.com sean el mismo.
        // El unique no se pone aqui: lo definimos con UserSchema.index mas abajo,
        // porque al ser un indice parcial necesitamos una opcion que el campo no admite
        email: { type: String, required: true, lowercase: true, trim: true },

        // Nombre de usuario. Si no se elige, se saca del nombre al guardar (ver el hook de abajo)
        username: { type: String, lowercase: true, trim: true },

        // La contraseña se guarda cifrada (ver el hook de abajo) y no sale en las consultas:
        // para leerla hay que pedirla a proposito con .select('+password')
        password: { type: String, required: true, select: false },

        // Si no se indica, un usuario nuevo es USER. Los ADMIN se crean con el seed
        role: { type: String, enum: USER_ROLES, default: 'USER' },

        // Sexo declarado al registrarse: 'hombre' o 'mujer'. Opcional: si no se declara al registrarse,
        // no se guarda ningun valor para ese campo (no hay valor por defecto)
        sex: { type: String, enum: USER_SEXES },

        // Peso en kg, opcional. Entre 20 y 400 para evitar errores al escribirlo
        weightKg: { type: Number, min: 20, max: 400 },

        // Objetivo de calorias al dia, entero y opcional. Entre 500 y 10000 para evitar errores al escribirlo
        calorieGoal: { type: Number, min: 500, max: 10000, validate: Number.isInteger },

        // Objetivo de peso corporal en kg, opcional. Mismo rango que el peso (de 20 a 400)
        weightGoalKg: { type: Number, min: 20, max: 400 },

        // Objetivo de entrenos por semana, entero de 1 a 7. Los usuarios que ya existian lo leen como 3
        weeklyGoal: { type: Number, min: 1, max: 7, validate: Number.isInteger, default: 3 },

        // Direccion de la foto de perfil. La sube PUT /users/me/avatar; el usuario no la escribe a mano
        avatarUrl: { type: String, default: null },

        // Especie de mascota elegida (PUT /users/me/pet). El id sale del catalogo estatico
        // (src/data/pets.ts); Joi ya comprueba al elegir que exista, y el enum es la red de seguridad
        petSpecies: { type: String, enum: PET_SPECIES_IDS },

        // Version de los tokens: empieza en 0 y sube uno cada vez que el usuario cierra sesion.
        // Los dos tokens llevan la version con la que se firmaron, asi que al subir esta dejan
        // de valer de inmediato (no hay que esperar a que caduquen).
        tokenVersion: { type: Number, default: 0 },

        // Hash del token de recuperar la contraseña y su caducidad. No salen en las consultas
        // (select: false): para leerlos hay que pedirlos a proposito
        passwordResetTokenHash: { type: String, select: false },
        passwordResetExpires: { type: Date, select: false },

        // Marca de borrado logico: no borramos el usuario de la base de datos, solo lo ocultamos
        isDeleted: { type: Boolean, default: false },

        // Fecha en la que se hizo el borrado logico (null si sigue activo)
        deletedAt: { type: Date, default: null }
    },
    {
        // Mongoose crea automaticamente las fechas de creacion y actualizacion
        timestamps: true,

        // Quitamos el campo que usa Mongoose para controlar las versiones
        versionKey: false,

        // Al convertir el usuario a JSON quitamos la contraseña, por si alguna vez se ha leido,
        // y la version de tokens, que es cosa de la sesion: el cliente no la necesita y no tiene
        // por que ver cuantas veces ha cerrado sesion el usuario.
        toJSON: {
            transform: (document, result: Record<string, unknown>) => {
                delete result.password;
                delete result.tokenVersion;
                delete result.passwordResetTokenHash;
                delete result.passwordResetExpires;

                return result;
            }
        }
    }
);

// Definimos un indice unico parcial sobre el email: solo cuenta para los usuarios activos.
// Asi un email borrado (isDeleted: true) deja de bloquear el registro de uno nuevo.
// Tiene que ir con UserSchema.index porque la opcion partialFilterExpression
// no se puede pasar dentro de las opciones del campo email: Mongoose la ignoraria.
UserSchema.index({ email: 1 }, { unique: true, partialFilterExpression: { isDeleted: false } });

// Entre los usuarios activos tampoco se puede repetir el nombre de usuario
UserSchema.index({ username: 1 }, { unique: true, partialFilterExpression: { isDeleted: false, username: { $exists: true } } });

// Un nombre de usuario libre sacado del nombre: "María José" da mariajose, y si esta cogido mariajose2
export const freeUsername = async (name: string): Promise<string> => {
    const letters = name
        .normalize('NFD')
        .toLowerCase()
        .replace(/[^a-z0-9._]/g, '')
        .slice(0, 16);
    const base = letters.length >= 3 ? letters : `user${letters}`;
    let username = base;

    for (let n = 2; await mongoose.models.User.exists({ username, isDeleted: false }); n++) {
        username = `${base}${n}`;
    }

    return username;
};

// A quien no tenga nombre de usuario se le pone uno al guardarlo
UserSchema.pre('save', async function () {
    if (!this.username) {
        this.username = await freeUsername(String(this.name));
    }
});

// Este hook se ejecuta antes de guardar un usuario en la base de datos
UserSchema.pre('save', async function () {
    // Si la contraseña no ha cambiado no la volvemos a cifrar
    // (cifrariamos una contraseña que ya esta cifrada)
    if (!this.isModified('password')) {
        return;
    }

    // Guardamos la contraseña cifrada en lugar de la original
    this.password = await hashPassword(String(this.password));
});

// Este hook se ejecuta despues de guardar correctamente el usuario
UserSchema.post('save', function (user) {
    // Simulamos el envio de un email de bienvenida
    // En este caso simplemente lo mostramos en los logs
    Logging.info(`Email simulation: welcome email sent to ${user.email}`);
});

export default mongoose.model<IUserModel>('User', UserSchema);
