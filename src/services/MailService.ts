import nodemailer, { Transporter } from 'nodemailer';

import { config } from '../config/config';
import Logging from '../library/Logging';

export interface Mail {
    to: string;
    subject: string;
    text: string;
}

// Como ha acabado un correo: enviado por el servidor propio, escrito en la consola (desarrollo sin SMTP)
// o fallido (el servidor propio no responde, o en produccion no hay SMTP configurado)
export type MailResult = 'smtp' | 'console' | 'failed';

// El transporte se construye una sola vez y se reutiliza: crear uno por correo abre una conexion nueva
// cada vez y deja el pool del servidor de correo sin aprovechar.
let transport: Transporter | null = null;

const getTransport = (): Transporter => {
    if (!transport) {
        transport = nodemailer.createTransport({
            host: config.mail.host,
            port: config.mail.port,
            // El puerto 465 usa TLS desde el principio; con el 587 la conexion sube a TLS despues
            secure: config.mail.port === 465,
            auth: config.mail.user ? { user: config.mail.user, pass: config.mail.pass } : undefined,
            // Los tres tiempos maximos: conectar, esperar el saludo y la propia conversacion.
            // Asi un servidor de correo caido no deja la conexion abierta para siempre
            connectionTimeout: config.mail.timeoutMs,
            greetingTimeout: config.mail.timeoutMs,
            socketTimeout: config.mail.timeoutMs
        });
    }

    return transport;
};

// Envia un correo y dice como acabo. Nunca lanza: un fallo del correo se apunta en el log y se devuelve
// 'failed', para que quien lo manda (recuperar la contraseña) no se caiga ni cambie su respuesta.
// - Con SMTP configurado (SMTP_HOST), el unico camino es el servidor propio: si falla NO se intenta otra via.
// - Sin SMTP en desarrollo, el correo se escribe en la consola, para poder probar sin servidor de correo.
// - Sin SMTP en produccion no se envia nada y se apunta el fallo. El correo no se escribe en el log porque
//   lleva un enlace que da acceso a la cuenta.
export const sendMail = async (mail: Mail): Promise<MailResult> => {
    if (config.mail.host) {
        try {
            await getTransport().sendMail({ from: config.mail.from, ...mail });
            return 'smtp';
        } catch (error) {
            // Se apunta el fallo con el destinatario y el motivo, pero sin el cuerpo ni el enlace
            Logging.error(`No se pudo enviar el correo a ${mail.to} por el servidor propio (${config.mail.host}:${config.mail.port}): ${error instanceof Error ? error.message : String(error)}`);

            return 'failed';
        }
    }

    if (process.env.NODE_ENV === 'production') {
        Logging.error(`SMTP_HOST no esta en el .env: no se ha podido enviar el correo a ${mail.to}`);

        return 'failed';
    }

    Logging.info(`[correo de prueba] Para: ${mail.to}\nAsunto: ${mail.subject}\n\n${mail.text}`);

    return 'console';
};

export default { sendMail };
