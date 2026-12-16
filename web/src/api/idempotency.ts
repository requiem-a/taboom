const IDEMPOTENCY_PATTERN = /^[A-Za-z0-9_.:-]{1,128}$/;

export function generateUuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  // Fallback RFC 4122 v4 UUID using Math.random if Web Crypto is unavailable
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0;
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Produces a TabOOM-compliant Idempotency-Key matching /^[A-Za-z0-9_.:-]{1,128}$/.
 */
export function makeIdempotencyKey(action: string): string {
  const safeAction = action.replace(/[^A-Za-z0-9_.:-]/g, '-').slice(0, 32) || 'op';
  const key = `taboom-${safeAction}-${generateUuid()}`;
  return key.slice(0, 128);
}

export function isValidIdempotencyKey(key: string): boolean {
  return IDEMPOTENCY_PATTERN.test(key);
}
