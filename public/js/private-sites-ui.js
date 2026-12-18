/**
 * Reine hjelpefunksjonar for søk, formatering og kartvisning av eigne private
 * lokalitetar på Artsobservasjonar-sida (`artsobservasjoner.html`).
 */

/**
 * Sjekk om eit lokalitetsobjekt har gyldige WGS84-koordinatar.
 * @param {object} site
 * @returns {boolean}
 */
export function erGyldigLokalitetKoordinat(site) {
  if (!site || site.lat == null || site.lon == null) return false;
  const lat = Number(site.lat);
  const lon = Number(site.lon);
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180
  );
}

/**
 * Filtrer og sorter private lokalitetar alfabetisk etter namn eller kommune.
 * @param {Array} sites
 * @param {string} query
 * @returns {Array}
 */
export function filtrerPrivateLokalitetar(sites, query = '') {
  if (!Array.isArray(sites)) return [];
  const q = String(query || '').trim().toLocaleLowerCase('nb');
  const treff = q
    ? sites.filter((site) => {
        if (!site || typeof site !== 'object') return false;
        const navn = String(site.name || '').toLocaleLowerCase('nb');
        const kommune = String(site.municipality || '').toLocaleLowerCase('nb');
        return navn.includes(q) || kommune.includes(q);
      })
    : [...sites];
  return treff.sort((a, b) =>
    String(a?.name || '').localeCompare(String(b?.name || ''), 'nb')
  );
}

/**
 * Formater WGS84-koordinatar og eventuell nøyaktigheit på norsk (lik AO2).
 * @param {number|string} lat
 * @param {number|string} lon
 * @param {number|string|null|undefined} acc
 * @returns {string}
 */
export function formaterLokalitetKoordinatar(lat, lon, acc = null) {
  const latN = Number(lat);
  const lonN = Number(lon);
  if (!Number.isFinite(latN) || !Number.isFinite(lonN)) return '';
  const nord = latN >= 0 ? 'N' : 'S';
  const ost = lonN >= 0 ? 'Ø' : 'V';
  const fmt = (n) => Math.abs(n).toFixed(6).replace('.', ',');
  const base = `${nord}${fmt(latN)}, ${ost}${fmt(lonN)}`;
  const accN = Number(acc);
  if (acc != null && acc !== '' && Number.isFinite(accN) && accN > 0) {
    return `${base} (±${Math.round(accN)} m)`;
  }
  return base;
}

/**
 * Bygg intern lenkje til fullskjermkartet i Kryss for berre eigne private
 * lokalitetar, sentrert på vald lokalitet dersom ho har koordinatar.
 * @param {object|null|undefined} site
 * @returns {string}
 */
export function byggFullskjermKartUrl(site = null) {
  const params = new URLSearchParams({
    mode: 'private',
    returnTo: '/artsobservasjoner.html',
  });
  if (site && site.id != null && String(site.id).trim() !== '') {
    params.set('focusSiteId', String(site.id).trim());
  }
  if (erGyldigLokalitetKoordinat(site)) {
    params.set('lat', Number(site.lat).toFixed(6));
    params.set('lon', Number(site.lon).toFixed(6));
    params.set('zoom', '15');
  }
  return `/map.html?${params.toString()}`;
}

/**
 * Returner trygg HTTPS-lenkje til lokalitetsadministrasjon på AO2/AO3.
 * @param {object|null|undefined} site
 * @returns {string}
 */
export function byggAoLokalitetLenke(site = null) {
  if (site && site.fraAo3) {
    return 'https://mobil.artsobservasjoner.no/my-sites';
  }
  return 'https://www.artsobservasjoner.no/Site/MySites';
}

/**
 * Legg ved `siteId` når fullskjermkartet sender brukaren tilbake til
 * `artsobservasjoner.html`, slik at lokaliteten blir vald automatisk.
 * @param {string} returnToUrl
 * @param {string|number|null|undefined} locationId
 * @returns {string}
 */
export function byggReturUrlMedSiteId(returnToUrl, locationId) {
  const base = typeof returnToUrl === 'string' && returnToUrl.startsWith('/') && !returnToUrl.startsWith('//')
    ? returnToUrl
    : '/';
  const idStr = locationId != null ? String(locationId).trim() : '';
  if (!idStr) return base;
  try {
    const u = new URL(base, 'https://kryss.local');
    if (u.pathname === '/artsobservasjoner.html') {
      u.searchParams.set('siteId', idStr);
      return `${u.pathname}${u.search}${u.hash}`;
    }
  } catch {
    return base;
  }
  return base;
}

/**
 * Hent gyldige [lat, lon]-punkt for eit eventuelt polygon på lokaliteten.
 * Returnerer tom liste viss lokaliteten ikkje har eit brukande polygon.
 * @param {object} site
 * @returns {Array<[number, number]>}
 */
export function hentLokalitetPolygonLatLng(site) {
  const raa =
    (Array.isArray(site?.polygonCoordinates) && site.polygonCoordinates) ||
    (Array.isArray(site?.raw?.polygonCoordinates) && site.raw.polygonCoordinates) ||
    null;
  if (!raa || raa.length < 3) return [];
  const ut = [];
  for (const p of raa) {
    if (!Array.isArray(p) || p.length < 2) return [];
    const lon = Number(p[0]);
    const lat = Number(p[1]);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return [];
    ut.push([lat, lon]);
  }
  return ut;
}
