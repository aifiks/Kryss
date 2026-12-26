/**
 * Engelske artsnamn for vising: oppslag frå AOs norske namn til `nameEng` i
 * norske_arter.json (kjelde: IOC World Bird List).
 *
 * Funn me får frå AO, fellestur og eldre lagra lister har berre det norske
 * namnet, difor går oppslaget på namn. Berre til vising. Det som vert lagra og
 * sendt til AO, er alltid det norske bokmålsnamnet.
 */

let indeks = null;
let lasting = null;

/** Rein funksjon, eksportert for test. */
export function byggEngelskIndeks(arter) {
  const kart = new Map();
  const legg = (norsk, engelsk) => {
    const n = String(norsk || '').trim().toLowerCase();
    if (n && n !== 'nan' && engelsk && !kart.has(n)) kart.set(n, engelsk);
  };
  for (const art of arter || []) {
    legg(art.norwegian, art.nameEng);
  }
  for (const art of arter || []) {
    for (const sub of art.subspecies || []) {
      legg(sub.norwegian, sub.nameEng);
      legg(sub.nameNob, sub.nameEng);
    }
  }
  return kart;
}

/** Last namna éin gong. Feil gir berre at artane står på norsk til neste forsøk. */
export function lastEngelskeArtsnavn() {
  if (indeks) return Promise.resolve();
  if (!lasting) {
    lasting = fetch('/data/norske_arter.json')
      .then((r) => r.json())
      .then((arter) => {
        indeks = byggEngelskIndeks(arter);
        if (typeof document !== 'undefined' && typeof CustomEvent === 'function') {
          document.dispatchEvent(new CustomEvent('artsnavn:lastet'));
        }
      })
      .catch((e) => console.warn('Kunne ikkje lasta engelske artsnamn', e))
      .finally(() => { lasting = null; });
  }
  return lasting;
}

/** Engelsk namn, eller null når namnet er ukjent eller lista ikkje er lasta. */
export function engelskArtsnavn(norskNavn) {
  if (!indeks) return null;
  const n = String(norskNavn || '').trim().toLowerCase();
  const treff = indeks.get(n);
  if (treff) return treff;
  const underart = n.match(/^(.+), underarten (.+)$/);
  const art = underart && indeks.get(underart[1]);
  return art ? `${art}, subspecies ${underart[2]}` : null;
}
