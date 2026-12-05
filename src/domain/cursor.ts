// Opaque keyset cursor: base64url (no padding) of `{"created_at":<number>,"id":"<string>"}`
// (feature-inventory §1.1.7). The format is part of the API contract (AC-066).

export interface Cursor {
  createdAt: number;
  id: string;
}

function toBase64Url(bytes: Uint8Array): string {
  return btoa(Array.from(bytes, (b) => String.fromCodePoint(b)).join(''))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');
}

function fromBase64Url(text: string): Uint8Array | null {
  try {
    return Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (ch) => ch.codePointAt(0) ?? 0);
  } catch {
    return null;
  }
}

export function encodeCursor(cursor: Cursor): string {
  return toBase64Url(new TextEncoder().encode(JSON.stringify({ created_at: cursor.createdAt, id: cursor.id })));
}

/**
 * Decodes a cursor. Anything malformed (bad base64url, invalid UTF-8, not JSON, wrong shape) yields
 * null, which callers treat as "first page" rather than an error (SC-24).
 */
export function decodeCursor(text: string): Cursor | null {
  const bytes = fromBase64Url(text);
  if (!bytes) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null || !('created_at' in parsed) || !('id' in parsed)) {
    return null;
  }
  const { created_at: createdAt, id } = parsed;
  if (typeof createdAt !== 'number' || !Number.isFinite(createdAt) || typeof id !== 'string' || id === '') {
    return null;
  }
  return { createdAt, id };
}
