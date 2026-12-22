import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { onRequest, STANDARD_API_ORIGIN, finnApiOrigin } from '../../functions/_proxy.js';

const ROOT = path.resolve(__dirname, '../..');

describe('Cloudflare Pages proxy (functions/_proxy.js)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('eksporterer onRequest frå alle proxy-rutene', async () => {
    for (const rel of [
      'functions/api/[[path]].js',
      'functions/d/[[path]].js',
      'functions/s/[[path]].js',
      'functions/health.js',
    ]) {
      const mod = await import(path.join(ROOT, rel));
      expect(typeof mod.onRequest).toBe('function');
    }
    const headersFile = fs.readFileSync(path.join(ROOT, 'public/_headers'), 'utf-8');
    expect(headersFile).toContain('/sw.js');
    expect(headersFile).toContain('no-cache');
  });

  it('brukar standard API_ORIGIN og validerer protokoll', () => {
    expect(finnApiOrigin({})).toBe(STANDARD_API_ORIGIN);
    expect(finnApiOrigin({ API_ORIGIN: 'https://staging-api.kryss.ifix.no/' })).toBe('https://staging-api.kryss.ifix.no');
    expect(() => finnApiOrigin({ API_ORIGIN: 'ftp://example.com' })).toThrow();
  });

  it('vidaresender GET med query, stripping av hop-by-hop og X-Forwarded-headerar', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response('{"status":"ok"}', {
        status: 200,
        headers: {
          'Content-Type': 'application/json',
          'Connection': 'keep-alive',
          'Content-Encoding': 'gzip',
          'Content-Length': '999',
        },
      }),
    );

    const req = new Request('https://kryss.ifix.no/api/species?search=meis', {
      method: 'GET',
      headers: {
        'CF-Connecting-IP': '203.0.113.7',
        'X-AO-Username': 'testbrukar',
        'Connection': 'keep-alive',
      },
    });

    const resp = await onRequest({ request: req, env: {} });
    expect(resp.status).toBe(200);
    expect(await resp.json()).toEqual({ status: 'ok' });
    expect(resp.headers.get('connection')).toBeNull();
    expect(resp.headers.get('content-encoding')).toBeNull();
    expect(resp.headers.get('content-length')).toBeNull();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [malUrl, init] = fetchSpy.mock.calls[0];
    expect(malUrl).toBe('https://api.kryss.ifix.no/api/species?search=meis');
    expect(init.method).toBe('GET');
    expect(init.redirect).toBe('manual');
    expect(init.headers.get('x-forwarded-host')).toBe('kryss.ifix.no');
    expect(init.headers.get('x-forwarded-proto')).toBe('https');
    expect(init.headers.get('x-forwarded-for')).toBe('203.0.113.7');
    expect(init.headers.get('x-ao-username')).toBe('testbrukar');
    expect(init.headers.get('connection')).toBeNull();
  });

  it('strippar Origin berre for ekte same-origin utan Sec-Fetch-Site', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(
      async () => new Response('ok', { status: 200 }),
    );

    const sameOriginReq = new Request('https://kryss.ifix.no/api/arbeidsliste-overforing/innlogging', {
      method: 'POST',
      headers: { Origin: 'https://kryss.ifix.no' },
      body: '{}',
    });
    await onRequest({ request: sameOriginReq, env: { API_ORIGIN: 'https://api.kryss.ifix.no' } });
    expect(fetchSpy.mock.calls[0][1].headers.get('origin')).toBeNull();

    const crossOriginReq = new Request('https://kryss.ifix.no/api/arbeidsliste-overforing/innlogging', {
      method: 'POST',
      headers: { Origin: 'https://evil.example' },
      body: '{}',
    });
    await onRequest({ request: crossOriginReq, env: {} });
    expect(fetchSpy.mock.calls[1][1].headers.get('origin')).toBe('https://evil.example');
  });

  it('returnerer 502 JSON for /api/* og tekst for /d/* ved nettverksfeil', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('timeout'));

    const apiResp = await onRequest({
      request: new Request('https://kryss.ifix.no/api/ao-status'),
      env: {},
    });
    expect(apiResp.status).toBe(502);
    expect(apiResp.headers.get('content-type')).toContain('application/json');
    expect((await apiResp.json()).ok).toBe(false);

    const shareResp = await onRequest({
      request: new Request('https://kryss.ifix.no/d/test-tur'),
      env: {},
    });
    expect(shareResp.status).toBe(502);
    expect(shareResp.headers.get('content-type')).toContain('text/plain');
  });
});
