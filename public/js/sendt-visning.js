/**
 * Hjelpefunksjonar for «Tidlegare sende» (`public/sendt.html`):
 * - Sjeldenheitsmerke (blå `i` og gul trekant) for publiserte funn
 * - Databehandling og navigasjon for dagsbiletgalleri
 */

import { getCachedRarity, isSkjermingOnlyMessage, normalizeRarityMessages } from './rarity.js';
import { getHordalandRarityBadgeInfo } from './hordaland-rules.js';
import { sjeldenhetsgruppe } from './species-matcher.js?v=0.27.2';
import { visSentArtNavn } from './sendt-handlinger.js?v=0.27.2';

function meldingTekst(msg, fallback) {
  if (!msg) return fallback;
  if (typeof msg === 'string') return msg.trim() || fallback;
  return String(msg.Header ?? msg.header ?? msg.Body ?? msg.body ?? '').trim() || fallback;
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
 * Finn sjeldenheitsmerke (gul trekant = 'rare', blå i = 'scarce') for eit funn
 * i «Tidlegare sende». Brukar berre lokale reglar og lokal cache — ingen ekstra
 * kall mot Artsobservasjonar per rad.
 *
 * Prioritet (same rekkjefølgje som artssøket i `species-search.js`):
 * 1. AO sitt eige `triggeredRules`-varsel på funnet (utanom rein skjerming)
 * 2. Fersk lokal AO-rarity-cache (`ao_rarity_cache_v1`)
 * 3. Lokale Hordaland-reglar (`ao-hordaland-rules.json`) for fugl i Hordaland
 * 4. Eldre lokal AO-rarity-cache
 * 5. Nasjonal `sjeldenhetsgruppe` (`antallFunn` frå `norske_arter.json`)
 *
 * @param {object} funn
 * @param {{ isNynorsk?: boolean }} [opts]
 * @returns {{ level: 'rare'|'scarce', label: string } | null}
 */
export function finnFunnVarselMerke(funn, opts = {}) {
  if (!funn || typeof funn !== 'object') return null;
  const nn = Boolean(opts.isNynorsk);
  const rareFallback = nn ? 'Sjeldan art' : 'Sjelden art';
  const scarceFallback = nn ? 'Sparsam art' : 'Sparsom art';

  // 1. Direkte AO-regelvarsel på sjølve funnet
  const triggered = typeof funn.triggeredRules === 'string' ? funn.triggeredRules.trim() : '';
  if (triggered && !isSkjermingOnlyMessage(triggered, '')) {
    return { level: 'rare', label: triggered };
  }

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

  // 2. Fersk lokal AO-cache
  if (cached && !cached.isStale && cachedNorm) {
    if (cachedNorm.warning) {
      return { level: 'rare', label: meldingTekst(cachedNorm.warning, rareFallback) };
    }
    if (cachedNorm.information) {
      return { level: 'scarce', label: meldingTekst(cachedNorm.information, scarceFallback) };
    }
  }

  // 3. Hordaland-reglar for fugl (respekterer «Vanlig» → null utan nasjonal fallback)
  const erFugl = funn.speciesGroupId == null || String(funn.speciesGroupId) === '8';
  if (erFugl && (funn.municipality || funn.county)) {
    const hordalandBadge = getHordalandRarityBadgeInfo(
      { taxonId, latin: funn.scientificName, scientificName: funn.scientificName },
      siteState,
      dateStr,
    );
    if (hordalandBadge !== undefined) {
      return hordalandBadge;
    }
  }

  // 4. Eldre lokal AO-cache
  if (cached && cachedNorm) {
    if (cachedNorm.warning) {
      return { level: 'rare', label: meldingTekst(cachedNorm.warning, rareFallback) };
    }
    if (cachedNorm.information) {
      return { level: 'scarce', label: meldingTekst(cachedNorm.information, scarceFallback) };
    }
  }

  // 5. Nasjonal sjeldanheitsgruppe for fugl (frå lokal artsliste)
  if (!erFugl) return null;
  if (funn.isSub && !(typeof funn.antallFunn === 'number' && funn.antallFunn > 0)) {
    return null;
  }
  const gruppe = sjeldenhetsgruppe(funn);
  if (gruppe === 2) return { level: 'rare', label: rareFallback };
  if (gruppe === 1) return { level: 'scarce', label: scarceFallback };
  return null;
}

/**
 * Returner HTML for gul trekant ('rare') eller blå `i` ('scarce'), same visuelle
 * uttrykk som `species-search.js`.
 * @param {{ level: 'rare'|'scarce', label: string } | null} badge
 * @returns {string}
 */
export function lagVarselIkonHtml(badge) {
  if (!badge || (badge.level !== 'rare' && badge.level !== 'scarce')) return '';
  const labelAttr = escapeAttr(badge.label || '');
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
  return `<span class="funn-varsel-merke is-${badge.level}" role="img" aria-label="${labelAttr}" title="${labelAttr}">${svg}</span>`;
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
