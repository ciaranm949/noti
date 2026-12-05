// Encrypts and decrypts an export file in the format `openssl enc` writes:
// see EXPORT_OPENSSL_ARGS in core/transfer.js. The GNOME extension makes the
// same file with the openssl command, so a file moves between platforms.

import crypto from 'node:crypto';
import {promisify} from 'node:util';

import {EXPORT_ITERATIONS, WRONG_PASSWORD, joinSalted, splitSalted} from '../shared/core/transfer.js';

const pbkdf2 = promisify(crypto.pbkdf2);

// 32 bytes of key then 16 of IV, as openssl derives them.
async function keyAndIv(password, salt) {
    const bytes = await pbkdf2(Buffer.from(password, 'utf8'), salt, EXPORT_ITERATIONS, 48, 'sha256');
    return {key: bytes.subarray(0, 32), iv: bytes.subarray(32, 48)};
}

// Returns the file's bytes for the text.
export async function encryptText(text, password) {
    const salt = crypto.randomBytes(8);
    const {key, iv} = await keyAndIv(password, salt);
    const cipher = crypto.createCipheriv('aes-256-cbc', key, iv);
    return Buffer.from(joinSalted(salt, Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])));
}

// Returns the text. Throws the wrong password message when the bytes are not
// an encrypted export or the password does not fit (the padding is wrong).
export async function decryptText(bytes, password) {
    const {salt, data} = splitSalted(bytes);
    try {
        const {key, iv} = await keyAndIv(password, salt);
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
        return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
    } catch (_e) {
        throw new Error(WRONG_PASSWORD);
    }
}
