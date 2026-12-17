import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';

/**
 * Authenticated encryption for secrets stored in the database (plan sections 10.1 and 15.1).
 * AES-256-GCM, purpose-bound keys derived with HKDF, and a context string bound as additional data
 * so a sealed value cannot be moved to another row or purpose.
 *
 * Format: sb1.<keyId>.<iv>.<tag>.<ciphertext> (base64url fields)
 * Key rotation: pass the new key first in `keys`; old keys remain available for opening.
 *
 * @param {{ id: string, key: Buffer }[]} keys
 */
export function createSecretBox(keys) {
  if (!Array.isArray(keys) || keys.length === 0) throw new Error('at least one key is required');
  for (const { key } of keys) if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error('secret keys must be 32 bytes');
  const derive = (entry, context) => Buffer.from(hkdfSync('sha256', entry.key, Buffer.alloc(0), `vap:${context.split(':')[0]}`, 32));

  return {
    seal(plaintext, context) {
      const entry = keys[0];
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', derive(entry, context), iv);
      cipher.setAAD(Buffer.from(context));
      const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
      return ['sb1', entry.id, iv.toString('base64url'), cipher.getAuthTag().toString('base64url'), ct.toString('base64url')].join('.');
    },
    open(sealed, context) {
      const [version, keyId, iv, tag, ct] = String(sealed).split('.');
      const entry = keys.find((k) => k.id === keyId);
      if (version !== 'sb1' || !entry || !iv || !tag || !ct) throw new Error('invalid sealed value');
      const decipher = createDecipheriv('aes-256-gcm', derive(entry, context), Buffer.from(iv, 'base64url'));
      decipher.setAAD(Buffer.from(context));
      decipher.setAuthTag(Buffer.from(tag, 'base64url'));
      return Buffer.concat([decipher.update(Buffer.from(ct, 'base64url')), decipher.final()]).toString('utf8');
    },
    /** True when the value is sealed with an older key and should be re-sealed. */
    needsRotation: (sealed) => String(sealed).split('.')[1] !== keys[0].id,
  };
}
