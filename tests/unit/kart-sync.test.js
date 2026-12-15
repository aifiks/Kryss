import { describe, it, expect, beforeEach, vi } from 'vitest';

const storageMap = new Map();
vi.stubGlobal('localStorage', {
  getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
  setItem: (k, v) => storageMap.set(k, String(v)),
  removeItem: (k) => storageMap.delete(k),
  clear: () => storageMap.clear(),
});

import { saveOpportunisticOfflineLocations, getAllOfflineLocations, pruneDeletedPrivateOfflineLocations } from '../../public/js/offline-db.js';
import { mergeAoSitesWithPrivateCache } from '../../public/js/location.js';

describe('Kartsynkronisering: rydding av sletta private lokalitetar i fullskjermkart og minikart', () => {
  beforeEach(() => {
    storageMap.clear();
  });

  it('fjernar sletta privat lokalitet frå IndexedDB/minne-cache og mergeAoSitesWithPrivateCache', async () => {
    await saveOpportunisticOfflineLocations([
      { id: 100, name: 'Offentleg plass', lat: 59.79, lon: 5.20, isMine: false, isPrivate: false },
      { id: 888, name: 'Sletta privat skog', lat: 59.798, lon: 5.208, isMine: true, isPrivate: true },
      { id: 999, name: 'Aktiv privat skog', lat: 59.795, lon: 5.205, isMine: true, isPrivate: true },
    ]);

    const fjerna = await pruneDeletedPrivateOfflineLocations(new Set(['999']));
    expect(fjerna).toBeGreaterThanOrEqual(1);

    const offlineEtter = await getAllOfflineLocations();
    expect(offlineEtter.map((s) => s.id)).not.toContain(888);
    expect(offlineEtter.map((s) => s.id)).toContain(999);
    expect(offlineEtter.map((s) => s.id)).toContain(100);

    // Sjølv om ein gamal cache sender inn 888, skal mergeAoSitesWithPrivateCache filtrera han vekk når ao_private_sites er fersk
    storageMap.set('ao_tokens', JSON.stringify({ ao3Cookies: { s: 'ok' }, ao3UserId: '17' }));
    storageMap.set('ao_private_sites', JSON.stringify({
      ts: Date.now(),
      sites: [{ id: 999, name: 'Aktiv privat skog', lat: 59.795, lon: 5.205, isMine: true, isPrivate: true }],
    }));
    const merged = mergeAoSitesWithPrivateCache(
      [
        { id: 100, name: 'Offentleg plass', lat: 59.79, lon: 5.20 },
        { id: 888, name: 'Sletta privat skog', lat: 59.798, lon: 5.208, isMine: true, isPrivate: true },
      ],
      { lat: 59.79, lon: 5.20 },
      5000,
    );
    expect(merged.map((s) => s.id)).not.toContain(888);
    expect(merged.map((s) => s.id)).toContain(999);
  });
});
