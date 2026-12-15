const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

export function toBase64Url(bytes: Uint8Array): string {
    let result = '';

    for (let index = 0; index < bytes.length; index += 3) {
        const chunk = (bytes[index] << 16) | ((bytes[index + 1] ?? 0) << 8) | (bytes[index + 2] ?? 0);

        result += ALPHABET[(chunk >> 18) & 63] + ALPHABET[(chunk >> 12) & 63];

        if (index + 1 < bytes.length) {
            result += ALPHABET[(chunk >> 6) & 63];
        }

        if (index + 2 < bytes.length) {
            result += ALPHABET[chunk & 63];
        }
    }

    return result;
}
