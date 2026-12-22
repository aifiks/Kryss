/**
 * Delt artsgruppe-veljar i toppmenyen for både index.html (fugl) og arter.html (andre grupper).
 *
 * Støttar:
 *  - Einkeltval av éi artsgruppe om gongen (standard når fleirval er AV)
 *  - Fleirval med avkryssingsboksar (haker) i menyen for søk i fleire artsgrupper samtidig
 *  - Valet «Tilpass...» nedst i menyen, som opnar visinga «Tilpass artsgrupper»
 *    der brukaren kan velja synlege artsgrupper og slå av/på fleirval i søk.
 */

import { loadSpeciesGroupsIndex } from './api.js';
import { artsgruppeVisningsnavn } from './gruppe-skjema.js';
import { isNynorsk } from './storage.js';
import { t } from './i18n.js';
import {
  isMultiSelectEnabled,
  getOrderedSpeciesGroups,
  getVisibleSpeciesGroups,
  getVisibleSpeciesGroupIds,
  getCheckedSpeciesGroupIds,
  setSpeciesGroupVisibility,
  setMultiSelectEnabled,
  toggleCheckedSpeciesGroup,
  saveSpeciesGroupOrder,
} from './species-group-prefs.js';
import { utlosFlytteVibrasjon, FLYTT_VIBRASJON_MS } from './haptics.js';

export const ACTIVE_SPECIES_GROUP_KEY = 'activeSpeciesGroup_v1';

/**
 * Lagra aktiv artsgruppe i localStorage slik at navigering til undersider
 * (AO, innstillingar, profil m.m.) og tilbake hugsar vald artsgruppe.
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
 * Returner URL for vald artsgruppe.
 * @param {string|number} groupId
 * @returns {string}
 */
export function urlForArtsgruppe(groupId) {
  const gid = String(groupId || '8').trim();
  return gid === '8' ? '/' : `/arter.html?gruppe=${encodeURIComponent(gid)}`;
}


/**
 * Set opp artsgruppe-knappen i toppmenyen, nedtrekksmenyen og «Tilpass artsgrupper»-visinga.
 * @param {Object} opts
 * @param {string} opts.currentGroupId - Aktiv artsgruppe-ID på denne sida ('8', '11', ...)
 * @param {HTMLElement|null} opts.triggerBtn - Knappen (#species-group-trigger)
 * @param {HTMLElement|null} opts.iconEl - Ikon-elementet inni knappen (#species-group-icon)
 * @param {(url: string) => void} [opts.navigate] - Valfritt navigasjonskall (for testing)
 * @returns {Promise<{groups: Array<Object>, currentGroup: Object|null}>}
 */
export async function initArtsgruppeVelger({ currentGroupId = '8', triggerBtn, iconEl, navigate = null }) {
  const index = await loadSpeciesGroupsIndex();
  const enabledGroups = (index.groups || []).filter((g) => g && g.enabled);
  let gid = String(currentGroupId || '8');
  saveActiveSpeciesGroup(gid);
  let currentGroup = enabledGroups.find((g) => String(g.id) === gid) || enabledGroups[0] || null;
  let hasExplicitActiveGroup = false;

  function syncIconOrientation(targetEl, iconText, groupId) {
    if (!targetEl) return;
    const isBird = String(groupId) === '8' || iconText === '🦉';
    targetEl.classList.toggle('is-flipped', isBird);
  }

  if (iconEl && currentGroup && currentGroup.icon) {
    iconEl.textContent = currentGroup.icon;
    syncIconOrientation(iconEl, currentGroup.icon, gid);
  }
  const isInitialBird = gid === '8';
  triggerBtn?.classList.toggle('is-bird', isInitialBird);
  triggerBtn?.classList.toggle('is-non-bird', !isInitialBird);

  if (!triggerBtn) {
    return { groups: enabledGroups, currentGroup };
  }

  if (enabledGroups.length <= 1) {
    triggerBtn.style.display = 'none';
    return { groups: enabledGroups, currentGroup };
  }

  const doNavigate = (url) => {
    if (typeof navigate === 'function') {
      navigate(url);
    } else {
      window.location.href = url;
    }
  };

  triggerBtn.setAttribute('aria-haspopup', 'menu');
  triggerBtn.setAttribute('aria-expanded', 'false');

  let menuEl = null;
  let customizeEl = null;

  // Dra-og-slepp i iPad-stil på artsgrupper i menyen (tilsvarande aktivitetssnøggknappane)
  const MENU_LONG_PRESS_MS = 450;
  const MENU_MOVE_TOLERANCE_PX = 8;
  const MENU_FLIP_MS = 180;
  const MENU_EDGE_SCROLL_PX = 36;
  const MENU_EDGE_SCROLL_STEP_PX = 6;
  const menuFlipAnims = new WeakMap();
  let isMenuReordering = false;
  let menuDragState = null;
  let suppressNextMenuClick = false;
  let menuAutoScrollRaf = null;
  let lastTouchEndAt = 0;

  function prefersReducedMotion() {
    return (
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches
    );
  }

  function stopMenuAutoScroll() {
    if (menuAutoScrollRaf !== null && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(menuAutoScrollRaf);
      menuAutoScrollRaf = null;
    }
  }

  function enterMenuReorderMode() {
    if (isMenuReordering || !menuEl) return;
    isMenuReordering = true;
    menuEl.classList.add('is-reordering');
    menuEl.dataset.reordering = 'true';
    // Lås vertikal rulling når alle punkta allereie får plass så iPadOS Safari
    // ikkje stel vertikal dra-gest til rulling.
    if (menuEl.dataset.scrollable === 'false') {
      menuEl.style.overflowY = 'hidden';
    }
    utlosFlytteVibrasjon(FLYTT_VIBRASJON_MS);
  }

  function exitMenuReorderMode() {
    if (menuDragState) {
      finishMenuDrag(false);
    }
    if (!isMenuReordering) return;
    isMenuReordering = false;
    if (menuEl) {
      menuEl.classList.remove('is-reordering');
      delete menuEl.dataset.reordering;
      menuEl.style.overflowY = 'auto';
    }
  }

  function createFloatingMenuClone(itemEl) {
    const rect = itemEl.getBoundingClientRect();
    const stil =
      typeof window !== 'undefined' && typeof window.getComputedStyle === 'function'
        ? window.getComputedStyle(itemEl)
        : null;
    const klon = itemEl.cloneNode(true);
    klon.classList.remove('is-reordering-drag');
    klon.classList.add('species-group-item-floating');
    klon.removeAttribute('id');
    klon.removeAttribute('href');
    klon.setAttribute('aria-hidden', 'true');
    klon.tabIndex = -1;
    klon.style.position = 'fixed';
    klon.style.left = `${rect.left}px`;
    klon.style.top = `${rect.top}px`;
    klon.style.width = `${rect.width}px`;
    klon.style.height = `${rect.height}px`;
    klon.style.margin = '0';
    klon.style.zIndex = '20050';
    klon.style.pointerEvents = 'none';
    klon.style.boxSizing = 'border-box';
    if (stil) {
      if (stil.backgroundColor && stil.backgroundColor !== 'rgba(0, 0, 0, 0)') {
        klon.style.backgroundColor = stil.backgroundColor;
      } else {
        klon.style.backgroundColor = 'var(--color-card-bg, var(--card-bg, #0f172a))';
      }
      if (stil.color) klon.style.color = stil.color;
      if (stil.fontSize) klon.style.fontSize = stil.fontSize;
      if (stil.fontWeight) klon.style.fontWeight = stil.fontWeight;
      if (stil.fontFamily) klon.style.fontFamily = stil.fontFamily;
      if (stil.padding) klon.style.padding = stil.padding;
      if (stil.borderRadius) klon.style.borderRadius = stil.borderRadius;
      if (stil.lineHeight) klon.style.lineHeight = stil.lineHeight;
    }
    document.body.appendChild(klon);
    return { klon, startLeft: rect.left, startTop: rect.top };
  }

  function startMenuFloatingDrag(state) {
    if (state.active) return;
    state.active = true;
    const { klon, startLeft, startTop } = createFloatingMenuClone(state.itemEl);
    state.floatingClone = klon;
    state.cloneStartLeft = startLeft;
    state.cloneStartTop = startTop;
    state.itemEl.classList.add('is-reordering-drag');
  }

  function findMenuItemAtPoint(listEl, clientX, clientY, ignoreEl) {
    const items = listEl.querySelectorAll('.species-group-menu-item[data-group-id]');
    for (const item of items) {
      if (item === ignoreEl) continue;
      const r = item.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) continue;
      if (clientX >= r.left && clientX <= r.right && clientY >= r.top && clientY <= r.bottom) {
        return item;
      }
    }
    return null;
  }

  function swapMenuItemsWithFlip(listEl, draggedEl, targetEl) {
    if (!listEl || !draggedEl || !targetEl || draggedEl === targetEl) return false;
    const allItems = Array.from(listEl.querySelectorAll('.species-group-menu-item[data-group-id]'));
    const draggedIdx = allItems.indexOf(draggedEl);
    const targetIdx = allItems.indexOf(targetEl);
    if (draggedIdx === -1 || targetIdx === -1) return false;

    const beforeRects = new Map();
    if (!prefersReducedMotion()) {
      for (const el of allItems) {
        if (el !== draggedEl) beforeRects.set(el, el.getBoundingClientRect());
      }
    }

    if (draggedIdx < targetIdx) {
      listEl.insertBefore(draggedEl, targetEl.nextSibling);
    } else {
      listEl.insertBefore(draggedEl, targetEl);
    }

    for (const [el, prev] of beforeRects.entries()) {
      const running = menuFlipAnims.get(el);
      if (running) {
        running.cancel();
        menuFlipAnims.delete(el);
      }
      const next = el.getBoundingClientRect();
      const dx = prev.left - next.left;
      const dy = prev.top - next.top;
      if ((Math.abs(dx) > 0.5 || Math.abs(dy) > 0.5) && typeof el.animate === 'function') {
        const anim = el.animate(
          [{ translate: `${dx}px ${dy}px` }, { translate: '0px 0px' }],
          { duration: MENU_FLIP_MS, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' }
        );
        menuFlipAnims.set(el, anim);
        anim.onfinish = () => {
          if (menuFlipAnims.get(el) === anim) menuFlipAnims.delete(el);
        };
      }
    }

    return true;
  }

  function saveDomMenuOrder(listEl) {
    if (!listEl) return;
    const domIds = Array.from(listEl.querySelectorAll('.species-group-menu-item[data-group-id]'))
      .map((el) => el.dataset.groupId)
      .filter(Boolean);
    if (!domIds.length) return;
    saveSpeciesGroupOrder(domIds, enabledGroups, gid);
    hasExplicitActiveGroup = false;
    updateTriggerButton();
    try {
      document.dispatchEvent(new CustomEvent('speciesgroup:reordered', { detail: { order: domIds } }));
    } catch (_) {}
  }

  function runMenuAutoScroll() {
    menuAutoScrollRaf = null;
    if (!menuDragState || !menuDragState.active || !menuEl) return;
    if (menuEl.scrollHeight <= menuEl.clientHeight) return;
    const rect = menuEl.getBoundingClientRect();
    let delta = 0;
    if (menuDragState.lastClientY < rect.top + MENU_EDGE_SCROLL_PX && menuEl.scrollTop > 0) {
      delta = -MENU_EDGE_SCROLL_STEP_PX;
    } else if (
      menuDragState.lastClientY > rect.bottom - MENU_EDGE_SCROLL_PX &&
      menuEl.scrollTop + menuEl.clientHeight < menuEl.scrollHeight
    ) {
      delta = MENU_EDGE_SCROLL_STEP_PX;
    }
    if (delta !== 0) {
      menuEl.scrollTop += delta;
      const listEl = menuEl.querySelector('.species-group-menu-list');
      if (listEl) {
        const hitEl = findMenuItemAtPoint(listEl, menuDragState.lastClientX, menuDragState.lastClientY, menuDragState.itemEl);
        if (hitEl && swapMenuItemsWithFlip(listEl, menuDragState.itemEl, hitEl)) {
          menuDragState.changed = true;
        }
      }
      if (typeof requestAnimationFrame === 'function') {
        menuAutoScrollRaf = requestAnimationFrame(runMenuAutoScroll);
      }
    }
  }

  function finishMenuDrag(commitReorder) {
    if (!menuDragState) return;
    stopMenuAutoScroll();
    clearTimeout(menuDragState.holdTimer);
    const { active, changed, itemEl, floatingClone, listEl } = menuDragState;
    if (floatingClone && floatingClone.parentNode) {
      floatingClone.parentNode.removeChild(floatingClone);
    }
    itemEl.classList.remove('is-reordering-drag');
    menuDragState = null;

    if (active) {
      suppressNextMenuClick = true;
      setTimeout(() => {
        suppressNextMenuClick = false;
      }, 350);
      if (commitReorder && changed) {
        saveDomMenuOrder(listEl);
        exitMenuReorderMode();
      }
    }
  }

  function updateTriggerButton() {
    const nn = isNynorsk();
    const multi = isMultiSelectEnabled();
    const existingBadge = triggerBtn.querySelector('.species-group-multi-label');

    if (multi) {
      const checkedIds = getCheckedSpeciesGroupIds(enabledGroups, gid);
      const checkedSet = new Set(checkedIds);
      const orderedGroups = getOrderedSpeciesGroups(enabledGroups);
      const checkedGroups = orderedGroups.filter((g) => checkedSet.has(String(g.id)));
      const activeCheckedGroup = hasExplicitActiveGroup
        ? checkedGroups.find((g) => String(g.id) === gid) || currentGroup
        : null;
      const primaryGroup = activeCheckedGroup || checkedGroups[0] || currentGroup;
      const secondaryGroups = checkedGroups.filter(
        (g) => String(g.id) !== String(primaryGroup?.id || '')
      );

      if (iconEl && primaryGroup && primaryGroup.icon) {
        iconEl.textContent = primaryGroup.icon;
        syncIconOrientation(iconEl, primaryGroup.icon, primaryGroup.id);
      }

      if (checkedGroups.length > 1 && secondaryGroups.length > 0) {
        const names = [primaryGroup, ...secondaryGroups]
          .filter(Boolean)
          .map((g) => artsgruppeVisningsnavn(g, nn))
          .join(', ');
        let badgeEl = existingBadge;
        if (!badgeEl) {
          badgeEl = document.createElement('span');
          badgeEl.className = 'species-group-multi-label';
          triggerBtn.appendChild(badgeEl);
        }

        if (secondaryGroups.length === 1) {
          badgeEl.className = 'species-group-multi-label is-emoji';
          badgeEl.textContent = secondaryGroups[0].icon || '🌿';
          syncIconOrientation(badgeEl, secondaryGroups[0].icon, secondaryGroups[0].id);
          triggerBtn.classList.add('is-multi-active', 'is-multi-pair');
          triggerBtn.classList.remove('is-multi-count', 'is-non-bird');
        } else {
          badgeEl.className = 'species-group-multi-label';
          badgeEl.textContent = `+${secondaryGroups.length}`;
          badgeEl.classList.remove('is-flipped');
          triggerBtn.classList.add('is-multi-active', 'is-multi-count');
          triggerBtn.classList.remove('is-multi-pair', 'is-non-bird');
        }

        const isPrimaryBird = String(primaryGroup?.id || gid) === '8';
        triggerBtn.classList.toggle('is-bird', isPrimaryBird);
        triggerBtn.setAttribute('aria-pressed', 'true');
        const ariaLabel = t('species_group.multi_selected_aria', {
          count: checkedGroups.length,
          names,
        });
        triggerBtn.title = ariaLabel;
        triggerBtn.setAttribute('aria-label', ariaLabel);
        return;
      }

      if (existingBadge) existingBadge.remove();
      triggerBtn.classList.remove('is-multi-active', 'is-multi-pair', 'is-multi-count');
      const isNonBird = String(primaryGroup?.id || gid) !== '8';
      triggerBtn.classList.toggle('is-non-bird', isNonBird);
      triggerBtn.classList.toggle('is-bird', !isNonBird);
      if (iconEl && primaryGroup && primaryGroup.icon) {
        syncIconOrientation(iconEl, primaryGroup.icon, primaryGroup.id);
      }
      triggerBtn.setAttribute('aria-pressed', String(isNonBird));
      const singleName = artsgruppeVisningsnavn(primaryGroup, nn);
      const titleText = t('species_group.switch_title', { name: singleName });
      triggerBtn.title = titleText;
      triggerBtn.setAttribute('aria-label', titleText);
      return;
    }

    // Einkeltval-modus
    if (existingBadge) existingBadge.remove();
    triggerBtn.classList.remove('is-multi-active', 'is-multi-pair', 'is-multi-count');
    if (iconEl && currentGroup && currentGroup.icon) {
      iconEl.textContent = currentGroup.icon;
      syncIconOrientation(iconEl, currentGroup.icon, gid);
    }
    const isBird = gid === '8';
    triggerBtn.classList.toggle('is-non-bird', !isBird);
    triggerBtn.classList.toggle('is-bird', isBird);
    triggerBtn.setAttribute('aria-pressed', String(!isBird));
    const currentName = artsgruppeVisningsnavn(currentGroup, nn);
    const titleText = t('species_group.switch_title', { name: currentName });
    triggerBtn.title = titleText;
    triggerBtn.setAttribute('aria-label', titleText);
  }

  function closeMenu() {
    exitMenuReorderMode();
    if (!menuEl) return;
    menuEl.style.display = 'none';
    triggerBtn.setAttribute('aria-expanded', 'false');
  }

  function syncMultiMenuCheckboxes() {
    if (!menuEl) return;
    const checkedIds = getCheckedSpeciesGroupIds(enabledGroups, gid);
    const checkedSet = new Set(checkedIds);
    const isSingleChecked = checkedIds.length <= 1;

    const rows = menuEl.querySelectorAll('.species-group-menu-item[data-group-id]');
    rows.forEach((row) => {
      const rowGid = row.dataset.groupId;
      const isChecked = checkedSet.has(rowGid);
      const isLastChecked = isChecked && isSingleChecked;
      row.setAttribute('aria-checked', String(isChecked));
      row.classList.toggle('is-active', isChecked);
      row.classList.toggle('is-last-checked', isLastChecked);
      row.setAttribute('aria-disabled', isLastChecked ? 'true' : 'false');
      row.style.background = isChecked
        ? 'var(--color-accent-soft, var(--accent-soft, rgba(59,130,246,0.18)))'
        : '';
      row.style.fontWeight = isChecked ? '600' : '';

      const cb = row.querySelector('input[type="checkbox"]');
      if (cb) {
        cb.checked = isChecked;
        cb.disabled = isLastChecked;
      }
    });
  }

  function renderMenuItems() {
    if (!menuEl) return;
    const nn = isNynorsk();
    const multi = isMultiSelectEnabled();
    const visibleGroups = getVisibleSpeciesGroups(enabledGroups);
    const listEl = menuEl.querySelector('.species-group-menu-list');
    const customizeBtn = menuEl.querySelector('.species-group-menu-customize');

    if (listEl) {
      listEl.innerHTML = '';

      if (multi) {
        const checkedIds = getCheckedSpeciesGroupIds(enabledGroups, gid);
        const checkedSet = new Set(checkedIds);
        const isSingleChecked = checkedIds.length <= 1;

        visibleGroups.forEach((g) => {
          const itemGid = String(g.id);
          const isChecked = checkedSet.has(itemGid);
          const isLastChecked = isChecked && isSingleChecked;

          const row = document.createElement('label');
          row.className = 'species-group-menu-item is-multi-item';
          row.dataset.groupId = itemGid;
          row.draggable = false;
          row.setAttribute('role', 'menuitemcheckbox');
          row.setAttribute('aria-checked', String(isChecked));
          row.setAttribute('aria-disabled', isLastChecked ? 'true' : 'false');
          if (isChecked) row.classList.add('is-active');
          if (isLastChecked) row.classList.add('is-last-checked');
          row.style.cssText =
            'display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 10px;' +
            'box-sizing:border-box;border-radius:7px;line-height:1.2;cursor:pointer;user-select:none;' +
            '-webkit-user-select:none;-webkit-touch-callout:none;-webkit-user-drag:none;user-drag:none;' +
            'color:var(--color-text, var(--text, #e5e7eb));font-size:0.94rem;' +
            (isChecked ? 'background:var(--color-accent-soft, var(--accent-soft, rgba(59,130,246,0.18)));font-weight:600;' : '');

          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'species-group-menu-checkbox';
          cb.checked = isChecked;
          cb.disabled = isLastChecked;
          cb.dataset.groupId = itemGid;

          cb.addEventListener('change', (e) => {
            e.stopPropagation();
            if (isMenuReordering || suppressNextMenuClick) {
              cb.checked = !cb.checked;
              return;
            }
            const res = toggleCheckedSpeciesGroup(itemGid, enabledGroups, gid);
            if (!res.changed) {
              // Siste hake kan ikkje fjernast
              cb.checked = true;
            }
            if (Array.isArray(res.checkedIds) && !res.checkedIds.includes(gid)) {
              hasExplicitActiveGroup = false;
            }
            syncMultiMenuCheckboxes();
            updateTriggerButton();
          });

          const textSpan = document.createElement('span');
          textSpan.className = 'species-group-menu-label';
          textSpan.textContent = `${g.icon || '🌿'} ${artsgruppeVisningsnavn(g, nn)}`;

          row.appendChild(cb);
          row.appendChild(textSpan);
          listEl.appendChild(row);
        });
      } else {
        visibleGroups.forEach((g) => {
          const itemGid = String(g.id);
          const item = document.createElement('a');
          item.href = urlForArtsgruppe(itemGid);
          item.className = 'species-group-menu-item';
          item.dataset.groupId = itemGid;
          item.draggable = false;
          item.setAttribute('role', 'menuitem');
          const erAktiv = itemGid === gid;
          if (erAktiv) item.classList.add('is-active');
          item.style.cssText =
            'display:flex;align-items:center;gap:8px;min-height:44px;padding:8px 10px;' +
            'box-sizing:border-box;border-radius:7px;text-decoration:none;line-height:1.2;' +
            'user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;-webkit-user-drag:none;user-drag:none;' +
            'color:var(--color-text, var(--text, #e5e7eb));font-size:0.94rem;' +
            (erAktiv ? 'background:var(--color-accent-soft, var(--accent-soft, rgba(59,130,246,0.18)));font-weight:600;' : '');
          item.textContent = `${g.icon || '🌿'} ${artsgruppeVisningsnavn(g, nn)}`;
          if (erAktiv) item.setAttribute('aria-current', 'page');
          item.addEventListener('click', (e) => {
            if (isMenuReordering || suppressNextMenuClick) {
              e.preventDefault();
              return;
            }
            saveActiveSpeciesGroup(itemGid);
            if (document.body?.dataset?.kryssTour === '1' && itemGid === gid) {
              e.preventDefault();
              closeMenu();
              try {
                document.dispatchEvent(new CustomEvent('speciesgroup:tour-selected', { detail: { groupId: itemGid } }));
              } catch (_) {}
            }
          });
          listEl.appendChild(item);
        });
      }
    }

    if (customizeBtn) {
      customizeBtn.innerHTML = `<svg class="ui-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" style="margin-right:6px;"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg><span></span>`;
      customizeBtn.querySelector('span').textContent = t('species_group.customize_menu_item');
    }
  }

  function closeCustomizeView() {
    if (!customizeEl) return;
    customizeEl.remove();
    customizeEl = null;
    updateTriggerButton();

    // Dersom me er i einkeltval-modus og gjeldande artsgruppe nettopp vart skjult,
    // send brukaren vidare til første synlege artsgruppe.
    if (!isMultiSelectEnabled()) {
      const visibleIds = getVisibleSpeciesGroupIds(enabledGroups);
      if (visibleIds.length > 0 && !visibleIds.includes(gid)) {
        const nextId = visibleIds[0];
        saveActiveSpeciesGroup(nextId);
        doNavigate(urlForArtsgruppe(nextId));
        return;
      }
    }

    if (typeof triggerBtn.focus === 'function') {
      triggerBtn.focus();
    }
  }

  function syncCustomizeSwitches() {
    if (!customizeEl) return;
    const visibleIds = getVisibleSpeciesGroupIds(enabledGroups);
    const visibleSet = new Set(visibleIds);
    const isSingleVisible = visibleIds.length <= 1;

    const multiInput = customizeEl.querySelector('#sg-multi-select-toggle');
    if (multiInput) {
      multiInput.checked = isMultiSelectEnabled();
    }

    const groupInputs = customizeEl.querySelectorAll('input[data-visible-group-id]');
    groupInputs.forEach((input) => {
      const itemGid = input.dataset.visibleGroupId;
      const isVisible = visibleSet.has(itemGid);
      const isLastVisible = isVisible && isSingleVisible;
      input.checked = isVisible;
      input.disabled = isLastVisible;
      const row = input.closest('.sg-customize-row');
      if (row) {
        row.classList.toggle('is-locked', isLastVisible);
      }
    });
  }

  function openCustomizeView() {
    closeMenu();
    if (customizeEl) {
      syncCustomizeSwitches();
      return;
    }

    const nn = isNynorsk();
    const visibleSet = new Set(getVisibleSpeciesGroupIds(enabledGroups));
    const isSingleVisible = visibleSet.size <= 1;

    customizeEl = document.createElement('div');
    customizeEl.className = 'sg-customize-view';
    customizeEl.setAttribute('role', 'dialog');
    customizeEl.setAttribute('aria-modal', 'true');
    customizeEl.setAttribute('aria-labelledby', 'sg-customize-title');

    const inner = document.createElement('div');
    inner.className = 'sg-customize-shell';

    // Topplinje med tilbake-knapp og tittel
    const header = document.createElement('header');
    header.className = 'sg-customize-header';

    const topBackBtn = document.createElement('button');
    topBackBtn.type = 'button';
    topBackBtn.className = 'sg-customize-back-btn';
    topBackBtn.dataset.action = 'back';
    topBackBtn.textContent = t('species_group.customize.back');
    topBackBtn.addEventListener('click', closeCustomizeView);

    const title = document.createElement('h1');
    title.id = 'sg-customize-title';
    title.className = 'sg-customize-title';
    title.textContent = t('species_group.customize.title');

    header.appendChild(topBackBtn);
    header.appendChild(title);
    inner.appendChild(header);

    // Kort 1: Fleirval i søk (brytar)
    const multiCard = document.createElement('section');
    multiCard.className = 'sg-customize-card';

    const multiLabel = document.createElement('label');
    multiLabel.className = 'sg-customize-row sg-customize-multi-row';
    multiLabel.setAttribute('for', 'sg-multi-select-toggle');

    const multiTextWrap = document.createElement('span');
    multiTextWrap.className = 'sg-customize-text';

    const multiTitle = document.createElement('span');
    multiTitle.className = 'sg-customize-row-title';
    multiTitle.textContent = t('species_group.customize.multi_title');

    const multiDesc = document.createElement('span');
    multiDesc.className = 'sg-customize-row-desc';
    multiDesc.textContent = t('species_group.customize.multi_desc');

    multiTextWrap.appendChild(multiTitle);
    multiTextWrap.appendChild(multiDesc);

    const multiSwitchWrap = document.createElement('span');
    multiSwitchWrap.className = 'sg-switch';

    const multiInput = document.createElement('input');
    multiInput.type = 'checkbox';
    multiInput.id = 'sg-multi-select-toggle';
    multiInput.setAttribute('role', 'switch');
    multiInput.checked = isMultiSelectEnabled();
    multiInput.addEventListener('change', () => {
      const res = setMultiSelectEnabled(multiInput.checked, enabledGroups, gid);
      if (res.multiSelect && Array.isArray(res.checkedIds) && !res.checkedIds.includes(gid)) {
        hasExplicitActiveGroup = false;
      }
      updateTriggerButton();
    });

    const multiSlider = document.createElement('span');
    multiSlider.className = 'sg-switch-slider';
    multiSlider.setAttribute('aria-hidden', 'true');

    multiSwitchWrap.appendChild(multiInput);
    multiSwitchWrap.appendChild(multiSlider);

    multiLabel.appendChild(multiTextWrap);
    multiLabel.appendChild(multiSwitchWrap);
    multiCard.appendChild(multiLabel);
    inner.appendChild(multiCard);

    // Kort 2: Velja synlege artsgrupper
    const visibleCard = document.createElement('section');
    visibleCard.className = 'sg-customize-card';

    const visibleHeading = document.createElement('h2');
    visibleHeading.className = 'sg-customize-section-title';
    visibleHeading.textContent = t('species_group.customize.visible_title');

    const visibleDesc = document.createElement('p');
    visibleDesc.className = 'sg-customize-section-desc';
    visibleDesc.textContent = t('species_group.customize.visible_desc');

    const groupsList = document.createElement('div');
    groupsList.className = 'sg-customize-list';

    getOrderedSpeciesGroups(enabledGroups).forEach((g) => {
      const itemGid = String(g.id);
      const isVisible = visibleSet.has(itemGid);
      const isLastVisible = isVisible && isSingleVisible;
      const inputId = `sg-visible-${itemGid}`;

      const row = document.createElement('label');
      row.className = 'sg-customize-row';
      row.setAttribute('for', inputId);
      if (isLastVisible) row.classList.add('is-locked');

      const nameWrap = document.createElement('span');
      nameWrap.className = 'sg-customize-group-name';

      const iconSpan = document.createElement('span');
      iconSpan.className = 'sg-customize-group-icon';
      iconSpan.setAttribute('aria-hidden', 'true');
      iconSpan.textContent = g.icon || '🌿';

      const textSpan = document.createElement('span');
      textSpan.textContent = artsgruppeVisningsnavn(g, nn);

      nameWrap.appendChild(iconSpan);
      nameWrap.appendChild(textSpan);

      const switchWrap = document.createElement('span');
      switchWrap.className = 'sg-switch';

      const input = document.createElement('input');
      input.type = 'checkbox';
      input.id = inputId;
      input.setAttribute('role', 'switch');
      input.dataset.visibleGroupId = itemGid;
      input.checked = isVisible;
      input.disabled = isLastVisible;

      input.addEventListener('change', () => {
        const res = setSpeciesGroupVisibility(itemGid, input.checked, enabledGroups, gid);
        if (!res.changed) {
          input.checked = true;
        }
        if (res.changed && Array.isArray(res.checkedIds) && !res.checkedIds.includes(gid)) {
          hasExplicitActiveGroup = false;
        }
        syncCustomizeSwitches();
        updateTriggerButton();
      });

      const slider = document.createElement('span');
      slider.className = 'sg-switch-slider';
      slider.setAttribute('aria-hidden', 'true');

      switchWrap.appendChild(input);
      switchWrap.appendChild(slider);

      row.appendChild(nameWrap);
      row.appendChild(switchWrap);
      groupsList.appendChild(row);
    });

    visibleCard.appendChild(visibleHeading);
    visibleCard.appendChild(visibleDesc);
    visibleCard.appendChild(groupsList);
    inner.appendChild(visibleCard);

    // Tommelvenleg botnlinje med Attende-knapp (same ergonomi som resten av Kryss)
    const bottomNav = document.createElement('div');
    bottomNav.className = 'sg-customize-bottom-nav';

    const bottomBackBtn = document.createElement('button');
    bottomBackBtn.type = 'button';
    bottomBackBtn.className = 'sg-customize-bottom-back';
    bottomBackBtn.dataset.action = 'back';
    bottomBackBtn.textContent = t('species_group.customize.back');
    bottomBackBtn.addEventListener('click', closeCustomizeView);

    bottomNav.appendChild(bottomBackBtn);
    customizeEl.appendChild(inner);
    customizeEl.appendChild(bottomNav);

    document.body.appendChild(customizeEl);
    if (typeof topBackBtn.focus === 'function') {
      topBackBtn.focus();
    }
  }

  function ensureMenu() {
    if (menuEl) return menuEl;
    menuEl = document.createElement('div');
    menuEl.className = 'species-group-menu';
    menuEl.setAttribute('role', 'menu');
    menuEl.style.cssText =
      'display:none;position:fixed;z-index:2000;min-width:210px;max-width:calc(100vw - 16px);' +
      'overflow-y:auto;overscroll-behavior:contain;' +
      '-webkit-overflow-scrolling:touch;padding:6px;border-radius:10px;box-sizing:border-box;' +
      'user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;' +
      'background:var(--color-card-bg, var(--card-bg, #0f172a));' +
      'border:1px solid var(--border-color-medium, var(--border, rgba(148,163,184,0.28)));' +
      'box-shadow:var(--shadow-md, 0 12px 28px rgba(0,0,0,0.45));';

    menuEl.addEventListener('click', (e) => {
      e.stopPropagation();
    });

    const listEl = document.createElement('div');
    listEl.className = 'species-group-menu-list';
    listEl.style.cssText = 'display:grid;grid-template-columns:1fr;gap:2px;';
    menuEl.appendChild(listEl);

    // Hindre lenkenavigering og avkryssing under/rett etter dra-og-slepp
    listEl.addEventListener('click', (e) => {
      if (isMenuReordering || suppressNextMenuClick) {
        e.preventDefault();
        e.stopPropagation();
      }
    }, true);

    listEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.species-group-menu-item') || menuEl.contains(e.target)) {
        e.preventDefault();
      }
    });

    listEl.addEventListener('dragstart', (e) => {
      if (e.target.closest('.species-group-menu-item')) {
        e.preventDefault();
      }
    });

    function beginMenuPress(source, clientX, clientY, itemEl, idOpts = {}) {
      if (menuDragState) {
        clearTimeout(menuDragState.holdTimer);
      }
      menuDragState = {
        source,
        touchId: idOpts.touchId ?? null,
        pointerId: idOpts.pointerId ?? null,
        pointerType: idOpts.pointerType || (source === 'touch' ? 'touch' : 'mouse'),
        itemEl,
        listEl,
        startX: clientX,
        startY: clientY,
        lastClientX: clientX,
        lastClientY: clientY,
        active: false,
        changed: false,
        floatingClone: null,
        cloneStartLeft: 0,
        cloneStartTop: 0,
        holdTimer: null,
      };
    }

    function moveMenuDrag(clientX, clientY, e) {
      if (!menuDragState) return;
      menuDragState.lastClientX = clientX;
      menuDragState.lastClientY = clientY;
      const dx = clientX - menuDragState.startX;
      const dy = clientY - menuDragState.startY;
      if (!menuDragState.active) {
        const tol = menuDragState.source === 'touch' || menuDragState.pointerType === 'touch'
          ? 10
          : MENU_MOVE_TOLERANCE_PX;
        if (Math.hypot(dx, dy) > tol) {
          clearTimeout(menuDragState.holdTimer);
          menuDragState.holdTimer = null;
          menuDragState = null;
        }
        return;
      }

      if (e && e.cancelable !== false) {
        e.preventDefault();
      }
      if (menuDragState.floatingClone) {
        menuDragState.floatingClone.style.left = `${menuDragState.cloneStartLeft + dx}px`;
        menuDragState.floatingClone.style.top = `${menuDragState.cloneStartTop + dy}px`;
      }

      const hitEl = findMenuItemAtPoint(menuDragState.listEl, clientX, clientY, menuDragState.itemEl);
      if (hitEl && swapMenuItemsWithFlip(menuDragState.listEl, menuDragState.itemEl, hitEl)) {
        menuDragState.changed = true;
      }

      if (menuAutoScrollRaf === null && typeof requestAnimationFrame === 'function' && menuEl) {
        const rect = menuEl.getBoundingClientRect();
        if (
          menuEl.scrollHeight > menuEl.clientHeight &&
          (clientY < rect.top + MENU_EDGE_SCROLL_PX || clientY > rect.bottom - MENU_EDGE_SCROLL_PX)
        ) {
          menuAutoScrollRaf = requestAnimationFrame(runMenuAutoScroll);
        }
      }
    }

    // --- Touch-handtering (iPadOS Safari / mobil) ---
    // Me brukar touchstart/touchmove/touchend direkte for touch i staden for
    // pointer-hendingar, fordi iPadOS Safari sender pointercancel når ein dreg
    // loddrett på ei lenkje (<a href>) inni ein scrollbar behaldar.
    listEl.addEventListener('touchstart', (e) => {
      if (!e.touches || e.touches.length !== 1) {
        if (menuDragState && !menuDragState.active) {
          clearTimeout(menuDragState.holdTimer);
          menuDragState = null;
        }
        return;
      }
      const touch = e.touches[0];
      const itemEl =
        (e.target && typeof e.target.closest === 'function'
          ? e.target.closest('.species-group-menu-item[data-group-id]')
          : null) ||
        findMenuItemAtPoint(listEl, touch.clientX, touch.clientY, null);
      if (!itemEl || !listEl.contains(itemEl)) return;
      if (listEl.querySelectorAll('.species-group-menu-item[data-group-id]').length < 2) return;

      beginMenuPress('touch', touch.clientX, touch.clientY, itemEl, {
        touchId: touch.identifier,
        pointerType: 'touch',
      });

      if (isMenuReordering) {
        if (e.cancelable) e.preventDefault();
        startMenuFloatingDrag(menuDragState);
      } else {
        menuDragState.holdTimer = setTimeout(() => {
          if (!menuDragState) return;
          enterMenuReorderMode();
          startMenuFloatingDrag(menuDragState);
        }, MENU_LONG_PRESS_MS);
      }
    }, { passive: false });

    const findMatchingTouch = (touchList, touchId) => {
      if (!touchList || touchList.length === 0) return null;
      if (touchId == null) return touchList[0];
      for (let i = 0; i < touchList.length; i += 1) {
        if (touchList[i].identifier === touchId) return touchList[i];
      }
      return null;
    };

    window.addEventListener('touchmove', (e) => {
      if (!menuDragState || menuDragState.source !== 'touch') return;
      const touch = findMatchingTouch(e.touches, menuDragState.touchId) ||
        findMatchingTouch(e.changedTouches, menuDragState.touchId);
      if (!touch) return;
      moveMenuDrag(touch.clientX, touch.clientY, e);
    }, { passive: false });

    const handleTouchEnd = (e, commitReorder) => {
      lastTouchEndAt = Date.now();
      if (!menuDragState || menuDragState.source !== 'touch') return;
      if (menuDragState.touchId != null && e.changedTouches && e.changedTouches.length > 0) {
        const matched = findMatchingTouch(e.changedTouches, menuDragState.touchId);
        if (!matched) return;
      }
      if (menuDragState.active && e.cancelable) {
        e.preventDefault();
      }
      finishMenuDrag(commitReorder);
    };
    window.addEventListener('touchend', (e) => handleTouchEnd(e, true), { passive: false });
    window.addEventListener('touchcancel', (e) => handleTouchEnd(e, false));

    // --- Mus / penn (desktop og testar) ---
    listEl.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'touch') return;
      if (e.pointerType === 'mouse' && Date.now() - lastTouchEndAt < 500) return;
      if (e.button !== undefined && e.button !== 0 && e.pointerType === 'mouse') return;
      const itemEl = e.target.closest('.species-group-menu-item[data-group-id]');
      if (!itemEl || !listEl.contains(itemEl)) return;
      // Må ha minst to synlege grupper for å kunna endra rekkjefølgje
      if (listEl.querySelectorAll('.species-group-menu-item[data-group-id]').length < 2) return;

      beginMenuPress('pointer', e.clientX, e.clientY, itemEl, {
        pointerId: e.pointerId,
        pointerType: e.pointerType || 'mouse',
      });

      if (isMenuReordering) {
        e.preventDefault();
        startMenuFloatingDrag(menuDragState);
        try { listEl.setPointerCapture?.(e.pointerId); } catch { /* ignorer */ }
      } else {
        menuDragState.holdTimer = setTimeout(() => {
          if (!menuDragState) return;
          enterMenuReorderMode();
          startMenuFloatingDrag(menuDragState);
          try { listEl.setPointerCapture?.(menuDragState.pointerId); } catch { /* ignorer */ }
        }, MENU_LONG_PRESS_MS);
      }
    });

    // Tastaturstøtte (Pil opp/ned) i omsorteringsmodus
    listEl.addEventListener('keydown', (e) => {
      if (!isMenuReordering) return;
      const itemEl = e.target && typeof e.target.closest === 'function'
        ? e.target.closest('.species-group-menu-item[data-group-id]')
        : null;
      if (!itemEl || !listEl.contains(itemEl)) return;
      if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') {
        const prev = itemEl.previousElementSibling;
        if (prev && prev.classList.contains('species-group-menu-item')) {
          e.preventDefault();
          listEl.insertBefore(itemEl, prev);
          saveDomMenuOrder(listEl);
          itemEl.focus();
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') {
        const next = itemEl.nextElementSibling;
        if (next && next.classList.contains('species-group-menu-item')) {
          e.preventDefault();
          listEl.insertBefore(itemEl, next.nextSibling);
          saveDomMenuOrder(listEl);
          itemEl.focus();
        }
      }
    });

    window.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      if (!menuDragState || menuDragState.source !== 'pointer' || e.pointerId !== menuDragState.pointerId) return;
      moveMenuDrag(e.clientX, e.clientY, e);
    });

    window.addEventListener('pointerup', (e) => {
      if (e.pointerType === 'touch') return;
      if (!menuDragState || menuDragState.source !== 'pointer') return;
      if (menuDragState.pointerId != null && e.pointerId != null && e.pointerId !== menuDragState.pointerId) return;
      finishMenuDrag(true);
    });
    window.addEventListener('pointercancel', (e) => {
      if (e.pointerType === 'touch') return;
      if (!menuDragState || menuDragState.source !== 'pointer') return;
      if (menuDragState.pointerId != null && e.pointerId != null && e.pointerId !== menuDragState.pointerId) return;
      finishMenuDrag(false);
    });

    const footerEl = document.createElement('div');
    footerEl.className = 'species-group-menu-footer';
    footerEl.style.cssText =
      'margin-top:6px;padding-top:6px;' +
      'border-top:1px solid var(--border-color-medium, var(--border, rgba(148,163,184,0.24)));';

    const customizeBtn = document.createElement('button');
    customizeBtn.type = 'button';
    customizeBtn.className = 'species-group-menu-customize';
    customizeBtn.style.cssText =
      'display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:8px 10px;' +
      'box-sizing:border-box;border:0;border-radius:7px;background:transparent;cursor:pointer;' +
      'user-select:none;-webkit-user-select:none;-webkit-touch-callout:none;' +
      'text-align:left;font:inherit;font-size:0.92rem;font-weight:500;' +
      'color:var(--color-muted, var(--muted, #94a3b8));';
    customizeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openCustomizeView();
    });

    footerEl.appendChild(customizeBtn);
    menuEl.appendChild(footerEl);

    document.body.appendChild(menuEl);
    // Fang trykk utanfor menyen i capture-fase slik at òg kart (Leaflet) og
    // element som stoppar bobling eller manglar click-bobling på mobil lukkar menyen.
    const handleOutsidePress = (e) => {
      if (!menuEl || menuEl.style.display === 'none') return;
      if (menuDragState || suppressNextMenuClick) return;
      if (e.type === 'pointerdown' && e.pointerType === 'mouse' && Date.now() - lastTouchEndAt < 500) return;
      const rawTarget = e.target;
      const node = rawTarget && rawTarget.nodeType === 3 ? rawTarget.parentNode : rawTarget;
      if (document.body?.dataset?.kryssTour === '1' && node?.closest?.('#kryss-tour')) return;
      if (node && (menuEl.contains(node) || triggerBtn.contains(node))) return;
      closeMenu();
    };
    document.addEventListener('pointerdown', handleOutsidePress, true);
    document.addEventListener('touchstart', handleOutsidePress, { capture: true, passive: true });
    document.addEventListener('click', handleOutsidePress, true);
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (customizeEl) {
          closeCustomizeView();
        } else if (isMenuReordering) {
          exitMenuReorderMode();
        } else {
          closeMenu();
        }
      }
    });
    return menuEl;
  }

  updateTriggerButton();

  if (typeof triggerBtn._activeGroupChangedCleanup === 'function') {
    triggerBtn._activeGroupChangedCleanup();
  }
  const handleActiveGroupChanged = (e) => {
    if (triggerBtn && triggerBtn.isConnected === false) {
      triggerBtn._activeGroupChangedCleanup?.();
      return;
    }
    const nextGid = e?.detail?.groupId != null ? String(e.detail.groupId).trim() : '';
    if (!/^\d+$/.test(nextGid)) return;
    gid = nextGid;
    hasExplicitActiveGroup = true;
    currentGroup =
      enabledGroups.find((g) => String(g.id) === gid) ||
      e?.detail?.groupMeta ||
      currentGroup;
    saveActiveSpeciesGroup(gid);
    updateTriggerButton();
    if (menuEl && menuEl.style.display !== 'none') {
      renderMenuItems();
    }
  };
  document.addEventListener('speciesgroup:active-changed', handleActiveGroupChanged);
  triggerBtn._activeGroupChangedCleanup = () => {
    document.removeEventListener('speciesgroup:active-changed', handleActiveGroupChanged);
  };

  document.addEventListener('i18n:language-changed', () => {
    updateTriggerButton();
    if (menuEl && menuEl.style.display !== 'none') {
      renderMenuItems();
    }
    if (customizeEl) {
      closeCustomizeView();
      openCustomizeView();
    }
  });

  triggerBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    const menu = ensureMenu();
    if (menu.style.display !== 'none') {
      closeMenu();
      return;
    }
    renderMenuItems();

    const visibleCount = getVisibleSpeciesGroups(enabledGroups).length;
    const rect = triggerBtn.getBoundingClientRect();
    const vh = window.innerHeight || document.documentElement?.clientHeight || 667;
    const vw = window.innerWidth || document.documentElement?.clientWidth || 375;
    const spaceBelow = Math.max(0, vh - rect.bottom - 12);
    const spaceAbove = Math.max(0, rect.top - 12);

    const openUp = spaceBelow < 180 && spaceAbove > spaceBelow;
    const availableH = Math.max(140, Math.round(openUp ? spaceAbove : spaceBelow));

    // Bruk all tilgjengeleg høgde i synsfeltet og byt til to kolonnar ved behov
    // slik at brukaren slepp å rulla i artsgruppelista så langt det er mogleg.
    const footerReserveH = 58;
    const estimatedSingleColH = visibleCount * 46 + 14 + footerReserveH;
    const useTwoCols = estimatedSingleColH > availableH && visibleCount >= 6 && vw >= 320;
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
    const isTour = document.body?.dataset?.kryssTour === '1';
    const maxH = isTour ? Math.min(availableH, Math.max(150, Math.round(vh * 0.44))) : availableH;
    menu.style.maxHeight = `${maxH}px`;
    menu.style.right = `${Math.max(8, Math.round(vw - rect.right))}px`;
    menu.style.overflowY = 'auto';
    menu.style.display = 'block';
    const needsScroll = (menu.scrollHeight || 0) > (menu.clientHeight || 0) + 2;
    menu.dataset.scrollable = needsScroll ? 'true' : 'false';
    triggerBtn.setAttribute('aria-expanded', 'true');

    const activeItem = menu.querySelector('[aria-current="page"], .is-active');
    if (activeItem && typeof activeItem.scrollIntoView === 'function') {
      activeItem.scrollIntoView({ block: 'nearest' });
    }
  });

  return { groups: enabledGroups, currentGroup };
}
