/**
 * Medobservatør-velger for ÉN observasjon: avkrysningsliste fra medobs-lista
 * («storage.js» sin master-liste) pluss autocomplete-søk mot AOs observatørregister
 * for å legge til noen som ikke står der fra før. Delt mellom registrerings-modalen
 * og redigerings-modalen — samme oppførsel begge steder.
 *
 * Skiller seg fra medobs-modalen i index.html (som styrer master-lista og hvem som
 * er «aktiv som standard») — denne velger bare hvem som gjelder for ÉN observasjon.
 */
import { loadMedobs, saveMedobs } from './storage.js';
import { attachAoObserverAutocomplete } from './ao-observer-autocomplete.js';
import { t } from './i18n.js';

const MEDOBS_MAX = 10;

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

/**
 * @param {object} els - { container, newNameInput, addBtn }
 * @returns {{ setSelected: (names: string[]) => void, getSelected: () => string[] }}
 */
export function initCoObserverPicker(els, onChange = () => {}) {
  const { container, newNameInput, addBtn } = els;
  const selected = new Set();

  function render() {
    const master = loadMedobs().map((it) => it.name).filter(Boolean);
    // Ta med navn valgt på denne observasjonen selv om de ikke lenger står i medobs-lista
    const allNames = Array.from(new Set([...master, ...selected]));
    container.innerHTML = '';
    if (allNames.length === 0) {
      container.innerHTML = `<div style="color:var(--muted);font-size:0.9em;">${t('coobserver.empty')}</div>`;
      return;
    }
    allNames.forEach((name) => {
      const label = document.createElement('label');
      label.style.cssText = 'display:flex;align-items:center;gap:8px;font-weight:normal;margin:0;color:var(--text);';
      label.innerHTML = `<input type="checkbox" style="width:18px;height:18px;" ${selected.has(name) ? 'checked' : ''} /> <span>${escapeHtml(name)}</span>`;
      const cb = label.querySelector('input');
      cb.addEventListener('change', () => {
        if (cb.checked) {
          if (selected.size >= MEDOBS_MAX) {
            cb.checked = false;
            alert(t('coobserver.max_alert', { max: MEDOBS_MAX }));
            return;
          }
          selected.add(name);
        } else {
          selected.delete(name);
        }
        onChange();
      });
      container.appendChild(label);
    });
  }

  function addCoObserver(rawName, alias, ao3Id) {
    const name = rawName.trim();
    if (!name) return;
    if (!selected.has(name) && selected.size >= MEDOBS_MAX) {
      alert(t('coobserver.max_alert', { max: MEDOBS_MAX }));
      return;
    }
    selected.add(name);
    const idNum = Number(ao3Id) > 0 ? Number(ao3Id) : 0;
    // Legg namnet til i medobs-lista òg, slik at det ligg klart neste gong.
    // Alias og eventuell ao3Id (frå AO-autocomplete) blir lagra med.
    const master = loadMedobs();
    const lowName = name.toLowerCase();
    const existing = master.find((it) => it.name === name)
      || master.find((it) => String(it.name || '').trim().toLowerCase() === lowName);
    if (!existing) {
      const ny = { name, alias: alias || '', active: false };
      if (idNum) ny.ao3Id = idNum;
      master.push(ny);
      saveMedobs(master);
    } else {
      if (existing.name !== name && selected.has(existing.name)) {
        selected.delete(existing.name);
        selected.add(name);
      }
      let endret = false;
      if (existing.name !== name) { existing.name = name; endret = true; }
      if (alias && existing.alias !== alias) { existing.alias = alias; endret = true; }
      if (idNum && existing.ao3Id !== idNum) { existing.ao3Id = idNum; endret = true; }
      if (endret) saveMedobs(master);
    }
    render();
    onChange();
  }

  // Autocomplete mot AO sitt observatørregister — nyttig når personen ikkje
  // står i medobs-lista frå før. Delt med fellestur.js, sjå ao-observer-autocomplete.js.
  const ac = attachAoObserverAutocomplete(newNameInput, addCoObserver);

  addBtn.addEventListener('click', () => {
    const treff = ac.resolveUniqueMatch();
    if (treff) {
      const ao3Id = Number(treff.id) > 0 ? Number(treff.id) : null;
      addCoObserver(treff.name, treff.alias, ao3Id);
    } else {
      addCoObserver(newNameInput.value);
    }
    newNameInput.value = '';
    ac.hide();
  });

  // Gjenoppretting frå server (ensureMedobsRestored() i storage.js) skjer i
  // bakgrunnen og kan bli ferdig etter at denne lista allereie stod tom —
  // typisk på ein fersk installasjon/ny eining.
  document.addEventListener('medobs:restored', render);

  return {
    setSelected(items) {
      selected.clear();
      // items kan være strenger eller {name, alias, ao3Id?}-objekter (fra en tidligere lagret
      // observasjon). Alias og ao3Id skrives tilbake til medobs-lista hvis de mangler der.
      const master = loadMedobs();
      let masterChanged = false;
      (items || []).forEach((item) => {
        const name = item && typeof item === 'object' ? item.name : item;
        const alias = item && typeof item === 'object' ? item.alias : '';
        const idNum = item && typeof item === 'object' && Number(item.ao3Id) > 0 ? Number(item.ao3Id) : 0;
        if (!name) return;
        selected.add(name);
        if (alias || idNum) {
          const existing = master.find((it) => it.name === name);
          if (existing) {
            if (alias && existing.alias !== alias) { existing.alias = alias; masterChanged = true; }
            if (idNum && existing.ao3Id !== idNum) { existing.ao3Id = idNum; masterChanged = true; }
          } else {
            const ny = { name, alias: alias || '', active: false };
            if (idNum) ny.ao3Id = idNum;
            master.push(ny);
            masterChanged = true;
          }
        }
      });
      if (masterChanged) saveMedobs(master);
      render();
    },
    getSelected() {
      const master = loadMedobs();
      return Array.from(selected).map((name) => {
        const m = master.find((it) => it.name === name);
        const idNum = m && Number(m.ao3Id) > 0 ? Number(m.ao3Id) : 0;
        if (m && (m.alias || idNum)) {
          const obj = { name };
          if (m.alias) obj.alias = m.alias;
          if (idNum) obj.ao3Id = idNum;
          return obj;
        }
        return name;
      });
    },
  };
}
