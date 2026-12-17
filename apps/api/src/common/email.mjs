/** Canonical form used for uniqueness and lookups: trimmed, NFKC-normalised, lower-cased. */
export const normalizeEmail = (email) => email.trim().normalize('NFKC').toLowerCase();
