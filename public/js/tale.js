/**
 * Lokalt og offline talesøk etter art og underart (Web Speech API).
 *
 * Bruker nettleserens innebygde talegjenkjenning (SpeechRecognition /
 * webkitSpeechRecognition) og søker utelukkende lokalt i den innebygde
 * artslista (arter og underarter via searchOfflineSpecies, aldri grupper,
 * aldri lokasjoner og aldri server-/API-kall).
 */

import { searchOfflineSpecies } from './species_offline.js?v=v1.75.5';
import { t } from './i18n.js?v=v1.75.5';

const MAKS_SEK = 10;

function normaliserTekst(s) {
  return String(s || '')
    .toLowerCase()
    .normalize('NFC')
    .replace(/[.,!?;:"'«»()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function hentBrukerSprak() {
  try {
    const lang = localStorage.getItem('app_language_v1');
    if (lang === 'nb' || lang === 'nn') return lang;
    const legacy = localStorage.getItem('nynorsk_artsnavn_v1');
    if (legacy === '0') return 'nb';
    if (legacy === '1') return 'nn';
  } catch {
    // Ignorer localStorage-feil
  }
  return 'nn';
}

function leggTilUnik(liste, sett, verdi) {
  const v = normaliserTekst(verdi);
  if (!v || sett.has(v)) return;
  sett.add(v);
  liste.push(v);
}

function leggTilFlertallsVarianter(ord, liste, sett) {
  if (!ord || ord.length < 4) return;
  if (ord.endsWith('ene') || ord.endsWith('ane')) {
    leggTilUnik(liste, sett, ord.slice(0, -2));
    leggTilUnik(liste, sett, ord.slice(0, -3));
  } else if (ord.endsWith('er') || ord.endsWith('ar')) {
    leggTilUnik(liste, sett, ord.slice(0, -1));
    leggTilUnik(liste, sett, ord.slice(0, -2));
  } else if (ord.endsWith('en') && ord.length >= 5) {
    leggTilUnik(liste, sett, ord.slice(0, -2));
    leggTilUnik(liste, sett, `${ord.slice(0, -2)}e`);
  }
}

/**
 * Lager prioriterte søkevarianter fra en talt streng:
 * - normalisert tekst som den ble hørt
 * - uten innledende ubestemt artikkel («en/ei/et blåmeis» -> «blåmeis»)
 * - sammenslått ord for norske sammensatte navn («grå måke» -> «gråmåke»)
 * - enkle flertallsformer til entall («gråmåker» -> «gråmåke», «sidensvanser» -> «sidensvans»)
 *
 * @param {string} tekst
 * @returns {string[]}
 */
export function genererTaleSoketermer(tekst) {
  const ren = normaliserTekst(tekst);
  if (!ren) return [];

  const liste = [];
  const sett = new Set();

  leggTilUnik(liste, sett, ren);

  // Fjern eventuell innledende artikkel («en blåmeis» -> «blåmeis»)
  const utenArtikkel = ren.replace(/^(?:en|ei|et|ein)\s+/i, '').trim();
  const baser = utenArtikkel && utenArtikkel !== ren ? [ren, utenArtikkel] : [ren];
  for (const b of baser) {
    leggTilUnik(liste, sett, b);
    const ord = b.split(' ').filter(Boolean);
    if (ord.length >= 2) {
      leggTilUnik(liste, sett, ord.join(''));
    }
  }

  for (const b of [...liste]) {
    leggTilFlertallsVarianter(b, liste, sett);
  }

  return liste;
}

function itemMatchTekster(item) {
  return [
    item.taxonName,
    item.nynorsk,
    item.nameNob,
    item.nameNno,
    item.scientificName,
    item.latin,
  ]
    .filter(Boolean)
    .map((x) => normaliserTekst(x));
}

function vurderTreffKvalitet(soketerm, item) {
  if (!item) return 0;
  const q = normaliserTekst(soketerm);
  const tekster = itemMatchTekster(item);
  if (tekster.some((tx) => tx === q)) return 3;
  if (tekster.some((tx) => tx.startsWith(q))) return 2;
  if (tekster.some((tx) => tx.includes(q))) return 1;
  return 0.5;
}

function filtrerArterOgUnderarter(rawTreff) {
  return (rawTreff || [])
    .filter((item) => item && !item.erGruppe)
    .map((item) => ({
      ...item,
      nameNno: item.nameNno ?? item.nynorsk,
      nameNob: item.nameNob ?? item.taxonName,
      source: 'offline',
    }));
}

/**
 * Søker lokalt i offline-artslista (arter og underarter, aldri grupper)
 * basert på ett eller flere gjenkjente talealternativer.
 *
 * @param {string|string[]} alternativer
 * @param {string} [userLanguage]
 * @returns {Promise<{query: string, treff: Array<object>, vistTekst: string}>}
 */
export async function sokArtOgUnderartLokalt(alternativer, userLanguage = undefined) {
  const raaListe = (Array.isArray(alternativer) ? alternativer : [alternativer])
    .map((s) => normaliserTekst(s))
    .filter(Boolean);
  if (!raaListe.length) {
    return { query: '', treff: [], vistTekst: '' };
  }

  const lang = userLanguage || hentBrukerSprak();
  const viste = new Set();
  let beste = null;

  for (const alt of raaListe) {
    const varianter = genererTaleSoketermer(alt);
    for (let i = 0; i < varianter.length; i += 1) {
      const variant = varianter[i];
      if (viste.has(variant)) continue;
      viste.add(variant);

      const treff = filtrerArterOgUnderarter(await searchOfflineSpecies(variant, true, lang));
      if (treff.length > 0) {
        const kvalitet = vurderTreffKvalitet(variant, treff[0]);
        const rang = kvalitet * 100 - i;
        if (!beste || rang > beste.rang) {
          beste = { query: variant, treff, vistTekst: alt, rang };
        }
        if (kvalitet >= 3) {
          return { query: beste.query, treff: beste.treff, vistTekst: beste.vistTekst };
        }
      }
    }

    // Flerords-underart uten komma/«underarten» (f.eks. «rødvingetrost coburni»):
    // søk på første ord (hovedart) med underarter og filtrer på alle talte ord.
    const ord = alt.replace(/^(?:en|ei|et|ein)\s+/i, '').split(' ').filter(Boolean);
    if (ord.length >= 2) {
      const kjerneOrd = ord.filter((w) => w !== 'underarten' && w !== 'underart' && w !== 'ssp');
      if (kjerneOrd.length >= 2) {
        const hovedTreff = filtrerArterOgUnderarter(await searchOfflineSpecies(kjerneOrd[0], true, lang));
        const filtrert = hovedTreff.filter((item) => {
          const samlet = itemMatchTekster(item).join(' ');
          return kjerneOrd.every((w) => samlet.includes(w));
        });
        if (filtrert.length > 0) {
          const rang = 280;
          if (!beste || rang > beste.rang) {
            beste = { query: kjerneOrd.join(' '), treff: filtrert, vistTekst: alt, rang };
          }
        }
      }
    }
  }

  if (beste) {
    return { query: beste.query, treff: beste.treff, vistTekst: beste.vistTekst };
  }

  return { query: raaListe[0], treff: [], vistTekst: raaListe[0] };
}

/**
 * @param {object} ctx
 * @param {object} ctx.state            appState
 * @param {object} ctx.dom              dom
 * @param {()=>void} [ctx.visResultater] renderResults(appState, dom)
 * @param {()=>void} [ctx.oppdaterSkjema] updateSectionStates
 */
export function initTale(ctx) {
  const alleKnapper = Array.from(document.querySelectorAll('.tale-knapp'));
  const boble = document.getElementById('tale-boble');
  if (!alleKnapper.length) return;

  // Flytt boblen ut i <body>: .card har backdrop-filter (mørkt tema), og da
  // blir kortet referansen for position: fixed.
  if (boble) document.body.appendChild(boble);

  // Kun arts-/underartsfeltet støtter talesøk; skjul eventuell lokasjonsknapp
  const knapper = [];
  for (const knapp of alleKnapper) {
    if (knapp.dataset.taleFelt === 'lokasjon') {
      knapp.hidden = true;
      knapp.closest('.tale-felt-wrap')?.classList.remove('har-tale-knapp');
    } else {
      knapper.push(knapp);
    }
  }
  if (!knapper.length) return;

  const SpeechRec = typeof window !== 'undefined'
    ? (window.SpeechRecognition || window.webkitSpeechRecognition || null)
    : null;

  let aktivKnapp = knapper[0];
  let aktivGjenkjenning = null;
  let stoppTimer = null;

  // På som standard; kan slås av øverst i Innstillinger (taleKommandoer_v1 = '0')
  const visKnapper = () => {
    let paa = true;
    try { paa = localStorage.getItem('taleKommandoer_v1') !== '0'; } catch { /* */ }
    for (const knapp of knapper) {
      knapp.hidden = !paa;
      knapp.closest('.tale-felt-wrap')?.classList.toggle('har-tale-knapp', paa);
    }
    if (!paa && boble) boble.hidden = true;
  };
  visKnapper();
  // Tilbake fra innstillinger via bfcache kjører ikke init på nytt
  window.addEventListener('pageshow', visKnapper);
  window.addEventListener('storage', (e) => {
    if (e.key === 'taleKommandoer_v1') visKnapper();
  });

  function finnSynligKnapp(foretrukket) {
    const harBoks = (el) => {
      const r = el?.getBoundingClientRect?.();
      return !!(r && (r.width > 0 || r.height > 0));
    };
    if (foretrukket && !foretrukket.hidden && harBoks(foretrukket)) return foretrukket;
    return knapper.find((k) => !k.hidden && harBoks(k)) || null;
  }

  function plasserBoble() {
    if (!boble || boble.hidden) return;
    const anker = finnSynligKnapp(aktivKnapp);
    if (!anker) {
      boble.style.top = 'calc(env(safe-area-inset-top, 0px) + 56px)';
      boble.style.right = '12px';
      return;
    }
    const rect = anker.getBoundingClientRect();
    const vw = window.innerWidth || document.documentElement?.clientWidth || 375;
    const top = Math.max(12, Math.round(rect.bottom + 8));
    const right = Math.max(12, Math.round(vw - rect.right));
    boble.style.top = `${top}px`;
    boble.style.right = `${right}px`;
  }
  window.addEventListener('scroll', plasserBoble, { passive: true });
  window.addEventListener('resize', plasserBoble);

  function visBoble(tekst, feil = false) {
    if (!boble) return;
    boble.textContent = tekst;
    boble.classList.toggle('feil', feil);
    boble.hidden = !tekst;
    if (tekst) plasserBoble();
    clearTimeout(boble._t);
    if (tekst) boble._t = setTimeout(() => { boble.hidden = true; }, feil ? 6000 : 3500);
  }

  function settTilstand(tilstandNavn) {
    for (const knapp of knapper) {
      const erAktiv = tilstandNavn !== 'klar' && knapp === aktivKnapp;
      const tilstand = erAktiv ? tilstandNavn : 'klar';
      knapp.dataset.tilstand = tilstand;
      const standardLabel = t('tale.btn_species_aria');
      knapp.setAttribute('aria-label', tilstand === 'opptak' ? t('tale.btn_stop_aria') : standardLabel);
    }
  }

  async function anvendTalesok(alternativer) {
    const { state, dom } = ctx || {};
    const res = await sokArtOgUnderartLokalt(alternativer);
    if (!res.vistTekst) {
      visBoble(t('tale.heard_nothing'), true);
      return;
    }

    if (state) {
      if (state.debounceTimer) {
        clearTimeout(state.debounceTimer);
        state.debounceTimer = null;
      }
      state.selectedSpecies = null;
      state.currentResults = res.treff;
      state.activeIndex = res.treff.length ? 0 : -1;
    }

    if (dom?.input) {
      dom.input.value = res.query;
      dom.input.dataset.pendingClear = 'false';
      dom.input.classList.remove('species-selected', 'is-marked', 'field-highlight');
    }
    if (dom?.resultsEl) {
      dom.resultsEl.style.display = '';
    }

    if (typeof ctx?.visResultater === 'function') {
      ctx.visResultater();
    }
    if (typeof ctx?.oppdaterSkjema === 'function') {
      ctx.oppdaterSkjema();
    }
    document.dispatchEvent(new CustomEvent('tale:sokt', { detail: res }));

    if (res.treff.length > 0) {
      visBoble(`«${res.vistTekst}»`);
    } else {
      visBoble(t('tale.species_not_found', { art: res.vistTekst }), true);
    }
  }

  function startGjenkjenning() {
    if (!SpeechRec) {
      visBoble(t('tale.unsupported'), true);
      return;
    }

    const rec = new SpeechRec();
    rec.lang = 'nb-NO';
    rec.interimResults = true;
    rec.maxAlternatives = 5;
    rec.continuous = false;

    let ferdigBehandlet = false;
    let haddeFeil = false;
    let sisteAlternativer = [];

    const avsluttTimer = () => {
      if (stoppTimer) {
        clearTimeout(stoppTimer);
        stoppTimer = null;
      }
    };

    rec.onstart = () => {
      settTilstand('opptak');
      visBoble(t('tale.listening'));
    };

    rec.onresult = (event) => {
      const results = event?.results;
      if (!results || !results.length) return;

      const altTekst = [];
      let erEndelig = false;
      for (let i = 0; i < results.length; i += 1) {
        const resItem = results[i];
        if (resItem.isFinal) erEndelig = true;
        for (let j = 0; j < resItem.length; j += 1) {
          const tx = resItem[j]?.transcript;
          if (tx) altTekst.push(tx);
        }
      }
      if (!altTekst.length) return;
      sisteAlternativer = altTekst;

      if (!erEndelig) {
        visBoble(`«${altTekst[0].trim()} …»`);
        return;
      }

      ferdigBehandlet = true;
      avsluttTimer();
      aktivGjenkjenning = null;
      settTilstand('klar');
      void anvendTalesok(altTekst);
    };

    rec.onerror = (event) => {
      haddeFeil = true;
      avsluttTimer();
      aktivGjenkjenning = null;
      settTilstand('klar');
      const err = event?.error || '';
      if (err === 'not-allowed' || err === 'service-not-allowed') {
        visBoble(t('tale.no_mic_access'), true);
      } else if (err === 'no-speech') {
        visBoble(t('tale.heard_nothing'), true);
      } else if (err === 'network') {
        visBoble(t('tale.no_response'), true);
      } else if (err !== 'aborted') {
        visBoble(t('tale.failed'), true);
      }
    };

    rec.onend = () => {
      avsluttTimer();
      if (aktivGjenkjenning === rec) {
        aktivGjenkjenning = null;
      }
      settTilstand('klar');
      if (!ferdigBehandlet && !haddeFeil) {
        if (sisteAlternativer.length > 0) {
          ferdigBehandlet = true;
          void anvendTalesok(sisteAlternativer);
        } else {
          visBoble(t('tale.heard_nothing'), true);
        }
      }
    };

    aktivGjenkjenning = rec;
    stoppTimer = setTimeout(() => {
      if (aktivGjenkjenning === rec) {
        try { rec.stop(); } catch { /* */ }
      }
    }, MAKS_SEK * 1000);

    try {
      rec.start();
    } catch {
      avsluttTimer();
      aktivGjenkjenning = null;
      settTilstand('klar');
      visBoble(t('tale.no_mic_access'), true);
    }
  }

  for (const knapp of knapper) {
    knapp.addEventListener('mousedown', (e) => e.preventDefault());
    knapp.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (aktivGjenkjenning) {
        try { aktivGjenkjenning.stop(); } catch { /* */ }
        return;
      }
      aktivKnapp = knapp;
      startGjenkjenning();
    });
  }
  settTilstand('klar');
}
