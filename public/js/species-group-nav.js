/**
 * Delt artsgruppe-velger i toppmenyen for både index.html (fugl) og arter.html (andre grupper).
 *
 * - Med 2 aktiverte grupper (fugl + pattedyr): ett trykk bytter direkte mellom / og /arter.html?gruppe=11,
 *   slik at brukeren opplever appen som én sømløs side.
 * - Med 3+ aktiverte grupper i public/data/artsgrupper/index.json: trykk åpner en kompakt meny
 *   med alle aktiverte grupper, helt uten kodeendring i HTML-sidene.
 */

import { loadSpeciesGroupsIndex } from './api.js?v=v1.75.5';
import { artsgruppeVisningsnavn } from './gruppe-skjema.js?v=v1.75.5';
import { isNynorsk } from './storage.js?v=v1.75.5';
import { t } from './i18n.js?v=v1.75.5';

export const ACTIVE_SPECIES_GROUP_KEY = 'activeSpeciesGroup_v1';

/**
 * Lagre aktiv artsgruppe i localStorage slik at navigering til undersider
 * (AO, innstillinger, profil m.m.) og tilbake husker valgt artsgruppe.
 * @param {string|number} groupId
 */
export function saveActiveSpeciesGroup(groupId) {
  const gid = String(groupId || '8').trim();
  if (!/^\d+$/.test(gid)) return;
  try {
    localStorage.setItem(ACTIVE_SPECIES_GROUP_KEY, gid);
  } catch (_) {}
}

/**
 * Returner URL for valgt artsgruppe.
 * @param {string|number} groupId
 * @returns {string}
 */
export function urlForArtsgruppe(groupId) {
  const gid = String(groupId || '8').trim();
  return gid === '8' ? '/' : `/arter.html?gruppe=${encodeURIComponent(gid)}`;
}

/**
 * Sett opp artsgruppe-knappen i toppmenyen.
 * @param {Object} opts
 * @param {string} opts.currentGroupId - Aktiv artsgruppe-ID på denne siden ('8', '11', ...)
 * @param {HTMLElement|null} opts.triggerBtn - Knappen (#species-group-trigger)
 * @param {HTMLElement|null} opts.iconEl - Ikon-elementet inni knappen (#species-group-icon)
 * @returns {Promise<{groups: Array<Object>, currentGroup: Object|null}>}
 */
export async function initArtsgruppeVelger({ currentGroupId = '8', triggerBtn, iconEl }) {
  const index = await loadSpeciesGroupsIndex();
  const enabledGroups = (index.groups || []).filter((g) => g && g.enabled);
  const gid = String(currentGroupId || '8');
  saveActiveSpeciesGroup(gid);
  const currentGroup = enabledGroups.find((g) => String(g.id) === gid) || enabledGroups[0] || null;
  const nn = isNynorsk();

  if (iconEl && currentGroup && currentGroup.icon) {
    iconEl.textContent = currentGroup.icon;
  }

  if (!triggerBtn) {
    return { groups: enabledGroups, currentGroup };
  }

  const isNonBird = gid !== '8';
  triggerBtn.classList.toggle('is-non-bird', isNonBird);
  triggerBtn.setAttribute('aria-pressed', String(isNonBird));

  if (enabledGroups.length <= 1) {
    triggerBtn.style.display = 'none';
    return { groups: enabledGroups, currentGroup };
  }

  const currentName = artsgruppeVisningsnavn(currentGroup, nn);

  // Med nøyaktig 2 grupper (fugl + pattedyr): ett trykk bytter direkte
  if (enabledGroups.length === 2) {
    const nextGroup = enabledGroups.find((g) => String(g.id) !== gid) || enabledGroups[0];
    const nextName = artsgruppeVisningsnavn(nextGroup, nn);
    triggerBtn.title = t('index.species_group.trigger_title', {
      group: currentName,
      next: nextName.toLowerCase(),
    });
    triggerBtn.setAttribute(
      'aria-label',
      t('index.species_group.trigger_aria', {
        group: currentName,
        next: nextName.toLowerCase(),
      })
    );
    triggerBtn.addEventListener('click', () => {
      saveActiveSpeciesGroup(nextGroup.id);
      window.location.href = urlForArtsgruppe(nextGroup.id);
    });
    return { groups: enabledGroups, currentGroup };
  }

  // Med 3+ grupper: åpne en kompakt artsgruppe-meny under knappen
  triggerBtn.setAttribute('aria-haspopup', 'menu');
  triggerBtn.setAttribute('aria-expanded', 'false');
  triggerBtn.title = t('species_group.switch_title', { name: currentName });
  triggerBtn.setAttribute('aria-label', triggerBtn.title);

  let menuEl = null;

  function closeMenu() {
    if (!menuEl) return;
    menuEl.style.display = 'none';
    triggerBtn.setAttribute('aria-expanded', 'false');
  }

  function ensureMenu() {
    if (menuEl) return menuEl;
    menuEl = document.createElement('div');
    menuEl.className = 'species-group-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.style.cssText =
      'display:none;position:fixed;z-index:2000;min-width:190px;max-width:calc(100vw - 16px);' +
      'overflow-y:auto;overscroll-behavior:contain;' +
      '-webkit-overflow-scrolling:touch;padding:6px;border-radius:10px;box-sizing:border-box;' +
      'background:var(--color-card-bg, var(--card-bg, #0f172a));' +
      'border:1px solid var(--border-color-medium, var(--border, rgba(148,163,184,0.28)));' +
      'box-shadow:var(--shadow-md, 0 12px 28px rgba(0,0,0,0.45));';

    const listEl = document.createElement('div');
    listEl.className = 'species-group-menu-list';
    listEl.style.cssText = 'display:grid;grid-template-columns:1fr;gap:2px;';
    menuEl.appendChild(listEl);

    enabledGroups.forEach((g) => {
      const item = document.createElement('a');
      item.href = urlForArtsgruppe(g.id);
      item.className = 'species-group-menu-item';
      item.setAttribute('role', 'menuitem');
      const erAktiv = String(g.id) === gid;
      if (erAktiv) item.classList.add('is-active');
      item.style.cssText =
        'display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 10px;' +
        'box-sizing:border-box;border-radius:7px;text-decoration:none;line-height:1.2;' +
        'color:var(--color-text, var(--text, #e5e7eb));font-size:0.94rem;' +
        (erAktiv ? 'background:var(--color-accent-soft, var(--accent-soft, rgba(59,130,246,0.18)));font-weight:600;' : '');
      item.textContent = `${g.icon || '🌿'} ${artsgruppeVisningsnavn(g, nn)}`;
      if (erAktiv) item.setAttribute('aria-current', 'page');
      item.addEventListener('click', () => saveActiveSpeciesGroup(g.id));
      listEl.appendChild(item);
    });

    document.body.appendChild(menuEl);
    document.addEventListener('click', (e) => {
      if (menuEl && menuEl.style.display !== 'none' && !menuEl.contains(e.target) && !triggerBtn.contains(e.target)) {
        closeMenu();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeMenu();
    });
    return menuEl;
  }

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = ensureMenu();
    if (menu.style.display !== 'none') {
      closeMenu();
      return;
    }
    const rect = triggerBtn.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement?.clientHeight || 667;
    const vw = window.innerWidth || document.documentElement?.clientWidth || 375;
    const spaceBelow = Math.max(0, vh - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);

    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableH = Math.max(140, Math.round(openUp ? spaceAbove : spaceBelow));

    // Bruk all tilgjengeleg høgde i synsfeltet og byt til to kolonnar ved behov
    // slik at brukaren slepp å rulla i artsgruppelista så langt det er mogleg.
    const estimatedSingleColH = enabledGroups.length * 46 + 14;
    const useTwoCols = estimatedSingleColH > availableH && enabledGroups.length >= 6 && vw >= 320;
    const listEl = menu.querySelector('.species-group-menu-list');
    if (listEl) {
      listEl.style.gridTemplateColumns = useTwoCols ? 'repeat(2, minmax(0, 1fr))' : '1fr';
      listEl.style.gap = useTwoCols ? '4px' : '2px';
    }
    menu.dataset.columns = useTwoCols ? '2' : '1';
    menu.style.width = useTwoCols ? `${Math.min(358, vw - 16)}px` : '';

    if (openUp) {
      menu.style.top = 'auto';
      menu.style.bottom = `${Math.max(8, Math.round(vh - rect.top + 6))}px`;
    } else {
      menu.style.bottom = 'auto';
      menu.style.top = `${Math.max(8, Math.round(rect.bottom + 6))}px`;
    }
    menu.style.maxHeight = `${availableH}px`;
    menu.style.right = `${Math.max(8, Math.round(vw - rect.right))}px`;
    menu.style.display = 'block';
    triggerBtn.setAttribute('aria-expanded', 'true');

    const activeItem = menu.querySelector('[aria-current="page"]');
    if (activeItem && typeof activeItem.scrollIntoView === 'function') {
      activeItem.scrollIntoView({ block: 'nearest' });
    }
  });

  return { groups: enabledGroups, currentGroup };
}
