import { useEffect, useRef, useState, type MouseEvent } from 'react';
import { postBeacon, postJson, postJsonRetry, postLeadKeepalive, buildWhatsAppUrl } from './lib/api';
import { refreshWhatsAppLines } from './config';
import { initPixel, trackBrowserLead, trackBrowserCheckout } from './lib/pixel';
import DepthText from './components/DepthText';
import SpecularButton from './components/SpecularButton';
import { captureVisit, clearSpentRef, isValidRef, markRefHandedOff, refreshCookies, saveStored, unwrapDisplayCode, visitPayload, type VisitData } from './lib/visit';
import { usableRef } from './lib/ref-once';

type LeadResult = { ok?: boolean; ref?: string; already_sent?: boolean; saved?: boolean; lost?: boolean };

function confirmedLeadRef(result: LeadResult | null, leadRef: string): boolean {
  if (!result || result.ok === false || result.already_sent || result.lost === true || result.saved === false || !result.ref) return false;
  return unwrapDisplayCode(String(result.ref)) === leadRef;
}

function confirmedClosedLead(result: LeadResult | null, leadRef: string): boolean {
  if (!result) return false;
  if (result.already_sent || result.lost === true || result.saved === false) return true;
  if (result.ok === false) return false;
  const answeredRef = result.ref ? unwrapDisplayCode(String(result.ref)) : '';
  return Boolean(answeredRef && answeredRef !== leadRef && /^\d{1,10}$/.test(answeredRef));
}

const VISIT_TIMEOUT_MS = 10000;

export default function App() {
  const visitRef = useRef<VisitData>(captureVisit());
  const visitLock = useRef<Promise<string> | null>(null);
  const pendingLeadPayload = useRef<Record<string, unknown> | null>(null);
  const [busy, setBusy] = useState(false);
  const [ctaError, setCtaError] = useState('');

  function applyRef(ref: string, replace = false): string {
    visitRef.current = clearSpentRef(visitRef.current);
    const next = usableRef(unwrapDisplayCode(String(ref || '').trim()), visitRef.current.wa_sent_refs);
    if (!isValidRef(next)) return '';
    const current = visitRef.current.ref;
    if (!replace && visitRef.current.ref_confirmed && usableRef(current, visitRef.current.wa_sent_refs)) return current;
    if (current && current !== next) visitRef.current.lead_sent = false;
    visitRef.current.ref = next;
    visitRef.current.ref_confirmed = true;
    saveStored(visitRef.current);
    return next;
  }

  async function ensurePerson(revalidate = false): Promise<string> {
    visitRef.current = clearSpentRef(visitRef.current);
    const confirmed = visitRef.current.ref_confirmed && usableRef(visitRef.current.ref, visitRef.current.wa_sent_refs)
      ? visitRef.current.ref
      : '';
    if (confirmed && !revalidate && visitLock.current === null) return confirmed;
    if (!visitLock.current) {
      visitLock.current = (async () => {
        const visit = refreshCookies(clearSpentRef(visitRef.current));
        visitRef.current = visit;
        const stored = visit.ref_confirmed && usableRef(visit.ref, visit.wa_sent_refs) ? visit.ref : '';
        const result = await postJsonRetry<LeadResult>('/api/visit', visitPayload(visit), 4, {
          timeoutMs: VISIT_TIMEOUT_MS,
        });
        if (result?.ref) {
          const fresh = applyRef(result.ref, true);
          if (fresh) return fresh;
          visitRef.current = clearSpentRef(visitRef.current);
          const isolated = {
            ...visitPayload(visitRef.current),
            ref: '',
            fbp: '',
          };
          const retry = await postJsonRetry<LeadResult>('/api/visit', isolated, 2, {
            timeoutMs: VISIT_TIMEOUT_MS,
          });
          visitRef.current = refreshCookies(visitRef.current);
          if (retry?.ref) return applyRef(retry.ref, true);
          return '';
        }
        if (stored && !revalidate) return stored;
        return '';
      })().finally(() => {
        visitLock.current = null;
      });
    }
    return visitLock.current;
  }

  async function requestFreshRef(blockedRef = ''): Promise<string> {
    visitRef.current = clearSpentRef(visitRef.current);
    visitRef.current.ref = '';
    visitRef.current.ref_confirmed = false;
    visitRef.current.lead_sent = false;
    saveStored(visitRef.current);
    for (let i = 0; i < 2; i += 1) {
      const isolated = {
        ...visitPayload(visitRef.current),
        ref: '',
        fbp: '',
        fbc: '',
      };
      const retry = await postJsonRetry<LeadResult>('/api/visit', isolated, 2, {
        timeoutMs: VISIT_TIMEOUT_MS,
      });
      visitRef.current = refreshCookies(visitRef.current);
      if (!retry?.ref) continue;
      const fresh = applyRef(retry.ref, true);
      if (fresh && fresh !== blockedRef) return fresh;
      visitRef.current.ref = '';
      visitRef.current.ref_confirmed = false;
      visitRef.current.lead_sent = false;
      saveStored(visitRef.current);
    }
    return '';
  }

  useEffect(() => {
    const visit = refreshCookies(visitRef.current);
    visitRef.current = visit;
    void refreshWhatsAppLines();
    void ensurePerson(true).then((ref) => {
      initPixel(ref ? 'pv_' + ref : undefined);
    });
    const flushVisit = () => {
      visitRef.current = clearSpentRef(visitRef.current);
      if (!visitRef.current.ref_confirmed || !usableRef(visitRef.current.ref, visitRef.current.wa_sent_refs)) return;
      postBeacon('/api/visit', visitPayload(visitRef.current));
    };
    const flushLead = () => {
      if (!pendingLeadPayload.current) return;
      const payload = pendingLeadPayload.current;
      pendingLeadPayload.current = null;
      postLeadKeepalive(payload);
      postBeacon('/api/lead', payload);
    };
    const onPageHide = () => {
      flushLead();
      flushVisit();
    };
    window.addEventListener('pagehide', onPageHide);
    const onVisibility = () => {
      if (document.hidden) flushVisit();
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', onPageHide);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  function confirmLead(ref: string): void {
    visitRef.current = clearSpentRef(visitRef.current);
    if (visitRef.current.lead_sent) return;
    trackBrowserLead('lead_' + ref);
    trackBrowserCheckout('ic_' + ref);
    visitRef.current.lead_sent = true;
    saveStored(visitRef.current);
  }

  async function persistLead(): Promise<LeadResult | null> {
    let blockedRef = '';
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const savedRef = blockedRef ? await requestFreshRef(blockedRef) : await ensurePerson(true);
      visitRef.current = clearSpentRef(visitRef.current);
      if (!usableRef(savedRef, visitRef.current.wa_sent_refs) || (blockedRef && savedRef === blockedRef)) return null;
      const current = refreshCookies(visitRef.current);
      visitRef.current = current;
      if (!usableRef(current.ref, current.wa_sent_refs)) return null;
      const leadRef = current.ref;
      const eventId = 'lead_' + leadRef;
      const payload = { ...visitPayload(current), event_id: eventId };
      pendingLeadPayload.current = payload;
      let result: LeadResult | null = null;
      for (let i = 0; i < 3; i += 1) {
        result = await postJson<LeadResult>('/api/lead', payload, {
          timeoutMs: 8000,
          keepalive: true,
        });
        if (confirmedLeadRef(result, leadRef) || confirmedClosedLead(result, leadRef)) break;
        if (i < 2) await new Promise((resolve) => setTimeout(resolve, 400 * (i + 1)));
      }
      visitRef.current = clearSpentRef(visitRef.current);
      if (confirmedLeadRef(result, leadRef) && usableRef(leadRef, visitRef.current.wa_sent_refs)) {
        confirmLead(leadRef);
        pendingLeadPayload.current = null;
        return result;
      }
      if (confirmedClosedLead(result, leadRef)) {
        visitRef.current = markRefHandedOff(visitRef.current, leadRef);
        pendingLeadPayload.current = null;
        if (attempt === 0) {
          blockedRef = leadRef;
          continue;
        }
        return null;
      }
      pendingLeadPayload.current = null;
      return null;
    }
    return null;
  }

  function goToWhatsApp(ref: string): boolean {
    visitRef.current = clearSpentRef(visitRef.current);
    if (!usableRef(ref, visitRef.current.wa_sent_refs)) return false;
    const wa = buildWhatsAppUrl(ref);
    if (!wa) return false;
    try {
      const stored = JSON.parse(localStorage.getItem('gn_visit') || '{}') as { wa_line?: string };
      if (stored.wa_line) visitRef.current.wa_line = stored.wa_line;
    } catch {
      /* ignore */
    }
    visitRef.current = markRefHandedOff(visitRef.current, ref);
    window.location.assign(wa);
    return true;
  }

  async function onCtaClick(event: MouseEvent<HTMLElement>) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    setBusy(true);
    setCtaError('');
    try {
      const linesPromise = refreshWhatsAppLines();
      const result = await persistLead();
      const lines = await linesPromise;
      const ref = result?.ref && !result.already_sent && result.lost !== true && result.saved !== false ? applyRef(result.ref, true) : '';
      if (ref && result?.ref && unwrapDisplayCode(result.ref) !== ref) {
        setCtaError('No pudimos generar tu código. Tocá de nuevo para reintentar.');
        return;
      }
      if (!usableRef(ref, visitRef.current.wa_sent_refs)) {
        setCtaError('No pudimos generar tu código. Tocá de nuevo para reintentar.');
        return;
      }
      if (!lines.length) {
        setCtaError('Todavía no hay una línea de WhatsApp activa. Probá de nuevo en un rato.');
        return;
      }
      if (!goToWhatsApp(ref)) {
        setCtaError('No pudimos generar tu código. Tocá de nuevo para reintentar.');
      }
    } finally {
      setBusy(false);
    }
  }


  return (
    <>
      <main>
        <div className="promo-plain" aria-label="100% de beneficio. Duplica tu carga">
          <p>100% DE BENEFICIO</p>
          <p>DUPLICA TU CARGA!!!</p>
        </div>
        <p className="logo" aria-label="Ganamos.net">
          G
          <svg viewBox="0 0 64 64" aria-hidden="true">
            <path fill="#c084fc" d="M32 4C18 22 8 30 8 42c0 9 7 16 16 16 4.2 0 8-1.8 10-5.2C36 56.2 39.8 58 44 58c9 0 16-7 16-16C60 30 50 22 32 4zm-3.2 54 3.2-10 3.2 10H28.8z" />
          </svg>
          NAMOS<span className="net">.NET</span>
        </p>
        <p className="badge">JUGÁ ONLINE</p>
        <h1 className="hero-title">
          <DepthText
            text="BONU$ DE"
            faceColor="#f0abfc"
            depthColor="#c026d3"
            fontSize="1em"
            fontWeight={800}
            layers={8}
            depth={1.8}
            tilt={7.5}
            shadow={false}
          />
          <DepthText
            text="BIENVENIDA!"
            faceColor="#f0abfc"
            depthColor="#c026d3"
            fontSize="1em"
            fontWeight={800}
            layers={8}
            depth={1.8}
            tilt={7.5}
            shadow={false}
          />
        </h1>
        <p className="sub">DIVERTITE OFICIALMENTE CON NOSOTROS, SIN VUELTAS!</p>
        <div className="cta-block">
          <p className="benefit">100% DE BENEFICIO</p>
          <SpecularButton
            type="button"
            ariaLabel="Activar beneficio"
            className={busy ? 'specular-cta is-busy' : 'specular-cta'}
            size="lg"
            radius={14}
            textColor="#ffffff"
            disabled={busy}
            onClick={onCtaClick}
          >
            <span className="wa" aria-hidden="true">
              <svg viewBox="0 0 24 24">
                <path fill="#fff" d="M12 2C6.5 2 2 6.5 2 12c0 1.8.5 3.4 1.3 4.9L2 22l5.3-1.3A10 10 0 0 0 22 12C22 6.5 17.5 2 12 2zm5.8 14.4c-.2.7-1.2 1.2-1.9 1.4-.5.1-1.2.2-3.5-.7-2.9-1.2-4.8-4.2-4.9-4.4-.2-.2-1.3-1.7-1.3-3.3 0-1.5.8-2.3 1.1-2.6.3-.3.6-.4.8-.4h.6c.2 0 .4 0 .6.5.2.6.8 2 .8 2.1s.1.3 0 .5l-.4.7c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.2 1.4 2.5 1.5.3.1.5.1.7-.1l.8-1c.2-.2.4-.2.6-.1.3.1 1.7.8 2 .9.3.1.5.2.6.3.1.2.1.8-.1 1.5z" />
              </svg>
            </span>
            ACTIVAR BENEFICIO
          </SpecularButton>
          {ctaError ? <p className="sub" role="alert">{ctaError}</p> : null}
        </div>
      </main>
    </>
  );
}
