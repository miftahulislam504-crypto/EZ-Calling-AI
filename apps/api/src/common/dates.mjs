/** Add whole months to an ISO time, keeping the day of month where the target month has it and the last day where it does not. */
export function addMonthsIso(iso, months) {
  const d = new Date(iso);
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months + 1, 0));
  const day = Math.min(d.getUTCDate(), target.getUTCDate());
  return new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth(), day, d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds(), d.getUTCMilliseconds())).toISOString();
}
export const addDaysIso = (iso, days) => new Date(Date.parse(iso) + days * 86_400_000).toISOString();
