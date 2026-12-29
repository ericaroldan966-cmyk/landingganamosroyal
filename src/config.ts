const host = window.location.hostname;
const isLocal = host === 'localhost' || host === '127.0.0.1';

function normalizeWhatsAppLine(value: string): string {
  return String(value || '').replace(/\D/g, '');
}

// Royal panel lines, including Apagadas, so a reactivated line can rotate again.
// The landing only selects numbers from this list that the public API returns as active.
const ROYAL_WHATSAPP_NUMBERS = [
  '5491165525339',
  '5492236978842',
  '5491168712339',
  '5491166226807',
  '5491166226816',
  '5491125620670',
  '5491134264064',
  '5491168711483',
  '5491168705081',
  '5491125326450',
];

// Current Royal actives. Used only when the lines API has never succeeded.
const FALLBACK_WHATSAPP_NUMBERS = [
  '5491125620670',
  '5491168705081',
  '5491125326450',
];

const LAST_ACTIVE_KEY = 'gn_wa_actives';

function allowedLines(numbers: string[]): string[] {
  const allowed = new Set(ROYAL_WHATSAPP_NUMBERS.map(normalizeWhatsAppLine));
  const next: string[] = [];
  const seen = new Set<string>();
  for (const raw of numbers) {
    const number = normalizeWhatsAppLine(raw);
    if (!number || seen.has(number) || !allowed.has(number)) continue;
    seen.add(number);
    next.push(number);
  }
  return next;
}

function readLastSuccessfulLines(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(LAST_ACTIVE_KEY) || '[]') as unknown;
    if (!Array.isArray(raw)) return [];
    return allowedLines(raw.map((item) => String(item || '')));
  } catch {
    return [];
  }
}

function persistLastSuccessfulLines(lines: string[]): void {
  try {
    localStorage.setItem(LAST_ACTIVE_KEY, JSON.stringify(lines));
  } catch {
    /* ignore */
  }
}

let lastSuccessfulLines: string[] = readLastSuccessfulLines();
let activeLines: string[] = lastSuccessfulLines.length
  ? [...lastSuccessfulLines]
  : [...FALLBACK_WHATSAPP_NUMBERS];

function currentLines(): string[] {
  if (activeLines.length) return activeLines;
  if (lastSuccessfulLines.length) return [...lastSuccessfulLines];
  return [...FALLBACK_WHATSAPP_NUMBERS];
}

function keepLastSuccessfulOrFallback(): string[] {
  const last = lastSuccessfulLines.length ? lastSuccessfulLines : readLastSuccessfulLines();
  if (last.length) {
    lastSuccessfulLines = last;
    activeLines = [...last];
    return activeLines;
  }
  activeLines = [...FALLBACK_WHATSAPP_NUMBERS];
  return activeLines;
}

function readStoredLine(): string {
  try {
    const visit = JSON.parse(localStorage.getItem('gn_visit') || '{}') as { wa_line?: string };
    const stored = normalizeWhatsAppLine(String(visit.wa_line || ''));
    // After the live set is known, currentLines() is that set, so a stored inactive line is ignored.
    if (stored && currentLines().includes(stored)) return stored;
  } catch {
    /* ignore */
  }
  return '';
}

function persistLine(line: string): void {
  try {
    const visit = JSON.parse(localStorage.getItem('gn_visit') || '{}') as Record<string, unknown>;
    visit.wa_line = normalizeWhatsAppLine(line);
    localStorage.setItem('gn_visit', JSON.stringify(visit));
  } catch {
    /* ignore */
  }
}

export const CONFIG = {
  TENANT: 'royal' as const,
  PIXEL_ID: (import.meta.env.VITE_PIXEL_ID || '1767312904299608').trim(),
  PIXEL_ID_2: (import.meta.env.VITE_PIXEL_ID_2 || '1075060428238436').trim(),
  API_URL: (import.meta.env.VITE_API_URL || (isLocal ? 'http://localhost:8787' : 'https://apimanualroyal-production.up.railway.app')).replace(/\/$/, ''),
  WHATSAPP_NUMBERS: [...FALLBACK_WHATSAPP_NUMBERS],
  LANDING_URL: import.meta.env.VITE_LANDING_URL || 'https://ericaroldan966-cmyk.github.io/landingappganamos/',
};

export async function refreshWhatsAppLines(): Promise<string[]> {
  const url = CONFIG.API_URL + '/api/whatsapp-lines?tenant=' + CONFIG.TENANT;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 4000);
  try {
    const response = await fetch(url, { headers: { 'X-Tenant': CONFIG.TENANT }, signal: controller.signal });
    if (response.ok) {
      const data = await response.json() as { numbers?: string[] };
      const next = allowedLines((Array.isArray(data.numbers) ? data.numbers : []).map((item) => String(item || '')).filter(Boolean));
      if (next.length) {
        activeLines = next;
        lastSuccessfulLines = next;
        persistLastSuccessfulLines(next);
        return activeLines;
      }
    }
  } catch {
    /* keep last successful actives */
  } finally {
    window.clearTimeout(timer);
  }
  return keepLastSuccessfulOrFallback();
}

export function pickWhatsAppNumber(_ref: string): string {
  const lines = currentLines();
  const existing = readStoredLine();
  if (existing) return existing;
  const line = lines[Math.floor(Date.now() / 250) % lines.length] || '';
  if (line) persistLine(line);
  return line;
}
