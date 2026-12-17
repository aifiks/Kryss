/**
 * Filtrering av artslista på «Mine fugleartar» (public/mine-arter.html).
 * Halden som rein funksjon utan DOM-avhengigheiter så ho er lett å testa.
 */

/**
 * Filtrerer `arter` fortløpande utan omsyn til store/små bokstavar.
 * Treffer på visingsnamn, nynorsk/bokmål-namn og vitskapleg namn.
 *
 * @param {Array<object>} arter
 * @param {string} query
 * @param {(art: object) => string} [visingsnavnFn]
 * @returns {Array<object>}
 */
export function filtrerMineArter(arter, query, visingsnavnFn = null) {
  if (!Array.isArray(arter)) return [];
  const q = String(query || '').trim().toLowerCase();
  if (!q) return arter;

  return arter.filter((art) => {
    if (!art || typeof art !== 'object') return false;
    const kandidatar = [
      typeof visingsnavnFn === 'function' ? visingsnavnFn(art) : '',
      art.navn,
      art.nameNob,
      art.nameNno,
      art.nynorsk,
      art.latin,
      art.scientificName,
    ];
    return kandidatar.some((v) => typeof v === 'string' && v.toLowerCase().includes(q));
  });
}
