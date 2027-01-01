/**
 * Observations-modul for håndtering av observasjoner og CSV-eksport
 */

import { defaultCoObservers, loadMedobs, speciesDisplayName, activityBokmalName, ageBokmalName, genderBokmalName, unitBokmalName, discoveryMethodBokmalName, isNynorsk } from './storage.js';
import { showToast } from './ui.js';
import { t, getLanguage } from './i18n.js';
import { toLocalISOString } from './utils.js';
import { getObservationVisitKey, setVisitLocked } from './visits.js';
import { openEditModal } from './edit-modal.js';
import { buildObservationRow } from './obs-rad.js';

/**
 * Render observasjoner i tabellvisning
 * @param {Array} observations - Liste med observasjoner
 * @param {HTMLElement} obsListEl - Container-element
 * @param {Object} buttons - Objekt med knapper som skal aktiveres
 * @param {Function} saveState - Callback for å lagre state
 */
export function renderObservations(observations, obsListEl, buttons, saveState, options = {}) {
  obsListEl.innerHTML = '';

  if (!observations.length) {
    const item = document.createElement('div');
    item.className = 'obs-empty-msg';
    item.textContent = options.emptyMessage || t('observations.empty_list');
    obsListEl.appendChild(item);
    if (buttons && buttons.obsListToolbar) buttons.obsListToolbar.style.display = 'none';
    if (buttons && buttons.showAllOnMapBtn) buttons.showAllOnMapBtn.disabled = true;
    if (buttons && buttons.copyAo3Btn) buttons.copyAo3Btn.disabled = true;
    return;
  }

  // Grupper observasjoner etter besøk. Eldre observasjoner uten visitId
  // faller tilbake til ett legacy-besøk per lokalitet.
  const groups = [];
  const indexByKey = new Map();
  
  observations.forEach((obs) => {
    const visitKey = getObservationVisitKey(obs);
    let idx = indexByKey.get(visitKey);
    
    if (idx === undefined) {
      idx = groups.length;
      indexByKey.set(visitKey, idx);
      groups.push({
        key: (obs.placeName && obs.placeName.trim()) || t('observations.group_edit.no_place'),
        visitKey,
        items: [],
      });
    }
    
    groups[idx].items.push(obs);
  });
  
  // Sorter obs alfabetisk på aktivt visingsnamn innanfor kvar gruppe
  const sortLocale = getLanguage();
  groups.forEach(group => {
    group.items.sort((a, b) => {
      const an = (speciesDisplayName(a.species) || (a.species && a.species.taxonName) || '').toLowerCase();
      const bn = (speciesDisplayName(b.species) || (b.species && b.species.taxonName) || '').toLowerCase();
      return an.localeCompare(bn, sortLocale);
    });
  });

  const table = document.createElement('table');
  table.className = 'obs-table';

  // Auto table-layout: art-kolonnen (width:100%) tar all ledig plass, mens
  // antall- og handlings-kolonnene krymper til innhold og klumper mot høyre.
  const tbody = document.createElement('tbody');

  groups.forEach((group) => {
    // Finn antall unike arter i denne gruppen
    const uniqueSpecies = new Set(
      group.items
        .map(obs => obs.species && obs.species.taxonName ? obs.species.taxonName.trim().toLowerCase() : null)
        .filter(Boolean)
    );
    const visitLocked = group.items.every(obs => obs.visitLocked);
    // Finn tidligste og seneste klokkeslett i gruppen
    // TODO: Vis også dato ved stedsnavnet når obs spenner over flere dager
    let earliestMs = Infinity;
    let latestMs = -Infinity;
    group.items.forEach(obs => {
      if (obs.timestamp) {
        const t = new Date(obs.timestamp).getTime();
        if (!isNaN(t)) {
          if (t < earliestMs) earliestMs = t;
          if (t > latestMs) latestMs = t;
        }
      }
      // tilKlokkeslett er alltid >= timestamp for samme obs
      const til = obs.tilKlokkeslett || obs.timestamp;
      if (til) {
        const t = new Date(til).getTime();
        if (!isNaN(t) && t > latestMs) latestMs = t;
      }
    });

    const fmt = d => {
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${hh}:${mm}`;
    };

    let timeSpanText = '';
    if (earliestMs < Infinity && latestMs > -Infinity) {
      const fra = fmt(new Date(earliestMs));
      const til = fmt(new Date(latestMs));
      timeSpanText = fra === til ? fra : `${fra}–${til}`;
    }

    const groupRow = document.createElement('tr');
    groupRow.className = 'obs-group-row';
    groupRow.dataset.visitKey = group.visitKey;
    const groupCell = document.createElement('td');
    groupCell.colSpan = 3;
    groupCell.className = 'obs-group-title';

    const groupHeader = document.createElement('div');
    groupHeader.className = 'obs-group-header';

    const nameWrap = document.createElement('div');
    nameWrap.className = 'obs-group-name-wrap';

    const nameSpan = document.createElement('span');
    nameSpan.className = 'obs-group-name';
    nameSpan.textContent = group.key;
    nameWrap.appendChild(nameSpan);

    if (timeSpanText) {
      const timeSpan = document.createElement('span');
      timeSpan.className = 'obs-group-time';
      timeSpan.textContent = timeSpanText;
      nameWrap.appendChild(timeSpan);
    }

    const metaSpan = document.createElement('span');
    metaSpan.className = 'obs-group-meta';
    const artOrd = uniqueSpecies.size === 1 ? t('observations.species_word_singular') : t('observations.species_word_plural');
    metaSpan.textContent = `${uniqueSpecies.size} ${artOrd}`;

    nameWrap.appendChild(metaSpan);
    groupHeader.appendChild(nameWrap);

    const groupActions = document.createElement('div');
    groupActions.className = 'obs-group-actions';

    // ↩ «Gå tilbake til dette besøket»: nye arter havner i akkurat dette
    // besøket, med besøkets starttidspunkt. Ikke blyant — ✏️ betyr allerede
    // «rediger denne observasjonen» på hver rad rett under, og ikke pluss —
    // + er opptatt av antallsknappene. Tilbake-pila sier hva det faktisk er.
    // Selve byttet gjøres i main.js (som eier appState) via CustomEvent.
    const groupPlaceName = (group.items[0] && group.items[0].placeName || '').trim();
    if (groupPlaceName) {
      const usePlaceBtn = document.createElement('button');
      usePlaceBtn.type = 'button';
      usePlaceBtn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5 5.5 5.5 0 0 1-5.5 5.5H11"/></svg>';
      usePlaceBtn.setAttribute('aria-label', t('observations.visit.back_aria', { place: groupPlaceName }));
      usePlaceBtn.title = visitLocked
        ? t('observations.visit.back_title_locked', { place: groupPlaceName })
        : t('observations.visit.back_title_open', { place: groupPlaceName });
      usePlaceBtn.className = 'obs-group-place-btn';
      const groupPlaceId = group.items[0].placeId || null;
      usePlaceBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        document.dispatchEvent(new CustomEvent('obs:bruk-lokalitet', {
          detail: {
            placeName: groupPlaceName,
            placeId: groupPlaceId,
            visitKey: group.visitKey,
            visitLocked,
          },
        }));
      });
      groupActions.appendChild(usePlaceBtn);
    }

    const lockBtn = document.createElement('button');
    lockBtn.type = 'button';
    // Egentegnet hengelås i stedet for 🔓/🔒-emoji. De to emojiene skiller seg
    // kun på bøylens vinkel, og i 34 px-knappen var «åpent besøk» i praksis
    // umulig å skille fra «avsluttet» — flere leste den grønne, åpne låsen som
    // lukket. Samme kur som klokka over fikk.
    // Her er forskjellen hele silhuetten: lukket har bøylen symmetrisk over
    // husets midte, åpen har den svingt ut til HØYRE med den frie enden
    // hengende utenfor huset. Forskjellen bæres av form, ikke av detalj, og
    // leser derfor også i småformat og uten farge.
    lockBtn.innerHTML = visitLocked
      ? '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="4" y="10.5" width="14" height="10.5" rx="2.5"/><path d="M7.5 10.5V7a3.5 3.5 0 0 1 7 0v3.5"/></svg>'
      : '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><rect x="4" y="10.5" width="14" height="10.5" rx="2.5"/><path d="M14.5 10.5V7a3.5 3.5 0 0 1 7 0v2"/></svg>';
    lockBtn.setAttribute('aria-label', visitLocked ? t('observations.visit.lock_aria_locked') : t('observations.visit.lock_aria_open'));
    lockBtn.title = visitLocked
      ? t('observations.visit.lock_title_locked')
      : t('observations.visit.lock_title_open');
    lockBtn.className = `obs-group-lock-btn${visitLocked ? ' is-locked' : ''}`;
    lockBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const nextLocked = !visitLocked;
      setVisitLocked(observations, group.visitKey, nextLocked);
      saveState();
      renderObservations(observations, obsListEl, buttons, saveState, options);
      showToast(nextLocked ? t('observations.visit.lock_toast_locked') : t('observations.visit.lock_toast_reopened'), { raw: true });
    });
    groupActions.appendChild(lockBtn);

    const editGroupBtn = document.createElement('button');
    editGroupBtn.type = 'button';
    editGroupBtn.className = 'obs-group-edit-btn';
    editGroupBtn.innerHTML = '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 1 1 3 3L7 19l-4 1 1-4Z"/></svg>';
    editGroupBtn.setAttribute('aria-label', t('observations.group_edit.btn_aria', { place: group.key }));
    editGroupBtn.title = t('observations.group_edit.btn_title');
    editGroupBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      document.dispatchEvent(new CustomEvent('obs:rediger-gruppe', {
        detail: { visitKey: group.visitKey },
      }));
    });
    groupActions.appendChild(editGroupBtn);

    groupHeader.appendChild(groupActions);
    groupCell.appendChild(groupHeader);

    groupRow.appendChild(groupCell);
    tbody.appendChild(groupRow);

    group.items.forEach((obs, obsIndex) => {
      const globalIndex = observations.indexOf(obs);
      const tr = buildObservationRow(obs, {
        hostEl: obsListEl,
        altBg: obsIndex % 2 === 1,
        showIncludeCheckbox: Boolean(options.showIncludeCheckbox),
        isIncluded: options.isIncluded,
        onToggleInclude: options.onToggleInclude,
        onCountChange: () => {
          obs.tilKlokkeslett = toLocalISOString(new Date());
          saveState();
        },
        onEdit: () => {
          if (globalIndex === -1) return;
          openEditModal(observations, globalIndex, () => {
            renderObservations(observations, obsListEl, buttons, saveState, options);
            saveState();
          });
        },
        onDelete: () => {
          if (globalIndex === -1) return;
          const deletedObs = observations[globalIndex];
          const deletedIndex = globalIndex;
          const speciesName = (deletedObs.species && speciesDisplayName(deletedObs.species)) || t('observations.observasjon');

          observations.splice(globalIndex, 1);
          try { window.nyttaar?.onObservationDeleted?.(deletedObs); } catch { /* Ignorer */ }
          renderObservations(observations, obsListEl, buttons, saveState, options);
          saveState();

          showToast(t('observations.deleted_toast', { art: speciesName }), {
            duration: 5000,
            onUndo: () => {
              observations.splice(deletedIndex, 0, deletedObs);
              renderObservations(observations, obsListEl, buttons, saveState, options);
              saveState();
              showToast(t('observations.restored_toast', { art: speciesName }));
            },
          });
        },
      });
      if (globalIndex !== -1) {
        tr.dataset.obsIndex = String(globalIndex);
      }
      tr.dataset.visitKey = group.visitKey;
      tbody.appendChild(tr);
    });
  });

  table.appendChild(tbody);
  obsListEl.appendChild(table);

  // Aktiver knapper
  if (buttons.exportBtn) buttons.exportBtn.disabled = false;
  if (buttons.copyBtn) buttons.copyBtn.disabled = false;
  if (buttons.copyOpenBtn) buttons.copyOpenBtn.disabled = false;
  if (buttons.copyAo3Btn) buttons.copyAo3Btn.disabled = false;
  if (buttons.shareBtn) buttons.shareBtn.disabled = false;
  if (buttons.clearBtn) buttons.clearBtn.disabled = false;
  if (buttons.aoDirectBtn) buttons.aoDirectBtn.disabled = false;
  if (buttons.obsListToolbar) buttons.obsListToolbar.style.display = 'flex';
  if (buttons.showAllOnMapBtn) buttons.showAllOnMapBtn.disabled = false;
}

/**
 * Konverter observasjoner til CSV-format for Artsobservasjoner
 * @param {Array} observations - Liste med observasjoner
 * @returns {string} - CSV-streng
 */
// Empirisk verifisert 2026-09-10 mot AOs egen «Importer observasjoner»-side (samme
// CSV-mekanisme som ao_import.py bruker): '1', 'X' og 'Ja' ble riktignok tolket som
// avkrysset for «Ikke gjenfunnet»/«Interessant observasjon», men IKKE for «Usikker
// artsbestemming» (artsnavnet fikk ingen [?]-markering) — og 'Sant' feilet for alle
// tre. Kun 'true' ga korrekt avkrysning på tvers av alle testede felt. «Ikke spontan»
// kunne ikke observeres direkte (vises ikke i kontroller-siden), men antas å følge
// samme koding som «Usikker artsbestemming» siden de vises sammen i AOs skjema.
// Oppdater samme konstant i src/ao_import.py hvis dette noensinne endrer seg.
const AO_BOOL_TRUE = 'true';

export function toCsv(observations, { ao3 = false, speciesGroupId = null } = {}) {
  if (!observations.length) return '';

  const SEP = '\t';
  const erPattedyr = (speciesGroupId != null && String(speciesGroupId) !== '8')
    || (speciesGroupId == null && observations.every((o) => String(o.speciesGroupId || (o.species && o.species.speciesGroupId) || '8') !== '8'));

  const header = [
    'Artsnavn',
    'Lokalitetsnavn',
  ];
  if (!erPattedyr) {
    header.push('Superlokalitet');
  }
  header.push(
    'Nord',
    'Øst',
    'Nøyaktighet',
    'Fra dato',
    'Til dato',
    'Fra klokkeslett',
    'Til klokkeslett',
    'Antall',
  );
  if (erPattedyr) {
    header.push('Enhet');
  }
  header.push(
    'Alder',
    'Kjønn',
    'Aktivitet',
  );
  if (erPattedyr) {
    header.push('Metode');
  }
  header.push(
    'Kommentar (synlig for alle)',
    'Privat kommentar (kun synlig for deg selv)',
    'Skjul funn til dato',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Medobservatør',
    'Bestemmelsesmetode',
    'Natursystem',
    'Beskriv natursystem',
    'Livsmedium',
    'Beskriv livsmedium',
    'Art som livsmedium',
    'Beskriv art som livsmedium',
    'Dybde min',
    'Dybde maks',
    'Høyde min',
    'Høyde maks',
    'Andrehånds',
    'Usikker artsbestemming',
    'Ikke spontan',
    'Interessant observasjon',
    'Ikke gjenfunnet',
    'Ikke funnet',
    'Offentlig samling',
    'Privat samling',
    'Referansenummer i samling',
    'Beskrivelse artsbestemming',
    'Bestemt av',
    'Bestemt av (fritekst)',
    'Bestemmelsesår',
    'Bekreftet av',
    'Bekreftet av (fritekst)',
    'Bekreftelsesår',
  );

  const idxSuper = header.indexOf('Superlokalitet');
  const idxFraDato = header.indexOf('Fra dato');
  const idxTilDato = header.indexOf('Til dato');
  const idxFraTid = header.indexOf('Fra klokkeslett');
  const idxTilTid = header.indexOf('Til klokkeslett');
  const idxAntall = header.indexOf('Antall');
  const idxEnhet = header.indexOf('Enhet');
  const idxAlder = header.indexOf('Alder');
  const idxKjonn = header.indexOf('Kjønn');
  const idxAktivitet = header.indexOf('Aktivitet');
  const idxMetode = header.indexOf('Metode');
  const idxKommentar = header.indexOf('Kommentar (synlig for alle)');
  const idxPrivatKommentar = header.indexOf('Privat kommentar (kun synlig for deg selv)');
  const idxSkjul = header.indexOf('Skjul funn til dato');
  const idxMedobsStart = header.indexOf('Medobservatør');
  const idxNatursystem = header.indexOf('Natursystem');
  const idxBeskrivArtLivs = header.indexOf('Beskriv art som livsmedium');
  const idxAndrehands = header.indexOf('Andrehånds');
  const idxUsikker = header.indexOf('Usikker artsbestemming');
  const idxIkkeSpontan = header.indexOf('Ikke spontan');
  const idxInteressant = header.indexOf('Interessant observasjon');
  const idxIkkeGjenfunnet = header.indexOf('Ikke gjenfunnet');
  const idxIkkeFunnet = header.indexOf('Ikke funnet');

  let kolonner = header.map((_, i) => i);
  let idxProsjektStart = -1;
  if (ao3) {
    // AO3-malen har egne navn og mangler disse AO2-feltene.
    if (idxSuper !== -1) header[idxSuper] = 'Hovedlokalitet';
    header[idxKommentar] = 'Merknad (synlig for alle)';
    header[idxPrivatKommentar] = 'Privat merknad (kun synlig for deg selv)';
    idxProsjektStart = header.length;
    header.push('Prosjekt', 'Prosjekt', 'Prosjekt');
    kolonner = header.map((_, i) => i)
      .filter((i) => (i < idxNatursystem || i > idxBeskrivArtLivs) && i !== idxInteressant);
  }
  const lines = [kolonner.map((i) => header[i]).join(SEP)];

  for (const obs of observations) {
    // Kråke: AO har slått sammen kråke og svartkråke – begge heter nå "kråke" i navnebasen.
    // Bruk latinsk navn for å unngå tvetydighet ved import. Fjern HTML-tags fra scientificNameHtml.
    // TODO: Fjern dette unntaket når AO har fikset navnekonflikten (~juli 2026).
    const taxonName = (obs.species && (obs.species.aoNavn || obs.species.taxonName)) || '';
    const useLatin = taxonName.toLowerCase() === 'kråke' && obs.species && obs.species.scientificNameHtml;
    const resolvedName = useLatin
      ? obs.species.scientificNameHtml.replace(/<[^>]+>/g, '').trim()
      : taxonName;
    const name = resolvedName.replace(/[;\t]/g, ',');
    // Bruk lokalitets-ID hvis tilgjengelig, ellers navn (unngår tvetydighet ved import)
    const sted = ao3 ? obs.placeName : obs.placeId || obs.placeName;
    const place = String(sted || '').replace(/[;\t]/g, ',');
    const count = obs.count != null ? String(obs.count) : '';
    const unit = unitBokmalName(obs.unit || '').replace(/[;\t]/g, ',');
    const activity = activityBokmalName(obs.activity || '').replace(/[;\t]/g, ',');
    const age = ageBokmalName(obs.age || '').replace(/[;\t]/g, ',');
    const gender = genderBokmalName(obs.gender || '').replace(/[;\t]/g, ',');
    const discoveryMethod = discoveryMethodBokmalName(obs.discoveryMethod || '').replace(/[;\t]/g, ',');
    const comment = (obs.comment || '').replace(/[;\t]/g, ',');
    const privateComment = (obs.privateComment || '').replace(/[;\t]/g, ',');

    // Dato (Fra/til = samme dag) – format DD.MM.YYYY
    let dateStr = '';
    let timeStr = '';

    if (obs.timestamp) {
      const d = new Date(obs.timestamp);
      if (!isNaN(d.getTime())) {
        const dd = String(d.getDate()).padStart(2, '0');
        const mm = String(d.getMonth() + 1).padStart(2, '0');
        const yyyy = d.getFullYear();
        dateStr = `${dd}.${mm}.${yyyy}`;

        // Tidspunkt – format HH:MM (unntatt hvis 00:00, som betyr tid ikke er satt)
        const hh = String(d.getHours()).padStart(2, '0');
        const mi = String(d.getMinutes()).padStart(2, '0');
        if (hh !== '00' || mi !== '00') {
          timeStr = `${hh}:${mi}`;
        }
      }
    }
    // Til klokkeslett (periode)
    let tilTimeStr = '';
    if (obs.tilKlokkeslett) {
      const t = new Date(obs.tilKlokkeslett);
      if (!isNaN(t.getTime())) {
        const hh = String(t.getHours()).padStart(2, '0');
        const mi = String(t.getMinutes()).padStart(2, '0');
        tilTimeStr = `${hh}:${mi}`;
      }
    }

    if (!dateStr) {
      const d = new Date();
      const dd = String(d.getDate()).padStart(2, '0');
      const mm = String(d.getMonth() + 1).padStart(2, '0');
      const yyyy = d.getFullYear();
      dateStr = `${dd}.${mm}.${yyyy}`;
    }

    const cols = new Array(header.length).fill('');
    cols[0] = name;
    cols[1] = place;
    cols[idxFraDato] = dateStr;
    cols[idxTilDato] = dateStr;
    cols[idxFraTid] = timeStr;
    cols[idxTilTid] = tilTimeStr ? tilTimeStr : timeStr;
    cols[idxAntall] = count;
    if (idxEnhet !== -1) cols[idxEnhet] = unit;
    cols[idxAlder] = age;
    cols[idxKjonn] = gender;
    cols[idxAktivitet] = activity;
    if (idxMetode !== -1) cols[idxMetode] = discoveryMethod;
    cols[idxKommentar] = comment;
    cols[idxPrivatKommentar] = privateComment;

    // Skjul funn til dato — konverter YYYY-MM-DD → DD.MM.YYYY
    if (obs.hideUntil) {
      const parts = obs.hideUntil.split('-');
      if (parts.length === 3) {
        cols[idxSkjul] = `${parts[2]}.${parts[1]}.${parts[0]}`;
      }
    }

    // Flere felt-modalen — se AO_BOOL_TRUE-kommentaren over
    const avkrysset = ao3 ? 'X' : AO_BOOL_TRUE;
    if (obs.secondhand) cols[idxAndrehands] = avkrysset;
    if (obs.uncertain) cols[idxUsikker] = avkrysset;
    if (obs.notSpontaneous) cols[idxIkkeSpontan] = avkrysset;
    if (obs.interesting) cols[idxInteressant] = AO_BOOL_TRUE;
    if (obs.notRefound) cols[idxIkkeGjenfunnet] = avkrysset;
    if (obs.notFound) cols[idxIkkeFunnet] = avkrysset;
    if (ao3 && (obs.notRefound || obs.notFound)) cols[idxAntall] = '';

    // Medobservatører (10 kolonner)
    if (Array.isArray(obs.coObservers)) {
      for (let i = 0; i < 10; i++) {
        let v = obs.coObservers[i];
        if (v && typeof v === 'object') {
          v = ao3 ? v.name || v.alias : v.alias || v.name;
        }
        if (!v || v === 'undefined' || v === null) v = '';
        cols[idxMedobsStart + i] = String(v).replace(/[;\t]/g, ',');
      }
    }

    if (idxProsjektStart !== -1 && obs.project && obs.project.name) {
      cols[idxProsjektStart] = String(obs.project.name).replace(/[;\t]/g, ',');
    }

    lines.push(ao3
      ? kolonner.map((i) => cols[i].replace(/[\r\n]+/g, ' ')).join(SEP)
      : cols.join(SEP));
  }

  return lines.join('\n');
}
