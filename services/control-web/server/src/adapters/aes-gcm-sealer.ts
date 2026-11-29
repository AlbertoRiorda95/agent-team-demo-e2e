// Sealing of the store's database credentials with STORE_CONFIG_KEY
// (proto/README.md > Store config): AES-256-GCM, a 12-byte random nonce, the
// additional data "trajectory.v1.StoreConfig", plaintext UTF-8 JSON
// {"user", "password"}; bytes nonce || ciphertext || 16-byte tag. The key and
// the plaintext are never logged nor put in an error message.
import { createCipheriv, randomBytes } from 'node:crypto';
import type { CredentialSealer } from '../application/ports.ts';

export const KEY_BYTES = 32;
export const NONCE_BYTES = 12;
export const TAG_BYTES = 16;
export const SEALING_AAD = Buffer.from('trajectory.v1.StoreConfig', 'utf8');

export class AesGcmSealer implements CredentialSealer {
  readonly #key: Buffer;

  constructor(key: Uint8Array) {
    if (key.length !== KEY_BYTES) throw new Error(`the sealing key must be ${KEY_BYTES} bytes`);
    this.#key = Buffer.from(key);
  }

  seal(credentials: { user: string; password: string }): Uint8Array<ArrayBuffer> {
    const nonce = randomBytes(NONCE_BYTES);
    const cipher = createCipheriv('aes-256-gcm', this.#key, nonce, { authTagLength: TAG_BYTES });
    cipher.setAAD(SEALING_AAD);
    const plaintext = Buffer.from(JSON.stringify({ user: credentials.user, password: credentials.password }), 'utf8');
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
    return new Uint8Array(Buffer.concat([nonce, ciphertext, cipher.getAuthTag()]));
  }

  /** Never prints the key. */
  toString(): string {
    return 'AesGcmSealer[key=***]';
  }

  toJSON(): string {
    return this.toString();
  }
}
