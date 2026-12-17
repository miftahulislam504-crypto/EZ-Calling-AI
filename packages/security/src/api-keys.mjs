import { randomBytes } from 'node:crypto';
import { randomToken, sha256Hex } from './tokens.mjs';

// API key format: vap_<environment>_<public id>_<secret>
//   public id  8 characters, stored in clear for lookup and display (key_prefix = "vap_live_ab12cd34")
//   secret     256 random bits; only its SHA-256 hash is stored, so a database leak does not reveal usable keys
// The full key is shown once, at creation or rotation.

const ENVIRONMENTS = ['test', 'live'];
const ALPHABET = 'abcdefghijkmnpqrstuvwxyz23456789';

function publicId(length = 8) {
  const bytes = randomBytes(length);
  return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export function generateApiKey(environment) {
  if (!ENVIRONMENTS.includes(environment)) throw new Error('environment must be test or live');
  const id = publicId();
  const secret = randomToken(32);
  const prefix = `vap_${environment}_${id}`;
  const key = `${prefix}_${secret}`;
  return { key, prefix, hash: sha256Hex(key) };
}

/** @returns {{ environment: 'test' | 'live', prefix: string } | null} */
export function parseApiKey(raw) {
  if (typeof raw !== 'string' || raw.length > 200) return null;
  const m = /^vap_(test|live)_([a-z2-9]{8})_([A-Za-z0-9_-]{43})$/.exec(raw);
  return m ? { environment: /** @type {'test' | 'live'} */ (m[1]), prefix: `vap_${m[1]}_${m[2]}` } : null;
}

export const hashApiKey = (key) => sha256Hex(key);

/** Signing secret for webhook endpoints and signed inbound requests. Shown once; stored sealed. */
export const generateSigningSecret = () => `whsec_${randomToken(32)}`;

/** Last four characters for display next to a stored secret. */
export const secretHint = (secret) => `...${secret.slice(-4)}`;
