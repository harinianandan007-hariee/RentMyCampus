import crypto from 'crypto';
import { AUTH_LOOKUP_SECRET } from './config.ts';

export function normalizeRegisterNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export function deriveLookupKeys(projectId: string): { hmacKey: Buffer; encKey: Buffer } {
  if (!AUTH_LOOKUP_SECRET) {
    throw new Error('Server authentication lookup secret is not configured.');
  }
  const hmacKey = crypto
    .createHmac('sha256', AUTH_LOOKUP_SECRET)
    .update(`rmc-reg-hmac-v1:${projectId}`)
    .digest();
  const encKey = crypto
    .createHmac('sha256', AUTH_LOOKUP_SECRET)
    .update(`rmc-reg-aes-v1:${projectId}`)
    .digest();
  return { hmacKey, encKey };
}

export function computeRegisterIndexId(projectId: string, normalizedRegNo: string): string {
  const { hmacKey } = deriveLookupKeys(projectId);
  return crypto.createHmac('sha256', hmacKey).update(normalizedRegNo).digest('hex');
}

export function sealRegisterPayload(
  projectId: string,
  payload: { uid: string; email: string; registerNumber: string }
): string {
  const { encKey } = deriveLookupKeys(projectId);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

export function unsealRegisterPayload(
  projectId: string,
  sealed: string
): { uid: string; email: string; registerNumber: string } {
  const parts = sealed.split('.');
  if (parts.length !== 3) {
    throw new Error('Malformed sealed lookup payload.');
  }
  const [ivB64, tagB64, encB64] = parts;
  const { encKey } = deriveLookupKeys(projectId);
  const decipher = crypto.createDecipheriv(
    'aes-256-gcm',
    encKey,
    Buffer.from(ivB64, 'base64url')
  );
  decipher.setAuthTag(Buffer.from(tagB64, 'base64url'));
  const decrypted = Buffer.concat([
    decipher.update(Buffer.from(encB64, 'base64url')),
    decipher.final(),
  ]);
  const parsed = JSON.parse(decrypted.toString('utf8')) as {
    uid?: string;
    email?: string;
    registerNumber?: string;
  };
  if (!parsed.uid || !parsed.email || !parsed.registerNumber) {
    throw new Error('Invalid sealed lookup contents.');
  }
  return {
    uid: parsed.uid,
    email: parsed.email,
    registerNumber: parsed.registerNumber,
  };
}

export function timingSafeSecretEqual(provided: string, expected: string): boolean {
  const digestA = crypto.createHash('sha256').update(provided, 'utf8').digest();
  const digestB = crypto.createHash('sha256').update(expected, 'utf8').digest();
  return crypto.timingSafeEqual(digestA, digestB);
}
