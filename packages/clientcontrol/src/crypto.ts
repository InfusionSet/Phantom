/**
 * The cryptography of the client-control protocol (docs/aaps-client-control.md §3), on Node's
 * built-in `crypto` and nothing else.
 */
import {
  createCipheriv,
  createDecipheriv,
  createECDH,
  createHmac,
  hkdfSync,
  pbkdf2,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** HMAC-SHA256 of the UTF-8 text, as lower-case hex. */
export function hmacHex(secret: Buffer, text: string): string {
  return createHmac('sha256', secret).update(text, 'utf8').digest('hex');
}

/** Compares a signature with the one expected, in constant time. Case matters, as on the phone. */
export function signatureMatches(secret: Buffer, text: string, signature: unknown): boolean {
  if (typeof signature !== 'string') return false;
  const want = Buffer.from(hmacHex(secret, text), 'utf8');
  const got = Buffer.from(signature, 'utf8');
  return got.length === want.length && timingSafeEqual(got, want);
}

export const PIN_ROUNDS = 200_000;
const GCM_TAG = 16;

function pbkdf2Async(pin: string, salt: Buffer, rounds: number): Promise<Buffer> {
  return new Promise((resolve, reject) =>
    pbkdf2(pin, salt, rounds, 32, 'sha256', (err, key) => (err ? reject(err) : resolve(key))),
  );
}

/** AES-256-GCM: decrypts ciphertext with its 16-byte tag at the end; undefined if it fails. */
export function gcmOpen(key: Buffer, iv: Buffer, sealed: Buffer): Buffer | undefined {
  if (sealed.length < GCM_TAG) return undefined;
  try {
    const d = createDecipheriv('aes-256-gcm', key, iv);
    d.setAuthTag(sealed.subarray(sealed.length - GCM_TAG));
    return Buffer.concat([d.update(sealed.subarray(0, sealed.length - GCM_TAG)), d.final()]);
  } catch {
    return undefined;
  }
}

/** AES-256-GCM with a random 12-byte IV: the ciphertext with its tag appended. */
export function gcmSeal(key: Buffer, plain: Buffer): { iv: Buffer; sealed: Buffer } {
  const iv = randomBytes(12);
  const c = createCipheriv('aes-256-gcm', key, iv);
  const body = Buffer.concat([c.update(plain), c.final()]);
  return { iv, sealed: Buffer.concat([body, c.getAuthTag()]) };
}

/** The key a PIN opens: PBKDF2-HMAC-SHA256, 200 000 rounds, 32 bytes. */
export function pinKey(pin: string, salt: Buffer, rounds = PIN_ROUNDS): Promise<Buffer> {
  return pbkdf2Async(pin, salt, rounds);
}

/** A one-time key pair on P-256; the public key is the 65-byte uncompressed point. */
export interface EcKeyPair {
  privateKey: Buffer;
  publicKey: Buffer;
}

export function newKeyPair(): EcKeyPair {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  return { privateKey: ecdh.getPrivateKey(), publicKey: ecdh.getPublicKey() };
}

/** ECDH: the 32-byte shared secret (the x coordinate) with the other side's public point. */
export function sharedSecret(privateKey: Buffer, otherPublic: Buffer): Buffer {
  const ecdh = createECDH('prime256v1');
  ecdh.setPrivateKey(privateKey);
  return ecdh.computeSecret(otherPublic);
}

export const KEY_INFO_PREFIX = 'aaps-clientcontrol-key-v1';

/**
 * After the key exchange: 64 bytes from HKDF-SHA256 over the ECDH secret, salted with the
 * pairing secret. The first 32 are the new shared secret, the last 32 the key that wraps a
 * Nightscout token handed over in the answer.
 */
export function deriveKeys(
  shared: Buffer,
  oldSecret: Buffer,
  clientId: string,
  clientPublicB64: string,
  masterPublicB64: string,
): { secret: Buffer; tokenKey: Buffer } {
  const info = `${KEY_INFO_PREFIX}|${clientId}|${clientPublicB64}|${masterPublicB64}`;
  const out = Buffer.from(hkdfSync('sha256', shared, oldSecret, Buffer.from(info, 'utf8'), 64));
  return { secret: out.subarray(0, 32), tokenKey: out.subarray(32, 64) };
}
