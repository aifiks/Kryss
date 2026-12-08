/**
 * Talekommandoer (POC, 2026-12-08).
 *
 * En diskré mikrofonknapp til høyre i aktuelle skrivefelt (stedsnavn og art).
 * Trykk for å snakke, trykk igjen for å stoppe (eller vent: opptaket stopper
 * selv etter MAKS_SEK). Lyden sendes til /api/tale-kommando, som tolker den med
 * Gemini og svarer med kommandoer:
 *
 *   «ny lokasjon solheimsviken»   → { type: 'lokasjon', navn: 'Solheimsviken' }
 *   «to gråmåke næringssøkende»   → { type: 'art', art: 'gråmåke', antall: 2, aktivitet: 'Næringssøkende' }
 *   «legg til 2 gråmåker»         → { type: 'leggtil', art: 'gråmåke', antall: 2 } (øker siste usendte på stedet)
 *
 * Kommandoene utføres i rekkefølge. En art legges ALLTID på gjeldende lokasjon;
 * er det ingen, er det en feil — vi gjetter aldri en lokasjon.
 * Registreringen går gjennom vanlig commitObservation(), så Angre, besøk og
 * lagring virker som ved et trykk.
 */

import { searchOfflineSpecies } from './species_offline.js';
import { fetchAoSites } from './api.js';
import { mergeAoSitesWithPrivateCache } from './location.js';
import { haversine } from './utils.js';
import { t } from './i18n.js?v=v1.75.5';

const MAKS_SEK = 12;

function normaliser(s) {
  return String(s || '').toLowerCase().normalize('NFC').replace(/[^a-zæøå0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
}

function velgMime() {
  const kandidater = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'];
  if (!window.MediaRecorder || !MediaRecorder.isTypeSupported) return '';
  return kandidater.find(m => MediaRecorder.isTypeSupported(m)) || '';
}

function tilBase64(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

function aoHeaders() {
  const headers = {};
  try {
    const tokens = JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    if (tokens.loginToken) headers['X-AO-Login-Token'] = tokens.loginToken;
    if (tokens.authCookie) headers['X-AO-Auth-Cookie'] = tokens.authCookie;
    if (tokens.userId) headers['X-AO-User-Id'] = tokens.userId;
    const brukernavn = localStorage.getItem('ao_username');
    if (brukernavn) headers['X-AO-Username'] = brukernavn;
  } catch { /* uinnlogget: lokal DB svarer likevel */ }
  return headers;
}

/** Ren funksjon: beste lokalitet for et talt navn. Eksakt → starter med → første (nærmest). */
export function velgLokalitet(navn, resultater) {
  const n = normaliser(navn);
  if (!n || !resultater || !resultater.length) return null;
  return resultater.find(r => normaliser(r.value) === n)
    || resultater.find(r => normaliser(r.value).startsWith(n))
    || resultater[0];
}

/** Ren funksjon: aktivitets-option som passer til det talte ordet. */
export function velgAktivitet(talt, options) {
  const n = normaliser(talt);
  if (!n) return null;
  const liste = Array.from(options).filter(o => o.value !== '');
  return liste.find(o => normaliser(o.textContent) === n)
    || liste.find(o => normaliser(o.textContent).startsWith(n))
    || liste.find(o => n.startsWith(normaliser(o.textContent)))
    || null;
}

/** Stor, kortvarig beskjed midt på skjermen — et lokasjonsbytte skal ikke gå upåaktet hen. */
function visSplash(tekst) {
  document.querySelector('.tale-splash')?.remove();
  const el = document.createElement('div');
  el.className = 'tale-splash';
  el.setAttribute('role', 'status');
  el.textContent = tekst;
  document.body.appendChild(el);
  setTimeout(() => el.classList.add('ut'), 2200);
  setTimeout(() => el.remove(), 2700);
}

async function finnLokalitet(navn, posisjon) {
  let url = `/api/ao-autocomplete?term=${encodeURIComponent(navn)}`;
  if (posisjon && typeof posisjon.lat === 'number') url += `&lat=${posisjon.lat}&lon=${posisjon.lon}`;
  const svar = await fetch(url, { headers: aoHeaders() });
  const data = await svar.json();
  return velgLokalitet(navn, data.results || []);
}

function hentGps(fallback) {
  return new Promise((resolve) => {
    if (!navigator.geolocation) { resolve(fallback || null); return; }
    navigator.geolocation.getCurrentPosition(
      p => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, accuracy: p.coords.accuracy }),
      () => resolve(fallback || null),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 15000 },
    );
  });
}

/** Ren funksjon: lokaliteten med kortest avstand til posisjonen. */
export function naermesteLokalitet(posisjon, sites) {
  let beste = null;
  for (const s of sites || []) {
    const lat = parseFloat(s.lat), lon = parseFloat(s.lon);
    if (!s.name || isNaN(lat) || isNaN(lon)) continue;
    const d = haversine(posisjon.lat, posisjon.lon, lat, lon);
    if (!beste || d < beste.avstand) beste = { site: s, avstand: d };
  }
  return beste;
}

async function finnNaermeste(fallbackPosisjon) {
  const pos = await hentGps(fallbackPosisjon);
  if (!pos) return { feil: t('tale.no_gps') };
  // Først tett rundt, så videre ut hvis det er tomt
  for (const radius of [1000, 3000]) {
    const sites = mergeAoSitesWithPrivateCache(await fetchAoSites(pos.lat, pos.lon, radius), pos, radius);
    const beste = naermesteLokalitet(pos, sites);
    if (beste) return { ...beste, posisjon: pos };
  }
  return { feil: t('tale.no_sites_nearby') };
}

function sammeAktivitet(lagret, talt) {
  const a = normaliser(lagret), b = normaliser(talt);
  return !!a && !!b && (a === b || a.startsWith(b) || b.startsWith(a));
}

/**
 * Ren funksjon: hvilken rad skal «legg til N art [aktivitet]» øke?
 *
 * Kandidater er usendte rader med arten på gjeldende lokalitet. Appen gjetter aldri:
 * - sagt aktivitet → kun rader med den aktiviteten
 * - nøyaktig én kandidat → { obs }
 * - ingen → { ingen: true } (kalleren registrerer en ny rad)
 * - flere → { tvetydig: [aktiviteter] } (kalleren ber brukeren si aktiviteten)
 */
export function finnObsAaOke(observasjoner, taxonName, sted, aktivitet = null) {
  const art = normaliser(taxonName);
  const s = normaliser(sted);
  let kandidater = (observasjoner || []).filter(o => !o.sentTs
    && normaliser(o.species?.taxonName) === art
    && normaliser(o.placeName) === s);
  if (aktivitet) kandidater = kandidater.filter(o => sammeAktivitet(o.activity, aktivitet));
  if (kandidater.length === 1) return { obs: kandidater[0] };
  if (kandidater.length === 0) return { ingen: true };
  return { tvetydig: kandidater.map(o => o.activity || t('tale.activity_not_specified')) };
}

async function finnArt(navn) {
  const treff = await searchOfflineSpecies(navn);
  const n = normaliser(navn);
  return treff.find(t => normaliser(t.taxonName) === n && !t.erGruppe) || null;
}

/**
 * @param {object} ctx
 * @param {object} ctx.state        appState
 * @param {object} ctx.dom          dom
 * @param {(name:string, id:any)=>void} ctx.settLokalitet
 * @param {()=>void} ctx.registrer  commitObservation for gjeldende skjema
 * @param {()=>void} ctx.oppdaterSkjema  updateSectionStates
 * @param {()=>boolean} ctx.lagre   lagre lista og tegn den på nytt
 */
export function initTale(ctx) {
  const knapper = Array.from(document.querySelectorAll('.tale-knapp'));
  const boble = document.getElementById('tale-boble');
  if (!knapper.length) return;
  // Flytt boblen ut i <body>: .card har backdrop-filter (mørkt tema), og da
  // blir kortet referansen for position: fixed.
  if (boble) document.body.appendChild(boble);

  const stottet = !!(navigator.mediaDevices?.getUserMedia && window.MediaRecorder);
  let aktivKnapp = knapper[0];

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
    return knapper.find(k => !k.hidden && harBoks(k)) || null;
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

  let opptak = null;
  let stoppTimer = null;
  let opptatt = false;

  function visBoble(tekst, feil = false) {
    if (!boble) return;
    boble.textContent = tekst;
    boble.classList.toggle('feil', feil);
    boble.hidden = !tekst;
    if (tekst) plasserBoble();
    clearTimeout(boble._t);
    if (tekst) boble._t = setTimeout(() => { boble.hidden = true; }, feil ? 7000 : 5000);
  }

  function settTilstand(tilstandNavn) {
    for (const knapp of knapper) {
      const erAktiv = tilstandNavn !== 'klar' && knapp === aktivKnapp;
      const tilstand = erAktiv ? tilstandNavn : 'klar';
      knapp.dataset.tilstand = tilstand;
      const standardLabel = knapp.dataset.taleFelt === 'lokasjon'
        ? t('tale.btn_location_aria')
        : knapp.dataset.taleFelt === 'art'
          ? t('tale.btn_species_aria')
          : t('tale.btn_aria');
      knapp.setAttribute('aria-label', tilstand === 'opptak' ? t('tale.btn_stop_aria') : standardLabel);
    }
  }

  async function startOpptak() {
    let strom;
    try {
      strom = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch {
      visBoble(t('tale.no_mic_access'), true);
      return;
    }
    const mime = velgMime();
    const biter = [];
    opptak = mime ? new MediaRecorder(strom, { mimeType: mime }) : new MediaRecorder(strom);
    opptak.ondataavailable = e => { if (e.data && e.data.size) biter.push(e.data); };
    opptak.onstop = async () => {
      strom.getTracks().forEach(track => track.stop());
      clearTimeout(stoppTimer);
      const type = (opptak.mimeType || mime || 'audio/webm');
      opptak = null;
      const blob = new Blob(biter, { type });
      if (blob.size < 1000) {
        settTilstand('klar');
        visBoble(t('tale.heard_nothing'), true);
        return;
      }
      await behandle(blob, type);
    };
    opptak.start();
    settTilstand('opptak');
    visBoble(t('tale.listening'));
    stoppTimer = setTimeout(() => opptak && opptak.state === 'recording' && opptak.stop(), MAKS_SEK * 1000);
  }

  async function behandle(blob, mime) {
    opptatt = true;
    settTilstand('tenker');
    visBoble(t('tale.interpreting'));
    try {
      const aktiviteter = Array.from(ctx.dom.activitySelect?.options || [])
        .filter(o => o.value !== '').map(o => o.textContent.trim());
      const svar = await fetch('/api/tale-kommando', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ lyd: await tilBase64(blob), mime: mime.split(';')[0], aktiviteter }),
      });
      const data = await svar.json();
      if (!data.ok) {
        visBoble(data.error || t('tale.failed'), true);
        return;
      }
      if (!data.kommandoer || !data.kommandoer.length) {
        visBoble(t('tale.not_understood', { hort: data.hort || '…' }), true);
        return;
      }
      const meldinger = [];
      for (const k of data.kommandoer) {
        const res = await utfor(k);
        meldinger.push(res.tekst);
        if (res.feil) {
          visBoble(`«${data.hort}»\n${meldinger.join('\n')}`, true);
          return;
        }
      }
      visBoble(`«${data.hort}»\n${meldinger.join('\n')}`);
    } catch (e) {
      console.error('[TALE]', e);
      visBoble(t('tale.no_response'), true);
    } finally {
      opptatt = false;
      settTilstand('klar');
    }
  }

  async function utfor(k) {
    if (k.type === 'lokasjon' && k.naermeste) {
      const res = await finnNaermeste(ctx.state.currentPosition);
      if (res.feil) return { feil: true, tekst: `❌ ${res.feil}` };
      ctx.state.currentPosition = res.posisjon;
      ctx.settLokalitet(res.site.name, res.site.id ?? null);
      visSplash(t('tale.switched_to', { navn: res.site.name }));
      return { tekst: t('tale.distance_away', { navn: res.site.name, meter: Math.round(res.avstand) }) };
    }
    if (k.type === 'lokasjon') {
      const navn = (k.navn || '').trim();
      if (!navn) return { feil: true, tekst: t('tale.no_location_name') };
      const lok = await finnLokalitet(navn, ctx.state.currentPosition);
      if (!lok) return { feil: true, tekst: t('tale.location_not_found', { navn }) };
      ctx.settLokalitet(lok.value, lok.id ?? null);
      visSplash(t('tale.switched_to', { navn: lok.value }));
      return { tekst: `📍 ${lok.value}` };
    }
    if (k.type === 'art') {
      const sted = (ctx.state.currentPlaceName || '').trim();
      if (!sted) return { feil: true, tekst: t('tale.no_location_selected') };
      const art = await finnArt(k.art);
      if (!art) return { feil: true, tekst: t('tale.species_not_found', { art: k.art || '?' }) };
      const antall = Number.isInteger(k.antall) && k.antall > 0 ? k.antall : 1;

      const { state, dom } = ctx;
      // Samme tilstand som et valg i artslista (species-search.js chooseItem)
      state.selectedSpecies = art;
      dom.input.value = art.taxonName;
      dom.input.classList.add('species-selected');
      if (dom.countUnknownCheckbox) dom.countUnknownCheckbox.checked = false;
      dom.countInput.value = String(antall);
      ctx.oppdaterSkjema();

      if (dom.activitySelect) {
        dom.activitySelect.disabled = false;
        if (k.aktivitet) {
          const opt = velgAktivitet(k.aktivitet, dom.activitySelect.options);
          dom.activitySelect.value = opt ? opt.value : '';
        } else {
          dom.activitySelect.value = '';
        }
      }
      const før = state.observations.length;
      ctx.registrer();
      if (state.observations.length === før) {
        return { feil: true, tekst: t('tale.register_failed', { art: art.taxonName }) };
      }
      const akt = dom.activitySelect?.selectedOptions?.[0];
      const aktTekst = akt && akt.value !== '' ? ` ${akt.textContent.trim().toLowerCase()}` : '';
      return { tekst: `✅ ${antall} ${art.taxonName}${aktTekst} @ ${sted}` };
    }
    if (k.type === 'leggtil') {
      const sted = (ctx.state.currentPlaceName || '').trim();
      if (!sted) return { feil: true, tekst: t('tale.no_location_selected') };
      const art = await finnArt(k.art);
      if (!art) return { feil: true, tekst: t('tale.species_not_found', { art: k.art || '?' }) };
      const antall = Number.isInteger(k.antall) && k.antall > 0 ? k.antall : 1;
      const treff = finnObsAaOke(ctx.state.observations, art.taxonName, sted, k.aktivitet);
      if (treff.tvetydig) {
        const liste = treff.tvetydig.map(a => a.toLowerCase()).join(', ');
        return {
          feil: true,
          tekst: t('tale.ambiguous', {
            art: art.taxonName,
            liste,
            antall,
            eksempel: treff.tvetydig[0].toLowerCase(),
          }),
        };
      }
      if (treff.ingen) {
        // Ingen rad å øke: registrer som nytt funn, med aktiviteten som ble sagt
        const res = await utfor({ type: 'art', art: k.art, antall, aktivitet: k.aktivitet || null });
        return res.feil ? res : { tekst: t('tale.new_row_suffix', { tekst: res.tekst }) };
      }
      const obs = treff.obs;
      const fra = obs.count;
      obs.count = (Number.isInteger(fra) ? fra : 0) + antall;
      if (ctx.lagre() === false) {
        obs.count = fra;
        return { feil: true, tekst: t('tale.save_failed') };
      }
      return { tekst: `➕ ${art.taxonName}: ${fra ?? '?'} → ${obs.count} @ ${sted}` };
    }
    return { feil: true, tekst: t('tale.unknown_command') };
  }

  for (const knapp of knapper) {
    knapp.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (opptatt) return;
      if (opptak && opptak.state === 'recording') {
        opptak.stop();
        return;
      }
      aktivKnapp = knapp;
      if (!stottet) {
        visBoble(t('tale.unsupported'), true);
        return;
      }
      startOpptak();
    });
  }
  settTilstand('klar');
}
