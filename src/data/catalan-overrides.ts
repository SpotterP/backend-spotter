// Correcciones a mano de la traduccion al catalan del catalogo de ejercicios.
//
// El importador (`npm run import-exercises`) traduce del español al catalan con la IA del backend. Cuando una
// traduccion no es buena, se corrige AQUI: lo que este en este fichero GANA siempre, sobre la IA y sobre lo
// que ya estuviera guardado, en cada pasada del importador.
//
// Es un fichero TypeScript (no JSON) a proposito: el build de produccion solo copia lo compilado.
//
// Se indexa por externalId (el id del catalogo de origen). Los dos campos son opcionales:
//   - name: el nombre en catalan.
//   - instructions: los pasos en catalan (la lista completa, en el mismo orden que los pasos en español).
export const catalanOverrides: Record<string, { name?: string; instructions?: string[] }> = {
    // 'biceps/barbell-curl': { name: 'Curl amb barra' },
    // 'abs/sit-up': { name: 'Abdominal', instructions: ['Estira\'t d\'esquena...', 'Incorpora\'t...'] }
};
