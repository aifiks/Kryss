/**
 * Lenkja «Sjå kva andre har sett her» i «Tidlegare sendt». Ho opnar Dagens funn
 * for same lokalitet. Berre lokalitets-ID-en vert sendt med, aldri art, dato,
 * funn eller brukar.
 */

// Dagens funn viser høgst dei siste ti dagane.
const DAGER = 10;

/**
 * Adressen, eller null når lenkja ikkje skal visast.
 * @param {{ siteId?: string|number|null, date?: string }} funn
 * @param {Set<string>|null} egnePrivate - ID-ane til brukaren sine private lokalitetar.
 *   null = veit ikkje, og då vert inga lenkje vist: ID-en kunne røpa ein privat stad.
 * @param {Date} [naa]
 * @returns {string|null}
 */
export function settHerUrl({ siteId, date }, egnePrivate, naa = new Date()) {
  const id = Number(siteId);
  if (!Number.isInteger(id) || id <= 0 || !egnePrivate || egnePrivate.has(String(id))) return null;
  const [aar, mnd, dag] = String(date || '').split('-').map(Number);
  const eldste = new Date(naa.getFullYear(), naa.getMonth(), naa.getDate() - (DAGER - 1));
  if (!(new Date(aar, mnd - 1, dag) >= eldste)) return null;
  return `https://dagens.efugl.no/lokalitet?site=${id}&dager=${DAGER}&fra=kryss`;
}
