/** Byte encodings shared by the password, session and API token modules (WebCrypto only). */

function bytesToBinary(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return binary;
}

function binaryToBytes(binary: string): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/** Standard base64 alphabet (`+/`) without `=` padding, as used in PHC strings. */
export function toBase64NoPad(bytes: Uint8Array): string {
  return btoa(bytesToBinary(bytes)).replace(/=+$/, '');
}

/** URL-safe base64 (`-_`) without padding. */
export function toBase64Url(bytes: Uint8Array): string {
  return toBase64NoPad(bytes).replaceAll('+', '-').replaceAll('/', '_');
}

/**
 * Decodes standard base64 (padding optional, `atob` forgiving-base64 rules). Returns null for
 * malformed input instead of throwing.
 */
export function fromBase64(value: string): Uint8Array<ArrayBuffer> | null {
  try {
    return binaryToBytes(atob(value));
  } catch {
    return null;
  }
}

/** Decodes URL-safe base64 (padding optional). Returns null for malformed input. */
export function fromBase64Url(value: string): Uint8Array<ArrayBuffer> | null {
  return fromBase64(value.replaceAll('-', '+').replaceAll('_', '/'));
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** `byteLength` CSPRNG bytes, base64url without padding. */
export function randomBase64Url(byteLength: number): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(byteLength)));
}

/**
 * Constant-time comparison (XOR-accumulate). Different lengths return false immediately: the
 * length of a hash or signature is not secret.
 */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= (a[i] ?? 0) ^ (b[i] ?? 0);
  }
  return diff === 0;
}

/** HMAC-SHA256 of `message` under the UTF-8 bytes of `secret`. */
export async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(message)));
}
