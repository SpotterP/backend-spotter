import nodemailer from 'nodemailer';

import { config } from '../config/config';
import Logging from '../library/Logging';

export interface Mail {
    to: string;
    subject: string;
    text: string;
}

// Envia un correo. Si hay servidor SMTP configurado (SMTP_HOST) lo envia de verdad.
// Si no lo hay:
// - en desarrollo, el correo se escribe en la consola, para poder probar sin servidor de correo;
// - en produccion no se envia nada y se avisa en el log. El correo no se escribe en el log porque
//   lleva un enlace que da acceso a la cuenta.
export const sendMail = async (mail: Mail): Promise<void> => {
    if (config.mail.host) {
        const transport = nodemailer.createTransport({
            host: config.mail.host,
            port: config.mail.port,
            // El puerto 465 usa TLS desde el principio; con el 587 la conexion sube a TLS despues
            secure: config.mail.port === 465,
            auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined
        });

        await transport.sendMail({ from: config.mail.from, ...mail });
        return;
    }

    if (process.env.NODE_ENV === 'production') {
        Logging.error('SMTP_HOST no esta en el .env: no se ha podido enviar el correo');
        return;
    }

    Logging.info(`[correo de prueba] Para: ${mail.to}\nAsunto: ${mail.subject}\n\n${mail.text}`);
};

export default { sendMail };
