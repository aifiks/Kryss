/**
 * Lagring og konsistensreglar for tilpassing av artsgrupper og fleirval i søk.
 *
 * Alle innstillingar blir lagra i localStorage slik at dei blir hugsa mellom økter:
 *  - Synlege artsgrupper i artsgruppemenyen (minst éi må alltid vera synleg)
 *  - Fleirval i søk (av/på)
 *  - Avhuka artsgrupper for fleirval (minst éi synleg gruppe må alltid vera avhuka)
 */

export const VISIBLE_SPECIES_GROUPS_KEY = 'speciesGroupsVisible_v1';
export const MULTI_SELECT_SPECIES_GROUPS_KEY = 'speciesGroupsMultiSelect_v1';
export const CHECKED_SPECIES_GROUPS_KEY = 'speciesGroupsChecked_v1';
export const ORDER_SPECIES_GROUPS_KEY = 'speciesGroupsOrder_v1';

/**
 * Hent gyldige artsgruppe-ID-ar i kanonisk rekkjefølgje.
 * @param {Array<Object>} allGroups
 * @returns {string[]}
 */
function canonicalGroupIds(allGroups) {
  if (!Array.isArray(allGroups)) return [];
  const seen = new Set();
  const ids = [];
  for (const g of allGroups) {
    if (!g || g.id == null) continue;
    const gid = String(g.id).trim();
    if (!gid || seen.has(gid)) continue;
    seen.add(gid);
    ids.push(gid);
  }
  return ids;
}

/**
 * Returner artsgrupper i brukaren si lagra rekkjefølgje (fallback til kanonisk rekkjefølgje).
 * Nye artsgrupper som ikkje finst i lagra liste blir lagde til nedst.
 * @param {Array<Object>} allGroups
 * @returns {Array<Object>}
 */
export function getOrderedSpeciesGroups(allGroups) {
  if (!Array.isArray(allGroups) || !allGroups.length) return [];
  const storedOrder = readIdArray(ORDER_SPECIES_GROUPS_KEY);
  if (!storedOrder || !storedOrder.length) {
    return allGroups.slice();
  }

  const byId = new Map();
  for (const g of allGroups) {
    if (!g || g.id == null) continue;
    const gid = String(g.id).trim();
    if (gid && !byId.has(gid)) byId.set(gid, g);
  }

  const ordered = [];
  const placed = new Set();
  for (const id of storedOrder) {
    if (byId.has(id) && !placed.has(id)) {
      ordered.push(byId.get(id));
      placed.add(id);
    }
  }
  for (const g of allGroups) {
    if (!g || g.id == null) continue;
    const gid = String(g.id).trim();
    if (gid && !placed.has(gid)) {
      ordered.push(g);
      placed.add(gid);
    }
  }
  return ordered;
}

/**
 * Lagra ny rekkjefølgje på synlege (eller alle) artsgrupper i localStorage.
 * Skjulte artsgrupper beheld plassen sin relativt til resten av lista.
 *
 * @param {Array<string|number>} orderedSubsetIds - Ny rekkjefølgje frå menyen
 * @param {Array<Object>} allGroups
 * @param {string|number} [currentGroupId='8']
 * @returns {{ changed: boolean, orderIds: string[], visibleIds: string[], checkedIds: string[], multiSelect: boolean }}
 */
export function saveSpeciesGroupOrder(orderedSubsetIds, allGroups, currentGroupId = '8') {
  const orderedGroups = getOrderedSpeciesGroups(allGroups);
  const fullIds = canonicalGroupIds(orderedGroups);
  const subsetClean = Array.isArray(orderedSubsetIds)
    ? [...new Set(orderedSubsetIds.map((x) => String(x ?? '').trim()).filter((id) => fullIds.includes(id)))]
    : [];

  if (!fullIds.length || !subsetClean.length) {
    return {
      changed: false,
      orderIds: fullIds,
      visibleIds: getVisibleSpeciesGroupIds(allGroups),
      checkedIds: getCheckedSpeciesGroupIds(allGroups, currentGroupId),
      multiSelect: isMultiSelectEnabled(),
    };
  }

  // Flett ny rekkjefølgje på delmengda (t.d. synlege grupper) inn i eksisterande plassar
  const subsetSet = new Set(subsetClean);
  let cursor = 0;
  const nextFullOrder = fullIds.map((id) => (subsetSet.has(id) ? subsetClean[cursor++] : id));

  const changed = nextFullOrder.some((id, idx) => id !== fullIds[idx]);
  writeIdArray(ORDER_SPECIES_GROUPS_KEY, nextFullOrder);

  // Hald lagra synlege og avhuka lister i same rekkjefølgje
  const visibleStored = readIdArray(VISIBLE_SPECIES_GROUPS_KEY);
  if (visibleStored !== null) {
    const visSet = new Set(visibleStored);
    writeIdArray(VISIBLE_SPECIES_GROUPS_KEY, nextFullOrder.filter((id) => visSet.has(id)));
  }
  const checkedStored = readIdArray(CHECKED_SPECIES_GROUPS_KEY);
  if (checkedStored !== null) {
    const chkSet = new Set(checkedStored);
    const nextCheckedStored = nextFullOrder.filter((id) => chkSet.has(id));
    if (nextCheckedStored.length > 0) {
      writeIdArray(CHECKED_SPECIES_GROUPS_KEY, nextCheckedStored);
    }
  }

  const result = {
    changed,
    orderIds: nextFullOrder,
    visibleIds: getVisibleSpeciesGroupIds(allGroups),
    checkedIds: getCheckedSpeciesGroupIds(allGroups, currentGroupId),
    multiSelect: isMultiSelectEnabled(),
  };
  if (changed) {
    notifySpeciesGroupsChanged(result);
  }
  return result;
}

/**
 * Les ei strengeliste frå localStorage på ein trygg måte.
 * Returnerer null dersom nøkkelen manglar eller inneheld ugyldig JSON.
 * @param {string} key
 * @returns {string[]|null}
 */
function readIdArray(key) {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null || raw === '') return null;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return null;
    return parsed
      .map((x) => String(x ?? '').trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

/**
 * Skriv ei strengeliste til localStorage utan å kasta feil.
 * @param {string} key
 * @param {string[]} ids
 */
function writeIdArray(key, ids) {
  try {
    localStorage.setItem(key, JSON.stringify(ids));
  } catch {
    // Ignorer ved full lagring eller privat nettlesing
  }
}

/**
 * Les om fleirval i søk er slått på.
 * @returns {boolean}
 */
export function isMultiSelectEnabled() {
  try {
    return localStorage.getItem(MULTI_SELECT_SPECIES_GROUPS_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Returner ordna liste over ID-ar til synlege artsgrupper.
 * Dersom ingen preferanse er lagra, er alle tilgjengelege artsgrupper synlege.
 * Minst éi artsgruppe blir alltid returnert så lenge allGroups ikkje er tom.
 *
 * @param {Array<Object>} allGroups
 * @returns {string[]}
 */
export function getVisibleSpeciesGroupIds(allGroups) {
  const orderedGroups = getOrderedSpeciesGroups(allGroups);
  const allIds = canonicalGroupIds(orderedGroups);
  if (!allIds.length) return [];

  const stored = readIdArray(VISIBLE_SPECIES_GROUPS_KEY);
  if (stored === null) {
    return allIds;
  }

  const storedSet = new Set(stored);
  const filtered = allIds.filter((id) => storedSet.has(id));
  if (filtered.length > 0) {
    return filtered;
  }

  // Sikringsnett: minst éi artsgruppe må alltid vera synleg
  return [allIds[0]];
}

/**
 * Returner ordna liste over synlege artsgruppe-objekt.
 * @param {Array<Object>} allGroups
 * @returns {Array<Object>}
 */
export function getVisibleSpeciesGroups(allGroups) {
  const orderedGroups = getOrderedSpeciesGroups(allGroups);
  if (!orderedGroups.length) return [];
  const visibleSet = new Set(getVisibleSpeciesGroupIds(allGroups));
  return orderedGroups.filter((g) => g && visibleSet.has(String(g.id).trim()));
}

/**
 * Returner ordna liste over avhuka artsgruppe-ID-ar.
 * Berre synlege grupper kan vera avhuka, og minst éi gruppe blir alltid returnert.
 *
 * @param {Array<Object>} allGroups
 * @param {string|number} [currentGroupId='8']
 * @returns {string[]}
 */
export function getCheckedSpeciesGroupIds(allGroups, currentGroupId = '8') {
  const visibleIds = getVisibleSpeciesGroupIds(allGroups);
  if (!visibleIds.length) {
    const fallback = String(currentGroupId || '8').trim() || '8';
    return [fallback];
  }

  const visibleSet = new Set(visibleIds);
  const stored = readIdArray(CHECKED_SPECIES_GROUPS_KEY);
  if (stored !== null) {
    const storedSet = new Set(stored);
    const valid = visibleIds.filter((id) => storedSet.has(id));
    if (valid.length > 0) {
      return valid;
    }
  }

  const cur = String(currentGroupId || '8').trim();
  if (cur && visibleSet.has(cur)) {
    return [cur];
  }
  return [visibleIds[0]];
}

/**
 * Les lagra avhuka grupper direkte utan å krevja komplett allGroups-liste
 * (nytta som rask fallback i søk før index.json er ferdiglasta).
 *
 * @param {string|number} [currentGroupId='8']
 * @returns {string[]}
 */
export function getStoredCheckedSpeciesGroupIds(currentGroupId = '8') {
  const stored = readIdArray(CHECKED_SPECIES_GROUPS_KEY);
  const visibleStored = readIdArray(VISIBLE_SPECIES_GROUPS_KEY);
  const visibleSet = visibleStored && visibleStored.length ? new Set(visibleStored) : null;

  if (stored && stored.length) {
    const filtered = visibleSet ? stored.filter((id) => visibleSet.has(id)) : stored;
    const dedup = [...new Set(filtered)];
    if (dedup.length > 0) return dedup;
  }

  if (visibleStored && visibleStored.length) {
    const cur = String(currentGroupId || '8').trim();
    if (cur && visibleStored.includes(cur)) return [cur];
    return [visibleStored[0]];
  }

  return [String(currentGroupId || '8').trim() || '8'];
}

/**
 * Returner kva artsgrupper som skal inkluderast i artssøk akkurat no.
 * - Når fleirval er AV: berre aktiv artsgruppe på sida.
 * - Når fleirval er PÅ: alle avhuka (synlege) artsgrupper.
 *
 * @param {string|number} [currentGroupId='8']
 * @param {Array<Object>|null} [allGroups=null]
 * @returns {string[]}
 */
export function getActiveSearchGroupIds(currentGroupId = '8', allGroups = null) {
  const cur = String(currentGroupId || '8').trim() || '8';
  if (!isMultiSelectEnabled()) {
    return [cur];
  }
  if (Array.isArray(allGroups) && allGroups.length > 0) {
    return getCheckedSpeciesGroupIds(allGroups, cur);
  }
  return getStoredCheckedSpeciesGroupIds(cur);
}

/**
 * Returner true dersom fugl ('8') er blant dei aktive artsgruppene i søk —
 * anten som aktiv artsgruppe i einkeltval, eller blant dei avhuka artsgruppene
 * for fleirval i søk.
 *
 * @param {string|number} [currentGroupId='8']
 * @param {Array<Object>|null} [allGroups=null]
 * @returns {boolean}
 */
export function isBirdIncludedInSearch(currentGroupId = '8', allGroups = null) {
  return getActiveSearchGroupIds(currentGroupId, allGroups).includes('8');
}

/**
 * Returner true når lokalitetsvising skal avgrensast til berre eigne private
 * (gule) lokalitetar. Både ålmenne (grøne) og eigne private (gule) lokalitetar
 * skal alltid visast dersom fugl ('8') er aktiv eller avhuka for fleirval i søk.
 *
 * @param {string|number} [currentGroupId='8']
 * @param {Array<Object>|null} [allGroups=null]
 * @returns {boolean}
 */
export function shouldShowOnlyPrivateSites(currentGroupId = '8', allGroups = null) {
  return !isBirdIncludedInSearch(currentGroupId, allGroups);
}

/**
 * Send hending på document når artsgruppe-innstillingar er endra.
 * @param {Object} detail
 */
function notifySpeciesGroupsChanged(detail) {
  if (typeof document === 'undefined' || typeof CustomEvent !== 'function') return;
  try {
    document.dispatchEvent(new CustomEvent('species-groups:changed', { detail }));
  } catch {
    // Ignorer i miljø utan DOM-hendingar
  }
}

/**
 * Slå av eller på synlegheit for ei artsgruppe.
 *
 * Reglar:
 *  - Minst éi artsgruppe må alltid vera synleg (siste synlege kan ikkje skjulast).
 *  - Dersom ei avhuka artsgruppe blir skjult, blir haka fjerna frå henne.
 *  - Dersom ingen synlege grupper står att som avhuka, blir første synlege gruppe automatisk huka av.
 *
 * @param {string|number} groupId
 * @param {boolean} visible
 * @param {Array<Object>} allGroups
 * @param {string|number} [currentGroupId='8']
 * @returns {{ changed: boolean, visibleIds: string[], checkedIds: string[], multiSelect: boolean }}
 */
export function setSpeciesGroupVisibility(groupId, visible, allGroups, currentGroupId = '8') {
  const gid = String(groupId ?? '').trim();
  const orderedGroups = getOrderedSpeciesGroups(allGroups);
  const allIds = canonicalGroupIds(orderedGroups);
  const currentVisible = getVisibleSpeciesGroupIds(allGroups);
  const currentChecked = getCheckedSpeciesGroupIds(allGroups, currentGroupId);
  const multiSelect = isMultiSelectEnabled();

  if (!gid || !allIds.includes(gid)) {
    return { changed: false, visibleIds: currentVisible, checkedIds: currentChecked, multiSelect };
  }

  const visibleSet = new Set(currentVisible);
  let nextVisible;

  if (visible) {
    if (visibleSet.has(gid)) {
      return { changed: false, visibleIds: currentVisible, checkedIds: currentChecked, multiSelect };
    }
    visibleSet.add(gid);
    nextVisible = allIds.filter((id) => visibleSet.has(id));
  } else {
    if (!visibleSet.has(gid)) {
      return { changed: false, visibleIds: currentVisible, checkedIds: currentChecked, multiSelect };
    }
    // Minst éi artsgruppe må alltid vera synleg
    if (visibleSet.size <= 1) {
      return { changed: false, visibleIds: currentVisible, checkedIds: currentChecked, multiSelect };
    }
    visibleSet.delete(gid);
    nextVisible = allIds.filter((id) => visibleSet.has(id));
  }

  writeIdArray(VISIBLE_SPECIES_GROUPS_KEY, nextVisible);

  // Hald avhuka grupper konsistente når ei gruppe blir skjult
  const nextVisibleSet = new Set(nextVisible);
  const storedChecked = readIdArray(CHECKED_SPECIES_GROUPS_KEY);
  let nextChecked;
  if (storedChecked !== null) {
    const kept = nextVisible.filter((id) => storedChecked.includes(id) && id !== (visible ? '' : gid));
    nextChecked = kept.length > 0 ? kept : [nextVisible[0]];
    writeIdArray(CHECKED_SPECIES_GROUPS_KEY, nextChecked);
  } else {
    const kept = currentChecked.filter((id) => nextVisibleSet.has(id));
    nextChecked = kept.length > 0 ? kept : [nextVisible[0]];
    if (multiSelect) {
      writeIdArray(CHECKED_SPECIES_GROUPS_KEY, nextChecked);
    }
  }

  const result = { changed: true, visibleIds: nextVisible, checkedIds: nextChecked, multiSelect };
  notifySpeciesGroupsChanged(result);
  return result;
}

/**
 * Slå fleirval i søk av eller på.
 * Når fleirval blir slått på, sikrar me at minst éi synleg gruppe er avhuka.
 *
 * @param {boolean} enabled
 * @param {Array<Object>} allGroups
 * @param {string|number} [currentGroupId='8']
 * @returns {{ changed: boolean, multiSelect: boolean, visibleIds: string[], checkedIds: string[] }}
 */
export function setMultiSelectEnabled(enabled, allGroups, currentGroupId = '8') {
  const next = Boolean(enabled);
  const prev = isMultiSelectEnabled();
  const visibleIds = getVisibleSpeciesGroupIds(allGroups);

  try {
    localStorage.setItem(MULTI_SELECT_SPECIES_GROUPS_KEY, next ? '1' : '0');
  } catch {
    // Ignorer ved full lagring
  }

  const checkedIds = getCheckedSpeciesGroupIds(allGroups, currentGroupId);
  if (next) {
    writeIdArray(CHECKED_SPECIES_GROUPS_KEY, checkedIds);
  }

  const result = { changed: next !== prev, multiSelect: next, visibleIds, checkedIds };
  if (result.changed) {
    notifySpeciesGroupsChanged(result);
  }
  return result;
}

/**
 * Slå av eller på hake for ei synleg artsgruppe i fleirval-modus.
 *
 * Regel: Det skal alltid vera hake ved minst éi artsgruppe. Dersom berre éi
 * gruppe er avhuka, går det ikkje an å fjerna den siste haka.
 *
 * @param {string|number} groupId
 * @param {Array<Object>} allGroups
 * @param {string|number} [currentGroupId='8']
 * @returns {{ changed: boolean, checkedIds: string[], visibleIds: string[], multiSelect: boolean }}
 */
export function toggleCheckedSpeciesGroup(groupId, allGroups, currentGroupId = '8') {
  const gid = String(groupId ?? '').trim();
  const visibleIds = getVisibleSpeciesGroupIds(allGroups);
  const currentChecked = getCheckedSpeciesGroupIds(allGroups, currentGroupId);
  const multiSelect = isMultiSelectEnabled();

  if (!gid || !visibleIds.includes(gid)) {
    return { changed: false, checkedIds: currentChecked, visibleIds, multiSelect };
  }

  const checkedSet = new Set(currentChecked);
  if (checkedSet.has(gid)) {
    // Kan ikkje fjerna den siste haka
    if (checkedSet.size <= 1) {
      return { changed: false, checkedIds: currentChecked, visibleIds, multiSelect };
    }
    checkedSet.delete(gid);
  } else {
    checkedSet.add(gid);
  }

  const nextChecked = visibleIds.filter((id) => checkedSet.has(id));
  writeIdArray(CHECKED_SPECIES_GROUPS_KEY, nextChecked);

  const result = { changed: true, checkedIds: nextChecked, visibleIds, multiSelect };
  notifySpeciesGroupsChanged(result);
  return result;
}
