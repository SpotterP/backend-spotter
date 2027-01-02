import net from 'net';

// Doble de un servidor SMTP para los tests del correo: habla lo justo del protocolo
// (saludo, EHLO, MAIL FROM, RCPT TO, DATA y QUIT) y guarda cada mensaje tal y como llega,
// para poder mirar el remitente, los destinatarios y el cuerpo sin salir a la red.

export interface SmtpMessage {
    from: string;
    to: string[];
    // El mensaje completo tal y como llega, con las cabeceras y el cuerpo (sin el punto final del protocolo)
    data: string;
    // El mismo mensaje ya decodificado (quoted-printable y cabeceras con acentos), para poder buscar en el
    // texto lo que ve la persona: el asunto, el enlace y el codigo
    text: string;
}

// nodemailer manda el texto en quoted-printable: quita los cortes de linea suaves (=CRLF), convierte
// =XX en el byte que toca y las cabeceras con acentos (=?UTF-8?Q?...?=) las deja legibles
const decodeQuotedPrintable = (raw: string): string => {
    const joined = raw.replace(/=\r\n/g, '').replace(/=\n/g, '');
    const bytes: number[] = [];

    for (let i = 0; i < joined.length; i++) {
        const hex = joined.slice(i + 1, i + 3);

        if (joined[i] === '=' && /^[0-9A-F]{2}$/i.test(hex)) {
            bytes.push(parseInt(hex, 16));
            i += 2;
        } else {
            bytes.push(joined.charCodeAt(i) & 0xff);
        }
    }

    return Buffer.from(bytes).toString('utf8');
};

const decodeHeaders = (text: string): string =>
    text.replace(/=\?UTF-8\?Q\?([^?]*)\?=/gi, (_match, encoded: string) => decodeQuotedPrintable(encoded.replace(/_/g, ' ')));

// Cabeceras y cuerpo se decodifican por separado (y una sola vez cada uno): el cuerpo viene en
// quoted-printable y las cabeceras con acentos vienen como =?UTF-8?Q?...?=
const decodeBody = (raw: string): string => decodeQuotedPrintable(raw);

export const decodeMessage = (raw: string): string => {
    const split = raw.indexOf('\r\n\r\n');

    if (split === -1) {
        return decodeQuotedPrintable(raw);
    }

    const headers = raw.slice(0, split);
    const body = raw.slice(split + 4);

    return `${decodeHeaders(headers)}\r\n\r\n${decodeBody(body)}`;
};

export interface SmtpDouble {
    url: string;
    // Puerto en el que escucha, para pasarselo a la API como SMTP_PORT
    port: number;
    messages: SmtpMessage[];
    close: () => Promise<void>;
}

export const startSmtpDouble = async (): Promise<SmtpDouble> => {
    const messages: SmtpMessage[] = [];
    let pending: SmtpMessage = { from: '', to: [], data: '', text: '' };

    const server = net.createServer((socket) => {
        let buffer = '';
        let inData = false;
        let data = '';

        socket.setEncoding('utf8');
        socket.write('220 spotter-test ESMTP\r\n');

        socket.on('data', (chunk) => {
            buffer += chunk;

            while (true) {
                if (inData) {
                    // El mensaje acaba con una linea que solo lleva un punto
                    const end = buffer.indexOf('\r\n.\r\n');

                    if (end === -1) {
                        return;
                    }

                    data += buffer.slice(0, end);
                    buffer = buffer.slice(end + 5);
                    inData = false;
                    pending.data = data;
                    pending.text = decodeMessage(data);
                    messages.push(pending);
                    pending = { from: '', to: [], data: '', text: '' };
                    data = '';
                    socket.write('250 2.0.0 Ok: queued\r\n');
                    continue;
                }

                const lineEnd = buffer.indexOf('\r\n');

                if (lineEnd === -1) {
                    return;
                }

                const line = buffer.slice(0, lineEnd);
                buffer = buffer.slice(lineEnd + 2);

                const command = line.slice(0, 4).toUpperCase();

                if (command === 'EHLO' || command === 'HELO') {
                    socket.write('250-spotter-test\r\n250 8BITMIME\r\n');
                } else if (command === 'MAIL') {
                    pending.from = /FROM:\s*<([^>]*)>/i.exec(line)?.[1] ?? '';
                    socket.write('250 2.1.0 Ok\r\n');
                } else if (command === 'RCPT') {
                    pending.to.push(/TO:\s*<([^>]*)>/i.exec(line)?.[1] ?? '');
                    socket.write('250 2.1.5 Ok\r\n');
                } else if (command === 'DATA') {
                    inData = true;
                    data = '';
                    socket.write('354 End data with <CR><LF>.<CR><LF>\r\n');
                } else if (command === 'QUIT') {
                    socket.write('221 2.0.0 Bye\r\n');
                    socket.end();
                } else if (command === 'RSET' || command === 'NOOP') {
                    socket.write('250 2.0.0 Ok\r\n');
                } else {
                    socket.write('250 2.0.0 Ok\r\n');
                }
            }
        });

        socket.on('error', () => undefined);
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

    const address = server.address();
    const port = typeof address === 'object' && address ? address.port : 0;

    return {
        url: `smtp://127.0.0.1:${port}`,
        port,
        messages,
        close: () => new Promise<void>((resolve) => server.close(() => resolve()))
    };
};
