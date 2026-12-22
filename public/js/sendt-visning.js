/**
 * Hjelpefunksjonar for «Tidlegare sende» (`public/sendt.html`):
 * - Sjeldenheitsmerke (blå `i` og gul trekant) for publiserte funn
 * - Databehandling og navigasjon for dagsbiletgalleri
 */

import { getCachedRarity, isSkjermingOnlyMessage, normalizeRarityMessages } from './rarity.js';
import { getHordalandOfflineAlert, getHordalandRarityBadgeInfo } from './hordaland-rules.js';
import { sjeldenhetsgruppe } from './species-matcher.js';
import { visSentArtNavn } from './sendt-handlinger.js';

function delerAvMelding(msg, fallbackHeader) {
  if (!msg) return { header: fallbackHeader, body: '' };
  if (typeof msg === 'string') {
    const linjer = msg.split('\n').map((s) => s.trim()).filter(Boolean);
    if (!linjer.length) return { header: fallbackHeader, body: '' };
    return { header: linjer[0], body: linjer.slice(1).join('\n') };
  }
  const header = String(msg.Header ?? msg.header ?? '').trim();
  const body = String(msg.Body ?? msg.body ?? '').trim();
  if (!header && !body) return { header: fallbackHeader, body: '' };
  return {
    header: header || fallbackHeader,
    body,
  };
}

function slaaSammenSkjerming(warningMsg, infoMsg) {
  if (!infoMsg || !isSkjermingOnlyMessage(infoMsg)) return warningMsg;
  const w = delerAvMelding(warningMsg, '');
  const i = delerAvMelding(infoMsg, '');
  if (!i.header && !i.body) return warningMsg;
  const deler = [w, i]
    .map((p) => (p.header && p.body ? `${p.header}: ${p.body}` : (p.body || p.header)))
    .filter(Boolean);
  return {
    Header: w.header || i.header,
    Body: deler.join('\n\n'),
  };
}

function escapeAttr(v) {
  return String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function tryggHttpsUrl(v) {
  return typeof v === 'string' && /^https:\/\//i.test(v.trim()) ? v.trim() : '';
}

/**
 * Finn sjeldenheitsvarsel (gul trekant = 'rare', blå i = 'scarce') med full
 * varseltekst (`header` og `body`) slik ho blir vist under registrering.
 * Brukar berre lokale reglar og lokal cache — ingen ekstra kall mot
 * Artsobservasjonar per rad.
 *
 * Prioritet (same rekkjefølgje som artssøket i `species-search.js`):
 * 1. AO sitt eige `triggeredRules`-varsel på funnet (utanom rein skjerming),
 *    berika med lokal AO-cache når den finst
 * 2. Fersk lokal AO-rarity-cache (`ao_rarity_cache_v1`)
 * 3. Lokale Hordaland-reglar (`ao-hordaland-rules.json`) for fugl i Hordaland
 * 4. Eldre lokal AO-rarity-cache
 * 5. Nasjonal `sjeldenhetsgruppe` (`antallFunn` frå `norske_arter.json`)
 *
 * @param {object} funn
 * @param {{ isNynorsk?: boolean }} [opts]
 * @returns {{ level: 'rare'|'scarce', label: string, header: string, body: string } | null}
 */
export function finnFunnVarselDetalj(funn, opts = {}) {
  if (!funn || typeof funn !== 'object') return null;
  const nn = Boolean(opts.isNynorsk);
  const rareFallback = nn ? 'Sjeldan art' : 'Sjelden art';
  const scarceFallback = nn ? 'Sparsam art' : 'Sparsom art';

  const taxonId = funn.taxonId ?? funn.id ?? null;
  const siteId = funn.siteId ?? null;
  const dateStr = typeof funn.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(funn.date) ? funn.date : null;

  const siteState = {
    currentPlaceId: siteId,
    currentPlaceMunicipality: funn.municipality || null,
    currentPlaceCounty: funn.county || null,
    selectedSpeciesGroup: funn.speciesGroupId != null ? String(funn.speciesGroupId) : '8',
  };

  const cached = (taxonId && siteId && dateStr)
    ? getCachedRarity(taxonId, siteId, dateStr, siteState)
    : null;
  const cachedNorm = cached ? normalizeRarityMessages(cached.warning, cached.information) : null;

  const lagAvCache = (level, msg, fallbackHeader) => {
    const deler = delerAvMelding(msg, fallbackHeader);
    return {
      level,
      label: deler.header || deler.body || fallbackHeader,
      header: deler.header,
      body: deler.body,
    };
  };

  // 1. Direkte AO-regelvarsel på sjølve funnet (bruk cacha AO-tekst om tilgjengeleg)
  const triggered = typeof funn.triggeredRules === 'string' ? funn.triggeredRules.trim() : '';
  if (triggered && !isSkjermingOnlyMessage(triggered, '')) {
    if (cachedNorm?.warning) {
      const merged = slaaSammenSkjerming(cachedNorm.warning, cachedNorm.information);
      const deler = delerAvMelding(merged, triggered);
      return {
        level: 'rare',
        label: triggered,
        header: deler.header,
        body: deler.body,
      };
    }
    const deler = delerAvMelding(triggered, rareFallback);
    return {
      level: 'rare',
      label: triggered,
      header: deler.header,
      body: deler.body,
    };
  }

  // 2. Fersk lokal AO-cache (inkludert negativt svar: AO stadfesta ingen varsel/info)
  if (cached && !cached.isStale && cachedNorm) {
    if (cachedNorm.warning) {
      return lagAvCache(
        'rare',
        slaaSammenSkjerming(cachedNorm.warning, cachedNorm.information),
        rareFallback,
      );
    }
    if (cachedNorm.information) {
      return lagAvCache('scarce', cachedNorm.information, scarceFallback);
    }
    return null;
  }

  // 3. Hordaland-reglar for fugl (respekterer «Vanlig» → null utan nasjonal fallback)
  const erFugl = funn.speciesGroupId == null || String(funn.speciesGroupId) === '8';
  if (erFugl && (funn.municipality || funn.county)) {
    const artObj = { taxonId, latin: funn.scientificName, scientificName: funn.scientificName };
    const hordalandBadge = getHordalandRarityBadgeInfo(artObj, siteState, dateStr);
    if (hordalandBadge === null) {
      return null;
    }
    if (hordalandBadge) {
      const offlineAlert = getHordalandOfflineAlert(artObj, siteState, dateStr);
      if (offlineAlert?.msg) {
        const deler = delerAvMelding(offlineAlert.msg, hordalandBadge.label || (hordalandBadge.level === 'rare' ? rareFallback : scarceFallback));
        return {
          level: hordalandBadge.level,
          label: hordalandBadge.label || deler.header,
          header: deler.header,
          body: deler.body,
        };
      }
      return {
        level: hordalandBadge.level,
        label: hordalandBadge.label,
        header: hordalandBadge.label,
        body: '',
      };
    }
  }

  // 4. Eldre lokal AO-cache
  if (cached && cachedNorm) {
    if (cachedNorm.warning) {
      return lagAvCache(
        'rare',
        slaaSammenSkjerming(cachedNorm.warning, cachedNorm.information),
        rareFallback,
      );
    }
    if (cachedNorm.information) {
      return lagAvCache('scarce', cachedNorm.information, scarceFallback);
    }
  }

  // 5. Nasjonal sjeldanheitsgruppe for fugl (frå lokal artsliste)
  if (!erFugl) return null;
  if (funn.isSub && !(typeof funn.antallFunn === 'number' && funn.antallFunn > 0)) {
    return null;
  }
  const gruppe = sjeldenhetsgruppe(funn);
  if (gruppe === 2) {
    return {
      level: 'rare',
      label: rareFallback,
      header: rareFallback,
      body: nn
        ? 'Svært få registreringar nasjonalt (frå lokal artsliste).'
        : 'Svært få registreringer nasjonalt (fra lokal artsliste).',
    };
  }
  if (gruppe === 1) {
    return {
      level: 'scarce',
      label: scarceFallback,
      header: scarceFallback,
      body: nn
        ? 'Få registreringar nasjonalt (frå lokal artsliste).'
        : 'Få registreringer nasjonalt (fra lokal artsliste).',
    };
  }
  return null;
}

/**
 * Finn sjeldenheitsmerke (`{ level, label }`) for eit funn i «Tidlegare sende».
 * @param {object} funn
 * @param {{ isNynorsk?: boolean }} [opts]
 * @returns {{ level: 'rare'|'scarce', label: string } | null}
 */
export function finnFunnVarselMerke(funn, opts = {}) {
  const detalj = finnFunnVarselDetalj(funn, opts);
  if (!detalj) return null;
  return { level: detalj.level, label: detalj.label };
}

/**
 * Returner HTML for trykkbar gul trekant ('rare') eller blå `i` ('scarce'),
 * same visuelle uttrykk som `species-search.js`.
 * @param {{ level: 'rare'|'scarce', label: string, header?: string, body?: string } | null} badge
 * @param {{ panelId?: string }} [opts]
 * @returns {string}
 */
export function lagVarselIkonHtml(badge, opts = {}) {
  if (!badge || (badge.level !== 'rare' && badge.level !== 'scarce')) return '';
  const ariaLabel = escapeAttr(badge.label || badge.header || '');
  const titleTekst = badge.body && badge.body !== badge.header
    ? `${badge.header || badge.label || ''}\n${badge.body}`
    : (badge.header || badge.label || '');
  const titleAttr = escapeAttr(titleTekst);
  const controlsAttr = opts.panelId ? ` aria-controls="${escapeAttr(opts.panelId)}"` : '';
  const svg = badge.level === 'rare'
    ? '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" focusable="false">'
      + '<path d="M10 2 L19 17.5 H1 Z" fill="#facc15" stroke="#ca8a04" stroke-width="1.2" stroke-linejoin="round"/>'
      + '<rect x="9.1" y="7.2" width="1.8" height="5.8" rx="0.9" fill="#1c1917"/>'
      + '<circle cx="10" cy="15" r="1.05" fill="#1c1917"/>'
      + '</svg>'
    : '<svg viewBox="0 0 20 20" width="17" height="17" aria-hidden="true" focusable="false">'
      + '<circle cx="10" cy="10" r="9" fill="#0284c7"/>'
      + '<rect x="9" y="8.2" width="2" height="6.8" rx="1" fill="#ffffff"/>'
      + '<circle cx="10" cy="5.5" r="1.2" fill="#ffffff"/>'
      + '</svg>';
  return `<button type="button" class="funn-varsel-merke is-${badge.level}" data-varsel-toggle aria-expanded="false"${controlsAttr} aria-label="${ariaLabel}" title="${titleAttr}">${svg}</button>`;
}

/**
 * Returner HTML for utfellbar varselboks i same stil som `.rarity-warning`
 * under registrering av funnet.
 * @param {{ level: 'rare'|'scarce', label?: string, header?: string, body?: string } | null} badge
 * @param {{ panelId?: string }} [opts]
 * @returns {string}
 */
export function lagVarselBoksHtml(badge, opts = {}) {
  if (!badge || (badge.level !== 'rare' && badge.level !== 'scarce')) return '';
  const icon = badge.level === 'scarce' ? 'ℹ️' : '⚠️';
  const headerTekst = badge.header || badge.label || '';
  const bodyTekst = badge.body || '';
  const idAttr = opts.panelId ? ` id="${escapeAttr(opts.panelId)}"` : '';
  const headerHtml = headerTekst ? `<strong>${escapeAttr(headerTekst)}</strong>` : '';
  const bodyHtml = bodyTekst ? `<div class="funn-varsel-body">${escapeAttr(bodyTekst)}</div>` : '';
  return `<div${idAttr} class="funn-varsel-boks is-${badge.level}" role="status" hidden>`
    + `<span class="funn-varsel-ikon" aria-hidden="true">${icon}</span>`
    + `<div class="funn-varsel-tekst">${headerHtml}${bodyHtml}</div>`
    + `</div>`;
}

/**
 * Koblar bilete frå `/api/ao-sighting-media` saman med tilhøyrande funn for
 * gallerivisning og miniatyrstripe. Filtrerer bort utrygge URL-ar.
 *
 * @param {Array<object>} images
 * @param {Array<object>} funnListe
 * @returns {Array<{ id: number|null, sightingId: number|string, thumbUrl: string, fullUrl: string, caption: string, speciesName: string, siteName: string, time: string, date: string, url: string }>}
 */
export function byggDagsbildeGalleriListe(images, funnListe) {
  if (!Array.isArray(images) || !images.length) return [];
  const funnMap = new Map();
  for (const f of (Array.isArray(funnListe) ? funnListe : [])) {
    if (f && f.sightingId != null) {
      funnMap.set(String(f.sightingId), f);
    }
  }
  const ut = [];
  for (const img of images) {
    if (!img || typeof img !== 'object') continue;
    const thumbUrl = tryggHttpsUrl(img.thumbUrl) || tryggHttpsUrl(img.fullUrl);
    const fullUrl = tryggHttpsUrl(img.fullUrl) || thumbUrl;
    if (!thumbUrl) continue;
    const funn = funnMap.get(String(img.sightingId));
    ut.push({
      id: img.id ?? null,
      sightingId: img.sightingId,
      thumbUrl,
      fullUrl,
      caption: typeof img.caption === 'string' ? img.caption.trim() : '',
      speciesName: funn ? visSentArtNavn(funn) : '',
      siteName: funn?.siteName || '',
      time: funn?.time || '',
      date: funn?.date || '',
      url: funn ? tryggHttpsUrl(funn.url) : '',
    });
  }
  return ut;
}

export const GALLERI_SYNLEG_KEY = 'sendt_vis_galleri_v1';

/**
 * Les brukarvalet for om biletgalleriet skal visast (standard: på).
 * @param {Storage|null} [storage]
 * @returns {boolean}
 */
export function lesGalleriSynleg(storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    if (!storage || typeof storage.getItem !== 'function') return true;
    return storage.getItem(GALLERI_SYNLEG_KEY) !== '0';
  } catch {
    return true;
  }
}

/**
 * Lagrar brukarvalet for om biletgalleriet skal visast.
 * @param {boolean} synleg
 * @param {Storage|null} [storage]
 */
export function lagreGalleriSynleg(synleg, storage = typeof localStorage !== 'undefined' ? localStorage : null) {
  try {
    if (!storage || typeof storage.setItem !== 'function') return;
    storage.setItem(GALLERI_SYNLEG_KEY, synleg ? '1' : '0');
  } catch {
    // Privat modus eller full lagring skal ikkje hindra brukaren i å skjula galleriet.
  }
}

/**
 * Plukkar ut unike funn-ID-ar som har bilete i gjeldande søkeresultat.
 * @param {Array<object>} funnListe
 * @returns {Array<number|string>}
 */
export function finnFunnMedBildeIder(funnListe) {
  const ut = [];
  const sett = new Set();
  for (const f of (Array.isArray(funnListe) ? funnListe : [])) {
    if (!f || !f.hasImage || !f.sightingId) continue;
    const nokkel = String(f.sightingId);
    if (sett.has(nokkel)) continue;
    sett.add(nokkel);
    ut.push(f.sightingId);
  }
  return ut;
}

/**
 * Byggjer gallerikontekst for både reine datosøk og periodesøk («Siste X dagar»).
 * @param {{ valgtDato?: string|null, dager?: number|string|null }} [opts]
 * @returns {{ dato: string|null, dager: number|null }}
 */
export function byggGalleriKontekst({ valgtDato = null, dager = null } = {}) {
  const dato = typeof valgtDato === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(valgtDato.trim())
    ? valgtDato.trim()
    : null;
  if (dato) return { dato, dager: null };
  const n = Number(dager);
  return {
    dato: null,
    dager: Number.isFinite(n) && n > 0 ? Math.round(n) : 14,
  };
}

/**
 * Rekn ut neste galleriindeks med rundgang i begge retningar.
 * @param {number} gjeldende
 * @param {number} delta
 * @param {number} lengde
 * @returns {number}
 */
export function nesteGalleriIndeks(gjeldende, delta, lengde) {
  if (!Number.isFinite(lengde) || lengde <= 0) return 0;
  const start = Number.isFinite(gjeldende) ? gjeldende : 0;
  return ((start + delta) % lengde + lengde) % lengde;
}

export const GALLERI_MIN_ZOOM = 1;
export const GALLERI_MAKS_ZOOM = 5;
export const GALLERI_DOBBELTTRYKK_ZOOM = 2.5;

/**
 * Klemmar zoomfaktor og forskyving innanfor ramma slik at biletet aldri
 * glir utanfor synsfeltet når me knipezoomar eller panorerer.
 *
 * @param {{ scale?: number, tx?: number, ty?: number }} tilstand
 * @param {{ rammeBredde?: number, rammeHoyde?: number, bildeBredde?: number, bildeHoyde?: number }} [maal]
 * @returns {{ scale: number, tx: number, ty: number }}
 */
export function klemGalleriTransform(tilstand, maal = {}) {
  const raaScale = Number.isFinite(tilstand?.scale) ? tilstand.scale : GALLERI_MIN_ZOOM;
  const scale = Math.max(GALLERI_MIN_ZOOM, Math.min(GALLERI_MAKS_ZOOM, raaScale));
  if (scale <= GALLERI_MIN_ZOOM + 0.001) {
    return { scale: GALLERI_MIN_ZOOM, tx: 0, ty: 0 };
  }
  const rammeB = Number.isFinite(maal.rammeBredde) && maal.rammeBredde > 0 ? maal.rammeBredde : 0;
  const rammeH = Number.isFinite(maal.rammeHoyde) && maal.rammeHoyde > 0 ? maal.rammeHoyde : 0;
  const bildeB = Number.isFinite(maal.bildeBredde) && maal.bildeBredde > 0 ? maal.bildeBredde : rammeB;
  const bildeH = Number.isFinite(maal.bildeHoyde) && maal.bildeHoyde > 0 ? maal.bildeHoyde : rammeH;
  const maksTx = rammeB > 0 ? Math.max(0, (bildeB * scale - rammeB) / 2) : 0;
  const maksTy = rammeH > 0 ? Math.max(0, (bildeH * scale - rammeH) / 2) : 0;
  const raaTx = Number.isFinite(tilstand?.tx) ? tilstand.tx : 0;
  const raaTy = Number.isFinite(tilstand?.ty) ? tilstand.ty : 0;
  return {
    scale,
    tx: Math.max(-maksTx, Math.min(maksTx, raaTx)),
    ty: Math.max(-maksTy, Math.min(maksTy, raaTy)),
  };
}

/**
 * Reknar ut ny zoom- og panoreringsposisjon rundt eit fokuspunkt (målt frå
 * midten av biletramma), t.d. ved dobbelttrykk, mushjul eller +/- knappar.
 *
 * @param {{ scale?: number, tx?: number, ty?: number }} tilstand
 * @param {number} nyScale
 * @param {{ x?: number, y?: number }} [fokus]
 * @param {{ rammeBredde?: number, rammeHoyde?: number, bildeBredde?: number, bildeHoyde?: number }} [maal]
 * @returns {{ scale: number, tx: number, ty: number }}
 */
export function beregnZoomRundtPunkt(tilstand, nyScale, fokus = { x: 0, y: 0 }, maal = {}) {
  const s0 = Number.isFinite(tilstand?.scale) && tilstand.scale > 0 ? tilstand.scale : GALLERI_MIN_ZOOM;
  const tx0 = Number.isFinite(tilstand?.tx) ? tilstand.tx : 0;
  const ty0 = Number.isFinite(tilstand?.ty) ? tilstand.ty : 0;
  const s1 = Math.max(GALLERI_MIN_ZOOM, Math.min(GALLERI_MAKS_ZOOM, Number(nyScale) || GALLERI_MIN_ZOOM));
  if (s1 <= GALLERI_MIN_ZOOM + 0.001) {
    return { scale: GALLERI_MIN_ZOOM, tx: 0, ty: 0 };
  }
  const fx = Number.isFinite(fokus?.x) ? fokus.x : 0;
  const fy = Number.isFinite(fokus?.y) ? fokus.y : 0;
  const tx1 = fx - ((fx - tx0) / s0) * s1;
  const ty1 = fy - ((fy - ty0) / s0) * s1;
  return klemGalleriTransform({ scale: s1, tx: tx1, ty: ty1 }, maal);
}

/**
 * Reknar ut ny zoom- og panoreringsposisjon ved tofinger-knipezoom.
 * Held biletpunktet under startmidtpunktet fast under det nye midtpunktet,
 * slik at brukaren både kan knipa inn/ut og flytta biletet i same rørsle.
 *
 * @param {{ scale?: number, tx?: number, ty?: number }} startTilstand
 * @param {{ x?: number, y?: number }} startMidt
 * @param {{ x?: number, y?: number }} noMidt
 * @param {number} startAvstand
 * @param {number} noAvstand
 * @param {{ rammeBredde?: number, rammeHoyde?: number, bildeBredde?: number, bildeHoyde?: number }} [maal]
 * @returns {{ scale: number, tx: number, ty: number }}
 */
export function beregnKnipeTransform(startTilstand, startMidt, noMidt, startAvstand, noAvstand, maal = {}) {
  if (!Number.isFinite(startAvstand) || startAvstand <= 0) {
    return klemGalleriTransform(startTilstand, maal);
  }
  const s0 = Number.isFinite(startTilstand?.scale) && startTilstand.scale > 0 ? startTilstand.scale : GALLERI_MIN_ZOOM;
  const tx0 = Number.isFinite(startTilstand?.tx) ? startTilstand.tx : 0;
  const ty0 = Number.isFinite(startTilstand?.ty) ? startTilstand.ty : 0;
  const faktor = Number.isFinite(noAvstand) && noAvstand > 0 ? (noAvstand / startAvstand) : 1;
  const s1 = Math.max(GALLERI_MIN_ZOOM, Math.min(GALLERI_MAKS_ZOOM, s0 * faktor));
  if (s1 <= GALLERI_MIN_ZOOM + 0.001) {
    return { scale: GALLERI_MIN_ZOOM, tx: 0, ty: 0 };
  }
  const p0x = Number.isFinite(startMidt?.x) ? startMidt.x : 0;
  const p0y = Number.isFinite(startMidt?.y) ? startMidt.y : 0;
  const p1x = Number.isFinite(noMidt?.x) ? noMidt.x : p0x;
  const p1y = Number.isFinite(noMidt?.y) ? noMidt.y : p0y;
  const tx1 = p1x - ((p0x - tx0) / s0) * s1;
  const ty1 = p1y - ((p0y - ty0) / s0) * s1;
  return klemGalleriTransform({ scale: s1, tx: tx1, ty: ty1 }, maal);
}

/**
 * Formaterer zoomfaktor for visning på merkelapp (t.d. «2,5×» eller «2×»).
 * @param {number} scale
 * @returns {string}
 */
export function formaterZoomFaktor(scale) {
  const s = Number.isFinite(scale) && scale > 0 ? scale : 1;
  const runda = Math.round(s * 10) / 10;
  const tekst = Number.isInteger(runda) ? String(runda) : runda.toFixed(1).replace('.', ',');
  return `${tekst}×`;
}

