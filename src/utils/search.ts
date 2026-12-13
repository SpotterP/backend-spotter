import { escapeRegex } from './pagination';

// Expresion regular para buscar texto sin fijarse en mayusculas ni tildes:
// buscar "salmon" encuentra "Salmón", y "pina" encuentra "Piña".
export const searchRegex = (text: string): RegExp => {
    // Quitamos las tildes del texto buscado y escapamos los simbolos raros
    const plain = escapeRegex(text.normalize('NFD').replace(/[̀-ͯ]/g, ''));
    const classes: Record<string, string> = { a: '[aáàâä]', e: '[eéèêë]', i: '[iíìîï]', o: '[oóòôö]', u: '[uúùûü]', n: '[nñ]' };

    // Cada letra con variantes se cambia por un grupo que acepta tambien las variantes con tilde
    return new RegExp(plain.replace(/[aeioun]/gi, (letter) => classes[letter.toLowerCase()]), 'i');
};
