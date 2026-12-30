/**
 * Delt autocomplete-dropdown mot AOs observatørregister (/api/ao-search-observers).
 * Brukt både av medobservatør-velgeren for én observasjon (coobserver-picker.js,
 * registrerings-/redigerings-modalen) og av fellesturens medobservatør-liste
 * (fellestur.js) — samme oppførsel alle steder: debounce, ★ for kjente
 * medobservatører, by, piltast-/Enter-navigasjon.
 *
 * Stille uten treff når brukeren ikke er innlogget mot AO (mangler ao_tokens
 * i localStorage) — navnet kan uansett skrives inn manuelt, autocomplete er
 * bare en snarvei.
 *
 * Forutsetter CSS-klassene .medobs-ac-wrap/.medobs-ac-list/.medobs-ac-item/
 * .medobs-ac-spinner/.ac-fav/.ac-city (se index.html for definisjonen).
 */

import { t } from './i18n.js';

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

function getAoTokens() {
  try { return JSON.parse(localStorage.getItem('ao_tokens') || '{}'); }
  catch { return {}; }
}

async function searchObservers(query) {
  const tokens = getAoTokens();
  const hasAo2 = Boolean(tokens.loginToken && tokens.authCookie);
  const hasAo3 = Boolean(tokens.ao3Cookies && tokens.ao3UserId);
  if (!hasAo2 && !hasAo3) return [];
  try {
    const resp = await fetch('/api/ao-search-observers', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        search: query,
        ...(tokens.loginToken ? { loginToken: tokens.loginToken } : {}),
        ...(tokens.authCookie ? { authCookie: tokens.authCookie } : {}),
        ...(tokens.ao3Cookies ? { ao3Cookies: tokens.ao3Cookies } : {}),
        ...(tokens.ao3UserId ? { ao3UserId: tokens.ao3UserId } : {}),
      }),
    });
    if (!resp.ok) return [];
    return await resp.json();
  } catch { return []; }
}

/**
 * @param {HTMLInputElement} inp - tekstfeltet søket skal kobles til
 * @param {(name: string) => void} onSelect - kalt med valgt (eller fritt skrevet, ved Enter) navn
 */
export function attachAoObserverAutocomplete(inp, onSelect) {
  const parent = inp.parentElement;
  const wrap = document.createElement('div');
  wrap.className = 'medobs-ac-wrap';
  parent.insertBefore(wrap, inp);
  wrap.appendChild(inp);

  const dropdown = document.createElement('div');
  dropdown.className = 'medobs-ac-list';
  dropdown.setAttribute('role', 'listbox');
  wrap.appendChild(dropdown);

  let acDebounce = null;
  let acActiveIndex = -1;
  let blurTimer = null;
  let pointerInDropdown = false;
  let searchSeq = 0;
  // Søketreffa frå siste søk, til piltast-/Enter-/Legg til-val — haldne utanfor
  // DOM-en slik at alias og AO3-ID alltid følgjer med.
  let lastResults = [];
  let lastQuery = '';

  function hideDropdown() {
    clearTimeout(blurTimer);
    dropdown.classList.remove('show');
    dropdown.innerHTML = '';
    acActiveIndex = -1;
    pointerInDropdown = false;
  }

  function findUniqueMatch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q || !lastResults.length || q.toLowerCase() !== lastQuery.toLowerCase()) return null;
    if (lastResults.length === 1) return lastResults[0];
    const low = q.toLowerCase();
    const exact = lastResults.filter((u) => (
      String(u.name || '').trim().toLowerCase() === low
      || String(u.alias || '').trim().toLowerCase() === low
    ));
    return exact.length === 1 ? exact[0] : null;
  }

  function selectItem(name, alias, id) {
    const ao3Id = Number(id) > 0 ? Number(id) : null;
    lastResults = [];
    lastQuery = '';
    onSelect(name, alias, ao3Id);
    inp.value = '';
    hideDropdown();
  }

  dropdown.addEventListener('pointerdown', () => {
    pointerInDropdown = true;
    clearTimeout(blurTimer);
  });
  dropdown.addEventListener('touchstart', () => {
    pointerInDropdown = true;
    clearTimeout(blurTimer);
  }, { passive: true });
  const releasePointer = () => {
    setTimeout(() => { pointerInDropdown = false; }, 250);
  };
  dropdown.addEventListener('pointerup', releasePointer);
  dropdown.addEventListener('pointercancel', releasePointer);
  dropdown.addEventListener('touchend', releasePointer, { passive: true });

  document.addEventListener('pointerdown', (e) => {
    if (dropdown.classList.contains('show') && !wrap.contains(e.target)) {
      hideDropdown();
    }
  });

  inp.addEventListener('input', () => {
    const query = inp.value.trim();
    searchSeq++;
    lastResults = [];
    lastQuery = '';
    if (query.length < 3) {
      clearTimeout(acDebounce);
      hideDropdown();
      return;
    }

    clearTimeout(acDebounce);
    const seq = searchSeq;
    acDebounce = setTimeout(async () => {
      dropdown.innerHTML = `<div class="medobs-ac-spinner">${escapeHtml(t('medobs.searching'))}</div>`;
      dropdown.classList.add('show');
      acActiveIndex = -1;

      const results = await searchObservers(query);
      if (seq !== searchSeq) return;
      dropdown.innerHTML = '';
      if (results.length === 0) {
        lastResults = [];
        lastQuery = query;
        dropdown.innerHTML = `<div class="medobs-ac-spinner">${escapeHtml(t('medobs.no_hits'))}</div>`;
        return;
      }
      results.sort((a, b) => (b.isCoObserver ? 1 : 0) - (a.isCoObserver ? 1 : 0));
      lastResults = results;
      lastQuery = query;
      results.forEach((user) => {
        const item = document.createElement('div');
        item.className = 'medobs-ac-item';
        item.setAttribute('role', 'option');
        item.tabIndex = -1;
        let html = '';
        if (user.isCoObserver) html += '<span class="ac-fav">★</span> ';
        html += escapeHtml(user.name);
        if (user.city) html += ` <span class="ac-city">${escapeHtml(user.city)}</span>`;
        item.innerHTML = html;
        let picked = false;
        const velg = (e) => {
          e.preventDefault();
          if (picked) return;
          picked = true;
          clearTimeout(blurTimer);
          selectItem(user.name, user.alias, user.id);
        };
        item.addEventListener('mousedown', velg);
        item.addEventListener('click', velg);
        dropdown.appendChild(item);
      });
    }, 400);
  });

  inp.addEventListener('keydown', (e) => {
    const items = dropdown.querySelectorAll('.medobs-ac-item');
    if (e.key === 'Enter' && acActiveIndex < 0) {
      e.preventDefault();
      const treff = findUniqueMatch(inp.value);
      if (treff) {
        selectItem(treff.name, treff.alias, treff.id);
      } else {
        onSelect(inp.value);
        inp.value = '';
        hideDropdown();
      }
      return;
    }
    if (!items.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      acActiveIndex = Math.min(acActiveIndex + 1, items.length - 1);
      items.forEach((it, i) => it.classList.toggle('active', i === acActiveIndex));
      items[acActiveIndex]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      acActiveIndex = Math.max(acActiveIndex - 1, 0);
      items.forEach((it, i) => it.classList.toggle('active', i === acActiveIndex));
      items[acActiveIndex]?.scrollIntoView({ block: 'nearest' });
    } else if (e.key === 'Enter' && acActiveIndex >= 0) {
      e.preventDefault();
      const user = lastResults[acActiveIndex];
      if (user) selectItem(user.name, user.alias, user.id);
    } else if (e.key === 'Escape') {
      hideDropdown();
    }
  });

  inp.addEventListener('blur', () => {
    if (pointerInDropdown) return;
    clearTimeout(blurTimer);
    blurTimer = setTimeout(() => {
      if (!pointerInDropdown) hideDropdown();
    }, 200);
  });

  return {
    resolveUniqueMatch: () => findUniqueMatch(inp.value),
    hide: hideDropdown,
  };
}
