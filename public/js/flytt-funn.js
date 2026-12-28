/**
 * Dra eit funn frå eitt besøk til eit anna i observasjonslista.
 *
 * Bakgrunn: ein går frå stad A til stad B, registrerer vidare og oppdagar
 * etterpå at staden aldri vart bytt. Funna kan då dragast over til rett gruppe,
 * eller sleppast på feltet for vald lokalitet øvst på skjermen.
 *
 * - Mus: dra rada. Berøring: hald inne på arten til ho «losnar», så dra.
 *   Haldetida er det som skil eit drag frå vanleg rulling av sida.
 * - Ein kopi av rada vert løfta ut av lista og følgjer peikaren, som
 *   snøggknappane i pill-sortering.js. Ved berøring ligg ho over fingeren,
 *   slik at arten synest.
 * - Mål er ei anna gruppe i lista, eller — når vald stad ikkje har noka gruppe
 *   frå før — eit felt øvst på skjermen som berre visest medan ein dreg.
 * - Klokkeslettet vert ikkje rørt: arten vart sett då han vart sett, berre staden var feil.
 * - Sende funn (`sentTs`) vert ikkje flytta, same regel som i gruppe-redigering.js.
 *
 * Radene vert merkte med data-obs-index og data-visit-key i observations.js.
 * Lyttarane sit på listecontaineren, som overlever at lista vert teikna på nytt.
 */

import { speciesDisplayName } from './storage.js';
import { t } from './i18n.js';
import { createVisitId, getObservationPlaceKey, getObservationVisitKey, getPlaceKey, isVisitLocked } from './visits.js';

const HOLDETID_MS = 350;
const SLINGRING_PX = 8;
const MUS_START_PX = 6;
const KANT_PX = 84;
const MAKS_RULL_PX = 14;
const OVER_FINGEREN_PX = 14;
const NY_GRUPPE = '__aktiv_plass__';

/**
 * Vald stad, når ho kan vera eit mål som ikkje finst i lista frå før:
 * ho har eit namn, og inga gruppe står på henne allereie.
 */
export function aktivPlassSomMaal(observations, plass) {
  const navn = ((plass && plass.navn) || '').trim();
  if (!navn) return null;
  const nokkel = getPlaceKey(navn, plass.id);
  if (observations.some((o) => getObservationPlaceKey(o) === nokkel)) return null;
  return { navn, id: plass.id ?? null };
}

/**
 * Finn observasjonsrada (`tr[data-obs-index]`) når peikaren treffer
 * dra-området til funnet — heile området på sida av primærcella fram til
 * minus-knappen (eller høgre side av antalsknappane i venstrehandsmodus).
 * Knappar, innskriving, avkryssing, talet sjølv og handlingsknappane er haldne utanfor.
 */
export function finnDraRadForFunn(target, clientX, clientY) {
  const el = target && target.nodeType === 3 ? target.parentElement : target;
  if (!el || typeof el.closest !== 'function') return null;
  if (el.closest('input, button, label.obs-include-wrap, .obs-count-val, a, select, textarea')) {
    return null;
  }
  const rad = el.closest('tr[data-obs-index]');
  if (!rad) return null;
  if (el.closest('.obs-cell-primary')) return rad;
  if (el.closest('.action-td')) return null;

  const countTd = rad.querySelector('td.obs-cell-count');
  if (!countTd) return rad;

  const primaryTd = rad.querySelector('td.obs-cell-primary');
  const primaryRect = primaryTd ? primaryTd.getBoundingClientRect() : null;
  const countRect = countTd.getBoundingClientRect();
  if (countRect.width === 0 && countRect.height === 0) return null;

  const countButtons = countTd.querySelectorAll('button');
  const firstCountEl = countButtons[0] || countTd.querySelector('.obs-count-val') || countTd;
  const lastCountEl = countButtons[countButtons.length - 1] || countTd.querySelector('.obs-count-val') || countTd;
  const venstreKant = firstCountEl.getBoundingClientRect().left;
  const hogreKant = lastCountEl.getBoundingClientRect().right;

  // Ved stor tekststorleik (+3 til +6 px) ligg primærcella på eiga linje over knappane:
  // både heile øvre linje og det opne området fram til minus-knappen (eller etter knappegruppa) kan dragast.
  if (primaryRect && primaryRect.height > 0 && primaryRect.bottom <= countRect.top + 1) {
    if (clientY < countRect.top) return rad;
    const actionTd = rad.querySelector('td.action-td');
    const actionRect = actionTd ? actionTd.getBoundingClientRect() : null;
    const harAction = Boolean(actionRect && (actionRect.width > 0 || actionRect.height > 0));
    const knappVenstre = harAction ? Math.min(venstreKant, actionRect.left) : venstreKant;
    const knappHogre = harAction ? Math.max(hogreKant, actionRect.right) : hogreKant;
    const radRect = rad.getBoundingClientRect();
    if (clientX < knappVenstre) return rad;
    if (clientX > knappHogre && radRect.right - knappHogre > 16) return rad;
    return null;
  }

  const erVenstreHand = Boolean(
    primaryRect && primaryRect.width > 0 && primaryRect.left >= countRect.right - 1,
  );
  if (erVenstreHand) {
    return clientX > hogreKant ? rad : null;
  }

  return clientX < venstreKant ? rad : null;
}

/**
 * Flytt `obs` til besøket `maalKey`, eller til eit nytt besøk på `nyPlass`.
 * Klokkeslett (`timestamp` og `tilKlokkeslett`) vert alltid behaldne uendra.
 * @returns {{sted: string, angre: Function}|null} null = ingenting å flytta
 */
export function flyttFunn(observations, obs, { maalKey = null, nyPlass = null }, naa = new Date()) {
  if (!observations.includes(obs) || obs.sentTs) return null;

  let felt;
  if (nyPlass) {
    felt = {
      placeName: nyPlass.navn,
      placeId: nyPlass.id ?? null,
      visitId: createVisitId(nyPlass.navn, nyPlass.id, naa),
      visitLocked: false,
    };
  } else {
    if (maalKey === getObservationVisitKey(obs)) return null;
    const iMaalet = observations.find((o) => getObservationVisitKey(o) === maalKey);
    if (!iMaalet) return null;
    felt = {
      placeName: iMaalet.placeName,
      placeId: iMaalet.placeId ?? null,
      // Eldre grupper utan visitId har nøkkelen «legacy:…». Han vert sett på funnet,
      // så det blir med i gruppa (same grep som setVisitLocked og ↩).
      visitId: maalKey,
      // Utan arva lås ville eit avslutta besøk stille opna seg att.
      visitLocked: isVisitLocked(observations, maalKey),
    };
  }

  const kopi = { ...obs };
  Object.assign(obs, felt);
  // AOs sjeldenheitsvurdering galdt den gamle lokaliteten
  delete obs.rarityWarning;

  return {
    sted: (felt.placeName || '').trim() || t('observations.group_edit.no_place'),
    angre: () => {
      ['placeName', 'placeId', 'visitId', 'visitLocked', 'rarityWarning'].forEach((k) => {
        if (k in kopi) obs[k] = kopi[k];
        else delete obs[k];
      });
    },
  };
}

/**
 * Flytande kopi av rada, i same breidd som i lista. Plasseringa vert sett inline
 * så ho ikkje er avhengig av at stilarket er ferskt.
 */
function lagBrikke(rad) {
  const { width } = rad.getBoundingClientRect();
  const kopi = rad.cloneNode(true);
  kopi.removeAttribute('data-obs-index');
  kopi.removeAttribute('data-visit-key');
  [...rad.cells].forEach((celle, i) => {
    if (kopi.cells[i]) {
      kopi.cells[i].style.width = `${celle.getBoundingClientRect().width}px`;
      kopi.cells[i].style.boxSizing = 'border-box';
    }
  });
  const tabell = document.createElement('table');
  tabell.className = 'obs-table';
  tabell.style.cssText = 'width: 100%; margin: 0; table-layout: fixed;';
  tabell.createTBody().appendChild(kopi);

  const brikke = document.createElement('div');
  brikke.className = 'flytt-brikke';
  brikke.setAttribute('aria-hidden', 'true');
  brikke.style.cssText = `position: fixed; z-index: 10002; pointer-events: none; width: ${width}px;`;
  brikke.appendChild(tabell);
  return brikke;
}

/**
 * @param {object} opts
 * @param {HTMLElement} opts.listeEl - containeren lista vert teikna i
 * @param {Array} opts.observations - heile lista (muterast)
 * @param {() => {navn: string, id: any}} opts.hentAktivPlass
 * @param {() => boolean} opts.lagre
 * @param {() => void} opts.tegn
 * @param {(msg: string, opts?: object) => void} opts.varsle
 * @param {() => boolean} opts.sendingPagar
 * @returns {() => void} cleanup-funksjon som fjernar globale dokumentlyttarar
 */
export function initFlyttFunn({ listeEl, observations, hentAktivPlass, lagre, tegn, varsle, sendingPagar }) {
  if (!listeEl) return () => {};
  let drag = null;

  const advar = (nokkel) => varsle(t(nokkel), { raw: true, borderColor: '#f59e0b', duration: 3500 });

  function finnMaal(x, y) {
    const el = document.elementFromPoint(x, y);
    const maalEl = el && el.closest('.flytt-ny-gruppe, [data-visit-key]');
    if (!maalEl) return null;
    if (maalEl.classList.contains('flytt-ny-gruppe')) return NY_GRUPPE;
    if (!listeEl.contains(maalEl)) return null;
    const nokkel = maalEl.dataset.visitKey;
    return nokkel === getObservationVisitKey(drag.obs) ? null : nokkel;
  }

  function merkMaal(maal) {
    drag.maal = maal;
    listeEl.querySelectorAll('[data-visit-key]').forEach((rad) => {
      rad.classList.toggle('flytt-maal', maal !== null && rad.dataset.visitKey === maal);
    });
    if (drag.sone) drag.sone.classList.toggle('flytt-maal', maal === NY_GRUPPE);
  }

  function oppdater() {
    const topp = drag.mus ? drag.y - drag.grepY : drag.y - drag.brikke.offsetHeight - OVER_FINGEREN_PX;
    drag.brikke.style.left = `${drag.x - drag.grepX}px`;
    drag.brikke.style.top = `${Math.max(4, topp)}px`;
    merkMaal(finnMaal(drag.x, drag.y));
  }

  // Lista kan vera lengre enn skjermen eller rulla inne i botnarket i felt-layout:
  // rull når fingeren vert dregen mot kanten. Vert ei rad løfta nær kanten,
  // står sida stille til fingeren flyttar seg dit — elles glir målet unna.
  function rullVedKant() {
    if (!drag || !drag.aktiv) return;
    const sheetBody = listeEl.closest('.felt-sheet-body');
    const boks = sheetBody ? sheetBody.getBoundingClientRect() : { top: 0, bottom: window.innerHeight };
    let fart = 0;
    if (drag.y < boks.top + KANT_PX && drag.y < drag.y0 - SLINGRING_PX) {
      fart = -(boks.top + KANT_PX - drag.y) / KANT_PX;
    } else if (drag.y > boks.bottom - KANT_PX && drag.y > drag.y0 + SLINGRING_PX) {
      fart = (drag.y - (boks.bottom - KANT_PX)) / KANT_PX;
    }
    if (fart && drag.maal !== NY_GRUPPE) {
      const delta = Math.max(-1, Math.min(1, fart)) * MAKS_RULL_PX;
      if (sheetBody) {
        if (sheetBody.scrollHeight > sheetBody.clientHeight) {
          const foer = sheetBody.scrollTop;
          sheetBody.scrollTop = Math.max(
            0,
            Math.min(sheetBody.scrollHeight - sheetBody.clientHeight, foer + delta),
          );
          if (sheetBody.scrollTop !== foer) oppdater();
        }
      } else {
        window.scrollBy(0, delta);
        oppdater();
      }
    }
    drag.ramme = requestAnimationFrame(rullVedKant);
  }

  function start() {
    clearTimeout(drag.timer);
    const { obs } = drag;
    const nyPlass = aktivPlassSomMaal(observations, hentAktivPlass());
    const andreGrupper = observations.some((o) => getObservationVisitKey(o) !== getObservationVisitKey(obs));
    let hindring = null;
    if (sendingPagar()) hindring = 'observations.group_edit.sending_in_progress';
    else if (obs.sentTs) hindring = 'observations.move.sent';
    else if (!nyPlass && !andreGrupper) hindring = 'observations.move.no_target';
    if (hindring) {
      avslutt();
      advar(hindring);
      return;
    }

    drag.aktiv = true;
    drag.nyPlass = nyPlass;
    document.body.classList.add('flytter-funn');
    // Varsla botnarket i felt-layout så «dra ned for å lukka» blir avbrote straks.
    document.dispatchEvent(new CustomEvent('flytt-funn:start'));

    // På <body>: .card og .felt-sheet kan ha backdrop-filter/transform, og då ville
    // position: fixed vorte rekna frå kortet og ikkje frå skjermen.
    const radBoks = drag.rad.getBoundingClientRect();
    drag.grepX = drag.x0 - radBoks.left;
    drag.grepY = drag.y0 - radBoks.top;
    drag.brikke = lagBrikke(drag.rad);
    drag.rad.classList.add('flytt-kilde'); // etter kopien, som ikkje skal vera falma
    document.body.appendChild(drag.brikke);

    if (nyPlass) {
      drag.sone = document.createElement('div');
      drag.sone.className = 'flytt-ny-gruppe';
      drag.sone.textContent = t('observations.move.new_group', { place: nyPlass.navn });
      document.body.appendChild(drag.sone);
    }
    if (navigator.vibrate) navigator.vibrate(15);
    oppdater();
    drag.ramme = requestAnimationFrame(rullVedKant);
  }

  function avslutt() {
    if (!drag) return;
    const varAktiv = Boolean(drag.aktiv);
    clearTimeout(drag.timer);
    cancelAnimationFrame(drag.ramme);
    drag.brikke?.remove();
    drag.sone?.remove();
    drag.rad.classList.remove('flytt-kilde');
    listeEl.querySelectorAll('.flytt-maal').forEach((el) => el.classList.remove('flytt-maal'));
    document.body.classList.remove('flytter-funn');
    drag = null;
    if (varAktiv) {
      document.dispatchEvent(new CustomEvent('flytt-funn:end'));
    }
  }

  function slipp() {
    const { obs, maal, nyPlass } = drag;
    avslutt();
    if (maal === null) return;
    if (sendingPagar()) { advar('observations.group_edit.sending_in_progress'); return; }

    const res = flyttFunn(observations, obs, maal === NY_GRUPPE ? { nyPlass } : { maalKey: maal });
    if (!res) return;
    if (!lagre()) {
      res.angre();
      tegn();
      varsle(t('observations.group_edit.save_failed'), { raw: true, borderColor: '#ef4444', duration: 4000 });
      return;
    }
    tegn();
    const art = obs.species ? speciesDisplayName(obs.species) : t('observations.observasjon');
    varsle(t('observations.move.moved', { art, place: res.sted }), {
      raw: true,
      duration: 5000,
      onUndo: () => {
        if (sendingPagar() || obs.sentTs) { advar('observations.move.sent'); return; }
        res.angre();
        lagre();
        tegn();
      },
    });
  }

  const onPointerDown = (e) => {
    if (drag) { if (e.pointerId !== drag.pointerId) avslutt(); return; }
    if (!e.isPrimary || e.button !== 0) return;
    const rad = finnDraRadForFunn(e.target, e.clientX, e.clientY);
    const obs = rad && observations[Number(rad.dataset.obsIndex)];
    if (!obs) return;
    drag = {
      obs, rad, pointerId: e.pointerId, mus: e.pointerType === 'mouse',
      x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, maal: null, aktiv: false,
    };
    if (!drag.mus) drag.timer = setTimeout(start, HOLDETID_MS);
  };

  const onPointerMove = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    drag.x = e.clientX;
    drag.y = e.clientY;
    if (drag.aktiv) { oppdater(); return; }
    const avstand = Math.hypot(drag.x - drag.x0, drag.y - drag.y0);
    if (drag.mus) {
      if (avstand > MUS_START_PX) start();
    } else if (avstand > SLINGRING_PX) {
      avslutt(); // brukaren rullar sida
    }
  };

  const onPointerUp = (e) => {
    if (!drag || e.pointerId !== drag.pointerId) return;
    if (drag.aktiv) slipp();
    else avslutt();
  };

  const onPointerCancel = (e) => {
    if (drag && e.pointerId === drag.pointerId) avslutt();
  };

  const onKeyDown = (e) => {
    if (e.key === 'Escape' && drag) avslutt();
  };

  // Må vera ikkje-passiv og registrert før berøringa startar, elles rullar
  // iOS sida og avbryt draget med pointercancel. stopPropagation() hindrar òg
  // at botnarket i felt-layout tek over touchmove og lukkar arket.
  const onTouchMove = (e) => {
    if (!drag || !drag.aktiv) return;
    if (e.cancelable) e.preventDefault();
    e.stopPropagation();
    if (e.touches && e.touches.length === 1) {
      drag.x = e.touches[0].clientX;
      drag.y = e.touches[0].clientY;
      oppdater();
    }
  };

  // Langt trykk på Android opnar elles kontekstmenyen midt i draget
  const onContextMenu = (e) => {
    if (drag && !drag.mus) e.preventDefault();
  };

  listeEl.addEventListener('pointerdown', onPointerDown);
  document.addEventListener('pointermove', onPointerMove);
  document.addEventListener('pointerup', onPointerUp);
  document.addEventListener('pointercancel', onPointerCancel);
  document.addEventListener('keydown', onKeyDown);
  listeEl.addEventListener('touchmove', onTouchMove, { passive: false });
  listeEl.addEventListener('contextmenu', onContextMenu);

  return () => {
    avslutt();
    listeEl.removeEventListener('pointerdown', onPointerDown);
    document.removeEventListener('pointermove', onPointerMove);
    document.removeEventListener('pointerup', onPointerUp);
    document.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('keydown', onKeyDown);
    listeEl.removeEventListener('touchmove', onTouchMove);
    listeEl.removeEventListener('contextmenu', onContextMenu);
  };
}
