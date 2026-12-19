import { CONFIG, pickWhatsAppNumber } from '../config';
import { whatsappCode, unwrapDisplayCode } from './visit';

function apiUrl(path: string): string {
  return CONFIG.API_URL ? CONFIG.API_URL + path : '';
}

type PostOptions = {
  timeoutMs?: number;
  keepalive?: boolean;
};

export type JsonResult<T> = {
  ok: boolean;
  status: number;
  data: T | null;
};

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function requestJson<T>(path: string, body: unknown, options: PostOptions = {}): Promise<JsonResult<T>> {
  const url = apiUrl(path);
  if (!url) return { ok: false, status: 0, data: null };
  const timeoutMs = options.timeoutMs ?? 10000;
  const keepalive = Boolean(options.keepalive);
  const controller = keepalive ? null : new AbortController();
  let timer = 0;
  const timeoutPromise = new Promise<JsonResult<T>>((resolve) => {
    timer = window.setTimeout(() => {
      if (controller) controller.abort();
      console.warn('[API]', path, 'timeout', timeoutMs + 'ms');
      resolve({ ok: false, status: 0, data: null });
    }, timeoutMs);
  });
  try {
    const fetchPromise = fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant': CONFIG.TENANT },
      body: JSON.stringify(body),
      signal: controller?.signal,
      keepalive,
    }).then(async (response) => {
      const text = await response.text();
      let data: T | null = null;
      if (text) {
        try {
          const parsed = JSON.parse(text) as T;
          data = parsed && typeof parsed === 'object' ? parsed : null;
        } catch {
          console.warn('[API]', path, 'invalid JSON', response.status);
        }
      }
      if (!response.ok) {
        console.warn('[API]', path, response.status, text.slice(0, 180));
        return { ok: false, status: response.status, data };
      }
      return { ok: true, status: response.status, data };
    }).catch((error: unknown) => {
      const name = error instanceof Error ? error.name : 'error';
      if (name !== 'AbortError') console.warn('[API]', path, name);
      return { ok: false, status: 0, data: null };
    });
    return await Promise.race([fetchPromise, timeoutPromise]);
  } finally {
    window.clearTimeout(timer);
  }
}

export async function postJson<T>(path: string, body: unknown, options: PostOptions = {}): Promise<T | null> {
  const result = await requestJson<T>(path, body, options);
  return result.ok ? result.data : null;
}

export async function postJsonRetry<T extends { ref?: string }>(
  path: string,
  body: unknown,
  attempts = 5,
  options: PostOptions = {},
): Promise<T | null> {
  for (let i = 0; i < attempts; i++) {
    const result = await requestJson<T>(path, body, options);
    if (result.ok && result.data?.ref) return result.data;
    const delay = result.status === 503 ? 800 * (i + 1) : 400 * (i + 1);
    await sleep(delay);
  }
  console.warn('[API]', path, 'failed after', attempts, 'attempts');
  return null;
}

export function postBeacon(path: string, body: unknown): boolean {
  const url = apiUrl(path);
  if (!url || typeof navigator === 'undefined' || !navigator.sendBeacon) return false;
  try {
    return navigator.sendBeacon(url, new Blob([JSON.stringify(body)], { type: 'text/plain' }));
  } catch {
    return false;
  }
}

/** Fire-and-forget lead that should survive navigation to WhatsApp. */
export function postLeadKeepalive(body: unknown): void {
  const url = apiUrl('/api/lead');
  if (!url) return;
  try {
    void fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Tenant': CONFIG.TENANT },
      body: JSON.stringify(body),
      keepalive: true,
    });
  } catch {
    postBeacon('/api/lead', body);
  }
}

export function buildWhatsAppUrl(ref: string): string {
  const code = unwrapDisplayCode(ref);
  if (!/^\d{1,10}$/.test(code)) return '';
  const text = 'Hola, quiero más información. ' + whatsappCode(code) + ' quiero mi beneficio';
  return 'https://wa.me/' + pickWhatsAppNumber(code) + '?text=' + encodeURIComponent(text);
}
