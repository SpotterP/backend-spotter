// Reglas de contraseña segura del servidor.
// "Debil" se define igual que en los medidores de la web y la app:
// menos de 8 caracteres, o solo un tipo de caracter (minusculas, mayusculas, numeros o simbolos).

// Lista corta de contraseñas muy comunes (en minusculas)
const COMMON_PASSWORDS = [
    'password', 'password1', 'password123', 'contrasena', 'contrasena1', 'contrasena123',
    '12345678', '123456789', '1234567890', '87654321', 'qwertyui', 'qwerty123', 'qwertyuiop',
    'abcd1234', 'abc12345', '11111111', '00000000', 'iloveyou', 'admin123', 'administrator',
    'letmein1', 'welcome1', 'welcome123', 'spotter123', 'spotter2026', 'football', 'baseball'
];

// Datos del usuario que la contraseña no puede contener (nombre y email)
interface PersonalData {
    name?: unknown;
    email?: unknown;
}

// Quita tildes y pasa a minusculas para comparar ("María" -> "maria")
const normalize = (text: string) => text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

// Comprueba la contraseña. Si es valida devuelve null; si no, el mensaje que se enseña al usuario
export const checkPassword = (password: string, personal: PersonalData = {}): string | null => {
    const hasLower = /[a-z]/.test(password);
    const hasUpper = /[A-Z]/.test(password);
    const hasNumber = /[0-9]/.test(password);
    const hasSymbol = /[^A-Za-z0-9]/.test(password);
    const varieties = [hasLower, hasUpper, hasNumber, hasSymbol].filter(Boolean).length;

    if (password.length < 8 || varieties <= 1) {
        return 'La contraseña es demasiado débil: usa al menos 8 caracteres y mezcla letras, números o símbolos';
    }

    const lower = normalize(password);

    if (COMMON_PASSWORDS.includes(lower)) {
        return 'Esa contraseña es muy común: elige otra';
    }

    // Trozos del nombre y del email (la parte antes de la @) de 3 letras o mas
    const pieces: string[] = [];

    if (typeof personal.name === 'string') {
        pieces.push(...normalize(personal.name).split(/\s+/));
    }

    if (typeof personal.email === 'string') {
        pieces.push(normalize(personal.email.split('@')[0]));
    }

    if (pieces.some((piece) => piece.length >= 3 && lower.includes(piece))) {
        return 'La contraseña no puede contener tu nombre ni tu email';
    }

    return null;
};
