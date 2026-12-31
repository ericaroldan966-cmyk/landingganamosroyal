function displayDigits(ref: string): string {
  const raw = String(ref || '').trim();
  const glued = raw.toUpperCase().replace(/[\u200B-\u200D\u2060\uFEFF]/g, '').replace(/\u2011/g, '-').replace(/[\s\u00A0]+/g, '');
  const visual = glued.match(/^REF-?(\d{1,10})$/);
  if (visual) return visual[1];
  return /^\d{1,10}$/.test(raw) ? raw : '';
}

export function normalizeSentRefs(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : [];
  const next: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    const ref = displayDigits(String(item || ''));
    if (!ref || seen.has(ref)) continue;
    seen.add(ref);
    next.push(ref);
  }
  return next;
}

export function refWasHandedOff(sent: unknown, ref: string): boolean {
  const code = displayDigits(ref);
  if (!code) return false;
  return normalizeSentRefs(sent).includes(code);
}

export function rememberHandedOffRef(sent: unknown, ref: string): string[] {
  const next = normalizeSentRefs(sent);
  const code = displayDigits(ref);
  if (code && !next.includes(code)) next.push(code);
  return next;
}

export function usableRef(ref: string, sent: unknown): string {
  const code = displayDigits(ref);
  if (!code || refWasHandedOff(sent, code)) return '';
  return code;
}

export function mergeSentRefs(...lists: unknown[]): string[] {
  const next: string[] = [];
  for (const list of lists) next.push(...normalizeSentRefs(list));
  return normalizeSentRefs(next);
}
