import path from 'node:path';

// Si la subida no dice su tipo, se adivina por la extensión (como hace MinIO)
const TYPES: Record<string, string> = {
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.gif': 'image/gif',
    '.webp': 'image/webp',
    '.avif': 'image/avif',
    '.svg': 'image/svg+xml',
    '.ico': 'image/x-icon',
    '.mp4': 'video/mp4',
    '.webm': 'video/webm',
    '.json': 'application/json',
    '.txt': 'text/plain',
    '.pdf': 'application/pdf'
};

export const guessContentType = (key: string): string => TYPES[path.extname(key).toLowerCase()] ?? 'application/octet-stream';
