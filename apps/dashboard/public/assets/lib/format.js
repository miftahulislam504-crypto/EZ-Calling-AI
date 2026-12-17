export function formatDateTime(iso, timeZone) {
  if (!iso) return 'Never';
  try {
    return new Intl.DateTimeFormat('en-GB', { dateStyle: 'medium', timeStyle: 'short', timeZone: timeZone || undefined }).format(new Date(iso));
  } catch { return new Date(iso).toLocaleString('en-GB'); }
}

export function timeAgo(iso, now = Date.now()) {
  if (!iso) return 'never';
  const s = Math.max(Math.round((now - Date.parse(iso)) / 1000), 0);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}

export const initials = (name = '?') => name.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0].toUpperCase()).join('') || '?';
export const avatarTone = (seed = '') => `a${[...seed].reduce((a, c) => a + c.charCodeAt(0), 0) % 5}`;
export const titleCase = (s) => s.replace(/[_.]/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
