function bytesToHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i]!.toString(16).padStart(2, '0');
  }
  return out;
}

/**
 * Generates a cryptographic raw nonce and its lowercase SHA-256 hex digest
 * for Google Identity Services (`hashedNonce`) and Supabase `signInWithIdToken` (`rawNonce`).
 */
export async function generateGoogleNonce(): Promise<{
  rawNonce: string;
  hashedNonce: string;
}> {
  const randomBytes = new Uint8Array(32);
  globalThis.crypto.getRandomValues(randomBytes);
  const rawNonce = bytesToHex(randomBytes);

  const encoded = new TextEncoder().encode(rawNonce);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', encoded);
  const hashedNonce = bytesToHex(new Uint8Array(digest));

  return { rawNonce, hashedNonce };
}

/**
 * Google GIS `renderButton` expects a pixel integer width within [240, 400].
 */
export function clampGisButtonWidth(containerWidth: number): number {
  const safe = Number.isFinite(containerWidth) && containerWidth > 0 ? containerWidth : 316;
  return Math.min(Math.max(Math.floor(safe), 240), 400);
}
