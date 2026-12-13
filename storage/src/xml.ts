// Respuestas en XML con el mismo formato que S3 y MinIO.

const S3_NS = 'http://s3.amazonaws.com/doc/2006-03-01/';

export const escapeXml = (value: string): string =>
    value.replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[char]!);

export type XmlNode = string | number | boolean | undefined | XmlElement | XmlNode[];
export interface XmlElement {
    [tag: string]: XmlNode;
}

const render = (tag: string, node: XmlNode): string => {
    if (node === undefined) return '';
    if (Array.isArray(node)) return node.map((item) => render(tag, item)).join('');
    if (typeof node === 'object') {
        return `<${tag}>${Object.entries(node)
            .map(([child, value]) => render(child, value))
            .join('')}</${tag}>`;
    }
    return `<${tag}>${escapeXml(String(node))}</${tag}>`;
};

// toXml('ListBucketResult', { Name: 'x', Contents: [{ Key: 'a' }, { Key: 'b' }] })
export const toXml = (root: string, body: XmlElement, withNamespace = true): string => {
    const inner = Object.entries(body)
        .map(([tag, value]) => render(tag, value))
        .join('');
    const ns = withNamespace ? ` xmlns="${S3_NS}"` : '';
    return `<?xml version="1.0" encoding="UTF-8"?>\n<${root}${ns}>${inner}</${root}>`;
};

// Saca los valores de una etiqueta de un XML sencillo (el de DeleteObjects), deshaciendo los escapes
export const readTags = (xml: string, tag: string): string[] =>
    [...xml.matchAll(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`, 'g'))].map((match) =>
        match[1]
            .replace(/&lt;/g, '<')
            .replace(/&gt;/g, '>')
            .replace(/&quot;/g, '"')
            .replace(/&apos;/g, "'")
            .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
            .replace(/&#x([0-9a-fA-F]+);/g, (_, code: string) => String.fromCodePoint(parseInt(code, 16)))
            .replace(/&amp;/g, '&')
    );
