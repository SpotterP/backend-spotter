// Sustituye la comprobacion de Google en los tests: asi no se llama a Google de verdad.
// Se carga con NODE_OPTIONS=--require en el servidor de prueba (ver startTestServer).
// Los tokens de prueba tienen la forma "ok:email:nombre" o "sinverificar:email:nombre";
// cualquier otro texto cuenta como token falso.
const { OAuth2Client } = require('google-auth-library');

OAuth2Client.prototype.verifyIdToken = async function ({ idToken }) {
    const [tipo, email, name] = String(idToken).split(':');

    if (tipo !== 'ok' && tipo !== 'sinverificar') {
        throw new Error('Token de Google no valido');
    }

    return { getPayload: () => ({ email, name, email_verified: tipo === 'ok' }) };
};
