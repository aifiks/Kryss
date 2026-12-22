/**
 * Felles proxy-funksjon for Cloudflare Pages Functions.
 *
 * Vidaresender /api/*, /d/*, /s/* og /health frå Pages (t.d. kryss.ifix.no)
 * til Python-backenden (standard: https://api.kryss.ifix.no), slik at
 * frontenden held seg på same opphav og kan bruka relative kall utan CORS-trøbbel.
 *
 * Valfritt miljøoppsett i Cloudflare Pages:
 *   API_ORIGIN=https://api.kryss.ifix.no  (eller staging-URL)
 */

const STANDARD_API_ORIGIN = 'https://api.kryss.ifix.no';

const HOP_BY_HOP_HEADERS = [
  'connection',
  'keep-alive',
  'proxy-authenticate',
  'proxy-authorization',
  'te',
  'trailer',
  'transfer-encoding',
  'upgrade',
  'host',
];

function finnApiOrigin(env) {
  const raa = (env && typeof env.API_ORIGIN === 'string' ? env.API_ORIGIN : '').trim();
  const kandidat = (raa || STANDARD_API_ORIGIN).replace(/\/+$/, '');
  const url = new URL(kandidat);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') {
    throw new Error('Ugyldig API_ORIGIN-protokoll');
  }
  return url.origin;
}

function lagProxyHeaders(request, innUrl) {
  const ut = new Headers(request.headers);
  for (const navn of HOP_BY_HOP_HEADERS) {
    ut.delete(navn);
  }

  // Sikre at backenden ser rett opphav og klient-IP bak proxyen
  ut.set('X-Forwarded-Host', innUrl.host);
  ut.set('X-Forwarded-Proto', innUrl.protocol.replace(':', ''));

  const cfIp = request.headers.get('CF-Connecting-IP');
  if (cfIp) {
    const eksisterande = request.headers.get('X-Forwarded-For');
    if (!eksisterande) {
      ut.set('X-Forwarded-For', cfIp);
    }
  }

  // Dersom førespurnaden faktisk var same-origin mot Pages og eldre nettlesar
  // manglar Sec-Fetch-Site, fjernar me Origin slik at CSRF-sjekken i server.py
  // (arbeidsliste-overføring) ikkje avviser henne. Cross-origin-førespurnader
  // rører me ikkje, så server.py framleis blokkerer dei.
  const secFetchSite = request.headers.get('Sec-Fetch-Site');
  const origin = request.headers.get('Origin');
  if (!secFetchSite && origin && origin.toLowerCase() === innUrl.origin.toLowerCase()) {
    ut.delete('Origin');
  }

  return ut;
}

function lagSvarHeaders(upstreamHeaders, metode) {
  const ut = new Headers(upstreamHeaders);
  for (const navn of HOP_BY_HOP_HEADERS) {
    ut.delete(navn);
  }
  // fetch() pakkar opp komprimerte svar automatisk; fjern encoding/length då
  // så nettlesaren ikkje prøver å pakka opp to gonger.
  if (metode !== 'HEAD' && upstreamHeaders.has('content-encoding')) {
    ut.delete('content-encoding');
    ut.delete('content-length');
  }
  return ut;
}

export async function onRequest(context) {
  const { request, env } = context;
  const innUrl = new URL(request.url);

  let apiOrigin;
  try {
    apiOrigin = finnApiOrigin(env);
  } catch {
    return new Response(
      JSON.stringify({ ok: false, error: 'Ugyldig API_ORIGIN-konfigurasjon.' }),
      { status: 500, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
    );
  }

  const malUrl = new URL(innUrl.pathname + innUrl.search, apiOrigin);
  if (malUrl.origin !== apiOrigin) {
    return new Response(
      JSON.stringify({ ok: false, error: 'Ugyldig sti.' }),
      { status: 400, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
    );
  }

  const metode = request.method.toUpperCase();
  const headers = lagProxyHeaders(request, innUrl);
  const harKropp = metode !== 'GET' && metode !== 'HEAD';

  const fetchInit = {
    method: metode,
    headers,
    redirect: 'manual',
  };
  if (harKropp && request.body != null) {
    fetchInit.body = request.body;
    fetchInit.duplex = 'half';
  }

  try {
    const upstream = await fetch(malUrl.toString(), fetchInit);
    const svarHeaders = lagSvarHeaders(upstream.headers, metode);
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: svarHeaders,
    });
  } catch {
    const erApi = innUrl.pathname.startsWith('/api/') || innUrl.pathname === '/health';
    if (erApi) {
      return new Response(
        JSON.stringify({ ok: false, error: 'Fekk ikkje kontakt med backend-tenaren.' }),
        { status: 502, headers: { 'Content-Type': 'application/json; charset=utf-8' } },
      );
    }
    return new Response('Fekk ikkje kontakt med backend-tenaren.', {
      status: 502,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  }
}

export { STANDARD_API_ORIGIN, finnApiOrigin };
