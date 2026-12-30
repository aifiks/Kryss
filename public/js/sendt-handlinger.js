import { loadActivities, loggInnMedLagretLegitimasjon } from './api.js';
import { activityBokmalName, activityDisplayName, speciesDisplayName } from './storage.js';
import { getSpeciesMeta, getNynorskByLatin } from './species_offline.js';
import { initCoObserverPicker } from './coobserver-picker.js';
import { t } from './i18n.js';
import { showConfirmDialog } from './ui.js';

/**
 * Visningsnavn for art på et AO-funn eller lagret observasjonsart.
 * Beholder kanonisk `taxonName` urørt og bruker `speciesDisplayName()`
 * slik at aktivt appspråk (nynorsk/bokmål) styrer visningen.
 * @param {{taxonName?: string, nynorsk?: string|null, nameNno?: string|null, nameNob?: string|null, norwegian?: string|null}|null|undefined} funnEllerArt
 * @param {string|boolean} [userLanguage]
 * @returns {string}
 */
export function visSentArtNavn(funnEllerArt, userLanguage = undefined) {
  if (!funnEllerArt) return '';
  return speciesDisplayName(funnEllerArt, userLanguage) || funnEllerArt.taxonName || '';
}

/**
 * Beriker AO-funn (som kun har bokmål `taxonName` og eventuelt `scientificName`
 * fra Artsobservasjoner) med nynorsk visningsnavn fra lokal artsliste, slik
 * at «Tidligere sendt» kan vise nynorsk uten å endre kanonisk `taxonName`.
 *
 * Slår opp første treff først slik at `/data/norske_arter.json` bare hentes og
 * indekseres én gang, og feiler stille hvis lokal artsliste er utilgjengelig.
 * @param {Array<object>} liste
 * @param {{lookupMeta?: Function, lookupNynorskByLatin?: Function}} [deps]
 * @returns {Promise<boolean>} true hvis minst ett element fikk nytt nynorsknavn
 */
export async function berikFunnMedArtsnavn(liste, deps = {}) {
  if (!Array.isArray(liste) || !liste.length) return false;
  const lookupMeta = deps.lookupMeta || getSpeciesMeta;
  const lookupNynorskByLatin = deps.lookupNynorskByLatin || getNynorskByLatin;

  const trengerBerikelse = liste.filter(
    (item) => item && typeof item === 'object' && !item.nynorsk && !item.nameNno && (item.scientificName || item.taxonName),
  );
  if (!trengerBerikelse.length) return false;

  const berikEtt = async (item) => {
    try {
      const meta = await lookupMeta(item.scientificName, item.taxonName);
      let nynorsk = (meta && (meta.nameNno || meta.nynorsk)) || null;
      if (!nynorsk && item.scientificName) {
        nynorsk = await lookupNynorskByLatin(item.scientificName);
      }
      if (!item.nameNob && ((meta && meta.nameNob) || item.taxonName)) {
        item.nameNob = item.taxonName || meta.nameNob;
      }
      if (meta && typeof meta.antallFunn === 'number' && typeof item.antallFunn !== 'number') {
        item.antallFunn = meta.antallFunn;
      }
      if (meta && typeof meta.isSub === 'boolean' && typeof item.isSub !== 'boolean') {
        item.isSub = meta.isSub;
      }
      if (nynorsk) {
        item.nynorsk = nynorsk;
        item.nameNno = nynorsk;
        return true;
      }
    } catch {
      // Stille degradering: visningsnavn faller tilbake til `taxonName`.
    }
    return false;
  };

  let endret = await berikEtt(trengerBerikelse[0]);
  if (trengerBerikelse.length > 1) {
    const resten = await Promise.all(trengerBerikelse.slice(1).map(berikEtt));
    if (resten.some(Boolean)) endret = true;
  }
  return endret;
}

// Ett handlingsvindu for et sted/dag eller sletting av ett eget funn.
// Utvalget fryses ved åpning, og kall sendes sekvensielt uten automatisk retry.
export function initSendtHandlinger({ hentTokens, onEndring, onFjernet, erOpptatt }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'gruppe-modal';
  dialog.tabIndex = -1;
  dialog.setAttribute('aria-labelledby', 'gm-tittel');
  dialog.innerHTML = `
    <div class="modal-topp"><h2 id="gm-tittel"></h2>
      <button type="button" class="lukk" id="gm-lukk" aria-label="${t('common.close')}">✕</button></div>
    <p id="gm-utvalg" class="modal-funn"></p>
    <p id="gm-omfang" class="seksjon-info"></p>
    <div id="gm-valg" class="em-rad">
      <label for="gm-handling">${t('sendt_actions.what_to_do')}</label>
      <select id="gm-handling">
        <option value="aktivitet">${t('sendt_actions.opt_activity')}</option>
        <option value="tid">${t('sendt_actions.opt_time')}</option>
        <option value="medobs">${t('sendt_actions.opt_medobs')}</option>
        <option value="fjern">${t('sendt_actions.opt_remove')}</option>
        <option value="slett">${t('sendt_actions.opt_delete')}</option>
      </select>
    </div>
    <div id="gm-aktivitet-felt" class="em-rad">
      <label for="gm-aktivitet">${t('sendt_actions.new_activity')}</label><select id="gm-aktivitet"></select>
    </div>
    <div id="gm-tid-felt" class="em-rad-par" hidden>
      <div class="em-rad"><label for="gm-fra">${t('sendt_actions.time_from')}</label><input id="gm-fra" type="time" required></div>
      <div class="em-rad"><label for="gm-til">${t('sendt_actions.time_to')}</label><input id="gm-til" type="time" required></div>
    </div>
    <div id="gm-medobs-felt" hidden>
      <div class="em-rad">
        <label for="gm-medobs-modus">${t('sendt_actions.medobs_mode_label')}</label>
        <select id="gm-medobs-modus">
          <option value="add">${t('sendt_actions.medobs_mode_add')}</option>
          <option value="remove">${t('sendt_actions.medobs_mode_remove')}</option>
          <option value="replace">${t('sendt_actions.medobs_mode_replace')}</option>
        </select>
      </div>
      <p id="gm-medobs-info" class="seksjon-info"></p>
      <div id="gm-medobs-liste" class="gruppe-medobs-liste"></div>
      <div class="em-rad">
        <label for="gm-medobs-sok">${t('sendt_actions.medobs_search_label')}</label>
        <div class="gruppe-medobs-sok">
          <input id="gm-medobs-sok" type="text" placeholder="${t('sendt_actions.medobs_search_placeholder')}" autocomplete="off">
          <button id="gm-medobs-legg-til" type="button" class="btn-liten">${t('common.add')}</button>
        </div>
      </div>
    </div>
    <p id="gm-gjelder" class="seksjon-info"></p>
    <p id="gm-advarsel" class="gruppe-advarsel" hidden></p>
    <p id="gm-status" class="modal-status" role="status" aria-live="polite"></p>
    <ol id="gm-resultater" class="gruppe-resultater"></ol>
    <div class="modal-bunn">
      <button type="button" class="btn-liten" id="gm-avbryt">${t('common.cancel')}</button>
      <button type="button" class="btn-liten primar" id="gm-utfor">${t('sendt_actions.execute')}</button>
    </div>`;
  document.body.append(dialog);
  const el = (id) => dialog.querySelector(`#gm-${id}`);
  let utvalg = [];
  let gruppe = null;
  let opptatt = false;
  let ferdig = false;
  let retur = null;
  let aktivitetLasting = null;
  let harAktiviteter = false;
  let visningsnr = 0;
  let medobsKlar = false;
  let medobsHenter = false;
  const uavklarte = new Set();
  const medobsVelger = initCoObserverPicker({
    container: el('medobs-liste'), newNameInput: el('medobs-sok'), addBtn: el('medobs-legg-til'),
  }, tegnValg);

  function maal() {
    return utvalg.filter((f) => el('handling').value === 'fjern'
      ? f.canRemoveSelf === true : f.isReporter === true);
  }

  function tegnValg() {
    const handling = el('handling').value;
    const antall = maal().length;
    el('aktivitet-felt').hidden = handling !== 'aktivitet';
    el('tid-felt').hidden = handling !== 'tid';
    el('medobs-felt').hidden = handling !== 'medobs';
    el('advarsel').hidden = !['fjern', 'slett'].includes(handling);
    el('advarsel').textContent = handling === 'slett'
      ? t('sendt_actions.warn_delete', { n: antall })
      : t('sendt_actions.warn_remove', { n: antall });
    const tekster = {
      aktivitet: t('sendt_actions.btn_activity', { n: antall }),
      tid: t('sendt_actions.btn_time', { n: antall }),
      fjern: t('sendt_actions.btn_remove', { n: antall }),
      slett: t('sendt_actions.btn_delete', { n: antall }),
      medobs: t('sendt_actions.btn_medobs', { n: antall }),
    };
    el('utfor').textContent = tekster[handling];
    if (handling === 'medobs') {
      const valgte = medobsVelger.getSelected().length;
      const modus = el('medobs-modus').value;
      const personer = valgte === 1
        ? t('sendt_actions.medobs_person_one')
        : t('sendt_actions.medobs_person_many', { n: valgte });
      el('medobs-info').textContent = t(`sendt_actions.medobs_info_${modus}`);
      el('utfor').textContent = {
        add: t('sendt_actions.btn_medobs_add', { people: personer, n: antall }),
        remove: t('sendt_actions.btn_medobs_remove', { people: personer, n: antall }),
        replace: valgte
          ? t('sendt_actions.btn_medobs_replace', { people: personer, n: antall })
          : t('sendt_actions.btn_medobs_clear_all', { n: antall }),
      }[modus];
    }
    // Medobs-knappen skal ikke bare virke deaktivert — den skal være borte
    // helt til AO har bekreftet medobservatørvalgene, slik at ingen kan
    // trykke gjennom en masseendring som aldri ble kontrollert (testnavnet
    // «uten automatisk masseendring» beskriver nettopp dette).
    el('utfor').hidden = handling === 'medobs' && !medobsKlar;
    el('utfor').disabled = ferdig || opptatt || antall === 0
      || (handling === 'aktivitet' && !harAktiviteter)
      || (handling === 'medobs' && el('medobs-modus').value !== 'replace'
        && medobsVelger.getSelected().length === 0);
    el('utfor').classList.toggle('farlig', handling === 'slett');
    el('gjelder').textContent = handling === 'fjern'
      ? t('sendt_actions.applies_remove', { n: antall })
      : t('sendt_actions.applies_own', { n: antall });
  }

  function laas(verdi) {
    opptatt = verdi;
    dialog.setAttribute('aria-busy', String(verdi));
    for (const felt of dialog.querySelectorAll('button, select, input')) felt.disabled = verdi;
    if (verdi) dialog.focus();
    if (!verdi) tegnValg();
  }

  function lukk() {
    if (opptatt) return;
    dialog.close();
    if (retur?.isConnected) {
      const meny = retur.closest('details');
      (meny && !meny.open ? meny.querySelector('summary') : retur).focus();
    } else {
      const sted = [...document.querySelectorAll('[data-sted-handlinger]')]
        .find((knapp) => knapp.dataset.stedHandlinger === retur?.dataset.stedHandlinger);
      (sted || document.getElementById('ao-oppdater'))?.focus();
    }
  }

  async function aapne(funn, info, utloeser, enkelt = false) {
    if (opptatt || erOpptatt()) return;
    const nr = ++visningsnr;
    utvalg = funn.map((f) => ({ ...f }));
    gruppe = info.expectedGroup || null;
    ferdig = false;
    medobsKlar = false;
    medobsHenter = false;
    retur = utloeser;
    el('tittel').textContent = enkelt ? t('sendt_actions.delete_title', { species: visSentArtNavn(utvalg[0]) }) : info.tittel;
    const egne = utvalg.filter((f) => f.isReporter === true).length;
    const med = utvalg.filter((f) => f.canRemoveSelf === true).length;
    const ukjent = utvalg.length - egne - med;
    el('utvalg').textContent = t('sendt_actions.selection_summary', { total: utvalg.length, own: egne, with: med })
      + (ukjent ? t('sendt_actions.selection_unknown', { n: ukjent }) : '');
    el('omfang').textContent = enkelt ? `${info.tittel} · ${[utvalg[0].quantity, visSentArtNavn(utvalg[0])].filter(Boolean).join(' ')}`
      : t('sendt_actions.scope_all')
        + (info.avkortet ? t('sendt_actions.scope_truncated') : '');
    el('valg').hidden = enkelt;
    el('handling').value = enkelt ? 'slett' : (egne ? 'aktivitet' : 'fjern');
    for (const opt of el('handling').options) opt.disabled = opt.value === 'fjern' ? med === 0 : egne === 0;
    el('status').textContent = '';
    el('status').className = 'modal-status';
    el('resultater').replaceChildren();
    medobsVelger.setSelected([]);
    el('medobs-sok').value = '';
    el('medobs-modus').value = 'add';
    el('fra').value = '';
    el('til').value = '';
    el('avbryt').textContent = t('common.cancel');
    laas(false);
    if (!dialog.open) dialog.showModal();
    if (!enkelt) el('handling').focus();
    else el('avbryt').focus();
    if (!aktivitetLasting) aktivitetLasting = loadActivities().catch(() => null);
    const aktiviteter = await aktivitetLasting;
    if (nr !== visningsnr || !dialog.open) return;
    if (Array.isArray(aktiviteter) && aktiviteter.length) {
      el('aktivitet').replaceChildren();
      for (const a of aktiviteter) {
        const option = document.createElement('option');
        option.value = a.value;
        option.textContent = activityDisplayName(a.label);
        el('aktivitet').append(option);
      }
      harAktiviteter = true;
    } else {
      aktivitetLasting = null;
      el('status').textContent = t('sendt_actions.activities_failed');
    }
    if (!opptatt) tegnValg();
  }

  async function lastMedobs() {
    if (medobsKlar || medobsHenter) return;
    const f = maal()[0];
    if (!f) return;
    const nr = visningsnr;
    medobsHenter = true;
    el('status').textContent = t('sendt_actions.checking_medobs');
    async function hent() {
      return fetch('/api/ao-coobserver-setup', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...hentTokens(), sightingId: f.sightingId, ...(gruppe ? { expectedGroup: gruppe } : {}) }),
      }).then((r) => r.json());
    }
    let svar;
    try {
      svar = await hent();
      if (svar.needsLogin && await loggInnMedLagretLegitimasjon('needs-login')) svar = await hent();
    } catch { svar = { ok: false }; }
    if (nr !== visningsnr || !dialog.open) return;
    medobsHenter = false;
    medobsKlar = svar.ok === true;
    el('status').textContent = medobsKlar ? '' : svar.error || t('sendt_actions.medobs_check_failed');
    tegnValg();
  }

  el('medobs-modus').addEventListener('change', tegnValg);
  el('handling').addEventListener('change', () => {
    tegnValg();
    if (el('handling').value === 'medobs') lastMedobs();
  });
  el('lukk').addEventListener('click', lukk);
  el('avbryt').addEventListener('click', lukk);
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); lukk(); });
  dialog.addEventListener('keydown', (e) => {
    if (opptatt && e.key === 'Tab') { e.preventDefault(); dialog.focus(); }
  });
  window.addEventListener('beforeunload', (e) => { if (opptatt) { e.preventDefault(); e.returnValue = ''; } });

  el('utfor').addEventListener('click', async () => {
    if (opptatt || ferdig) return;
    const handling = el('handling').value;
    const funn = maal();
    if (!funn.length) return;
    if (funn.some((f) => uavklarte.has(String(f.sightingId)))) {
      el('status').textContent = t('sendt_actions.uncertain_block');
      return;
    }
    let endringer = {};
    if (handling === 'tid') {
      const fra = el('fra').value;
      const til = el('til').value;
      if (!/^\d{2}:\d{2}$/.test(fra) || !/^\d{2}:\d{2}$/.test(til) || til < fra) {
        el('status').textContent = t('sendt_actions.invalid_time');
        el('fra').focus();
        return;
      }
      endringer = { time_from: fra, time_to: til };
    } else if (handling === 'medobs') {
      if (!medobsKlar) return;
      if (el('medobs-sok').value.trim()) {
        el('status').textContent = t('sendt_actions.medobs_pending_input');
        el('medobs-sok').focus();
        return;
      }
      const valgte = medobsVelger.getSelected();
      const sesjon = hentTokens();
      const harAo3 = Boolean(sesjon.ao3Cookies && sesjon.ao3UserId);
      if (valgte.some((person) => typeof person !== 'object'
          || (!person.alias?.trim() && !(harAo3 && Number(person.ao3Id) > 0)))) {
        el('status').textContent = t('sendt_actions.medobs_missing_alias');
        return;
      }
      const modus = el('medobs-modus').value;
      const medobsEndring = {
        mode: modus,
        aliases: valgte.map((person) => String(person.alias || person.name || person.ao3Id).trim()),
      };
      if (valgte.length > 0 && (harAo3 || valgte.some((person) => Number(person.ao3Id) > 0))) {
        medobsEndring.ao3Members = valgte.map((person) => ({
          ...(Number(person.ao3Id) > 0 ? { ao3Id: Number(person.ao3Id) } : {}),
          ...(person.alias?.trim() ? { alias: person.alias.trim() } : {}),
          ...(person.name?.trim() ? { name: person.name.trim() } : {}),
        }));
      }
      endringer = { coobservers: medobsEndring };
      const liste = valgte.length ? valgte.map((person) => (person.alias ? `${person.name} (${person.alias})` : person.name)).join('\n')
        : t('sendt_actions.medobs_none_clear');
      const confirmKey = {
        add: 'sendt_actions.medobs_confirm_add',
        remove: 'sendt_actions.medobs_confirm_remove',
        replace: 'sendt_actions.medobs_confirm',
      }[modus];
      const okMedobs = await showConfirmDialog({
        id: 'sendt-medobs-confirm-dialog',
        title: t('sendt_actions.confirm_title'),
        message: t(confirmKey, { n: funn.length, title: el('tittel').textContent, list: liste }),
        cancelText: t('common.cancel'),
        confirmText: t('sendt_actions.update_btn'),
      });
      if (!okMedobs) return;
    } else if (handling === 'aktivitet') {
      if (!harAktiviteter) return;
      endringer = { activity_id: el('aktivitet').value,
        activity_navn: activityBokmalName(el('aktivitet').selectedOptions[0].textContent) };
    }
    if (['fjern', 'slett'].includes(handling)) {
      const actionLabel = el('utfor').textContent;
      const okDanger = await showConfirmDialog({
        id: 'sendt-danger-confirm-dialog',
        title: `${actionLabel}?`,
        message: `${el('tittel').textContent}\n${el('omfang').textContent}\n\n${el('advarsel').textContent}`,
        cancelText: t('common.cancel'),
        confirmText: actionLabel,
        danger: true,
      });
      if (!okDanger) return;
    }
    const tokens = { ...hentTokens() };
    laas(true);
    let bekreftede = 0;
    let stoppet = false;
    for (const [i, f] of funn.entries()) {
      const artNavn = visSentArtNavn(f);
      el('status').textContent = t('sendt_actions.processing', { i: i + 1, total: funn.length, species: artNavn });
      el('status').className = 'modal-status jobber';
      let svar;
      try {
        const path = handling === 'slett' ? '/api/ao-delete-sighting'
          : handling === 'fjern' ? '/api/ao-remove-me' : '/api/ao-sighting-save';
        svar = await fetch(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...tokens, sightingId: f.sightingId,
            ...(gruppe ? { expectedGroup: gruppe } : {}),
            ...(['aktivitet', 'tid', 'medobs'].includes(handling) ? { endringer } : {}) }),
        }).then((r) => r.json());
      } catch {
        svar = { ok: false, uncertain: true, error: t('sendt_actions.lost_connection') };
      }
      const bekreftet = svar.ok === true && (['slett', 'fjern'].includes(handling)
        ? svar.verified === true : svar.bekreftet === true);
      const rad = document.createElement('li');
      if (bekreftet) {
        bekreftede++;
        rad.textContent = t('sendt_actions.row_confirmed', { qty: f.quantity ?? '', species: artNavn }).replace(/✓\s+/, '✓ ');
        if (['fjern', 'slett'].includes(handling)) onFjernet(f.sightingId);
        else onEndring(f.sightingId, endringer, svar.ao);
      } else {
        stoppet = true;
        if (svar.uncertain || svar.ok === true) uavklarte.add(String(f.sightingId));
        rad.textContent = `⚠ ${[f.quantity, artNavn].filter(Boolean).join(' ')}: ${svar.error
          || (svar.avvik || []).join('; ') || t('sendt_actions.row_unconfirmed')}`;
      }
      el('resultater').append(rad);
      if (stoppet) break;
    }
    ferdig = true;
    laas(false);
    el('handling').disabled = true;
    el('status').className = 'modal-status';
    el('status').textContent = stoppet
      ? t('sendt_actions.stopped', { confirmed: bekreftede, total: funn.length })
      : t('sendt_actions.finished', { confirmed: bekreftede, total: funn.length });
    el('avbryt').textContent = t('sendt_actions.done_btn');
    el('avbryt').focus();
  });

  return {
    aapneGruppe: (funn, info, knapp) => aapne(funn, info, knapp),
    slettFunn: (funn, info, knapp) => aapne([funn], info, knapp, true),
    erOpptatt: () => opptatt,
  };
}
