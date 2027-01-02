import nodemailer, { Transporter } from 'nodemailer';

import { config } from '../config/config';
import Logging from '../library/Logging';

export interface Mail {
    to: string;
    subject: string;
    text: string;
}

// Como ha acabado un correo: enviado por el servidor propio de Nightmail, enviado por SMTP, escrito en la
// consola (desarrollo sin servidor de correo) o fallido (el servidor no responde, o en produccion no hay
// servidor de correo configurado)
export type MailResult = 'nightmail' | 'smtp' | 'console' | 'failed';

// El transporte SMTP se construye una sola vez y se reutiliza: crear uno por correo abre una conexion nueva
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

// Envia el correo por la API de Nightmail, el servidor propio del equipo. Devuelve null si Nightmail no esta
// configurado (entonces se sigue con SMTP o con la consola). Si el servidor rechaza el correo, el fallo se
// apunta con su codigo y su requestId y se devuelve 'failed': no se intenta por ninguna otra via.
const sendWithNightmail = async (mail: Mail): Promise<MailResult | null> => {

    if (!config.nightmail.apiUrl || !config.nightmail.apiKey) {

        return null;
    }

    try {
        // Sin Idempotency-Key a proposito: no reintentamos, y una clave fija haria que dos correos legitimos
        // iguales (pedir el enlace dos veces) se quedaran en uno solo durante semanas
        const response = await fetch(`${config.nightmail.apiUrl}/v1/emails/send`, {
            method: 'POST',
            headers: {
                Authorization: `Bearer ${config.nightmail.apiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                // El remitente tiene que ser de un dominio verificado en el espacio de Nightmail
                from: config.mail.from,
                to: [mail.to],
                subject: mail.subject,
                text: mail.text
            }),
            signal: AbortSignal.timeout(config.nightmail.timeoutMs)
        });

        if (!response.ok) {
            // Nightmail contesta { error: { code }, requestId }: eso es lo que hace falta para diagnosticar
            const detail = await response.text().catch(() => '');

            Logging.error(`Nightmail rechazo el correo a ${mail.to} (HTTP ${response.status}): ${detail.slice(0, 300)}`);

            return 'failed';
        }

        return 'nightmail';
    } catch (error) {
        Logging.error(`No se pudo enviar el correo a ${mail.to} por Nightmail (${config.nightmail.apiUrl}): ${error instanceof Error ? error.message : String(error)}`);

        return 'failed';
    }
};

// Envia un correo y dice como acabo. Nunca lanza: un fallo del correo se apunta en el log y se devuelve
// 'failed', para que quien lo manda (recuperar la contraseña) no se caiga ni cambie su respuesta.
// El orden de las vias es: Nightmail (servidor propio, API HTTP) > SMTP > consola en desarrollo.
// En cuanto hay una via configurada, es la unica: si falla NO se reintenta por otra.
// Sin ninguna via en produccion no se envia nada y se apunta el fallo. El correo no se escribe en el log
// porque lleva un enlace que da acceso a la cuenta.
export const sendMail = async (mail: Mail): Promise<MailResult> => {

    const byNightmail = await sendWithNightmail(mail);

    if (byNightmail) {
        return byNightmail;
    }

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
        Logging.error(`NIGHTMAIL_API_URL y NIGHTMAIL_API_KEY (o SMTP_HOST) no estan en el .env: no se ha podido enviar el correo a ${mail.to}`);

        return 'failed';
    }

    Logging.info(`[correo de prueba] Para: ${mail.to}\nAsunto: ${mail.subject}\n\n${mail.text}`);

    return 'console';
};

export default { sendMail };
