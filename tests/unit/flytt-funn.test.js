import { describe, it, expect } from 'vitest';
import { aktivPlassSomMaal, flyttFunn } from '../../public/js/flytt-funn.js';
import { getObservationVisitKey } from '../../public/js/visits.js';

const A = 'visit:id:1:1:a';
const B = 'visit:id:2:2:b';
const lagObs = (o = {}) => ({
  species: { taxonName: 'Heilo' }, placeName: 'Plass A', placeId: 1, visitId: A,
  visitLocked: false, timestamp: '2026-08-26T17:09:00', ...o,
});
const iB = (o = {}) => lagObs({ placeName: 'Plass B', placeId: 2, visitId: B, ...o });

describe('flyttFunn', () => {
  it('gir funnet målets lokalitet og besøk, men bevarer klokkeslettet', () => {
    const obs = lagObs({ rarityWarning: { header: 'x' } });
    const res = flyttFunn([obs, lagObs(), iB()], obs, { maalKey: B });
    expect(res.sted).toBe('Plass B');
    expect(obs).toMatchObject({ placeName: 'Plass B', placeId: 2, visitId: B, timestamp: '2026-08-26T17:09:00' });
    expect(obs.rarityWarning).toBeUndefined();
  });

  it('angre set alt tilbake', () => {
    const obs = lagObs({ rarityWarning: { header: 'x' } });
    const foer = { ...obs };
    flyttFunn([obs, iB()], obs, { maalKey: B }).angre();
    expect(obs).toEqual(foer);
  });

  it('arvar låsen, så eit avslutta besøk blir verande avslutta', () => {
    const obs = lagObs();
    flyttFunn([obs, iB({ visitLocked: true })], obs, { maalKey: B });
    expect(obs.visitLocked).toBe(true);
  });

  it('hamnar i ei eldre gruppe utan visitId', () => {
    const obs = lagObs();
    const gammel = iB({ visitId: undefined });
    flyttFunn([obs, gammel], obs, { maalKey: getObservationVisitKey(gammel) });
    expect(getObservationVisitKey(obs)).toBe(getObservationVisitKey(gammel));
  });

  it('flyttar ikkje sende funn, til eiga gruppe eller til ei gruppe som er borte', () => {
    const sendt = lagObs({ sentTs: 1 });
    const obs = lagObs();
    const liste = [sendt, obs, iB()];
    expect(flyttFunn(liste, sendt, { maalKey: B })).toBeNull();
    expect(flyttFunn(liste, obs, { maalKey: A })).toBeNull();
    expect(flyttFunn(liste, obs, { maalKey: 'visit:borte' })).toBeNull();
    expect(obs.placeName).toBe('Plass A');
  });

  it('lagar nytt besøk på vald plass', () => {
    const obs = lagObs();
    flyttFunn([obs], obs, { nyPlass: { navn: 'Plass C', id: 3 } });
    expect(obs).toMatchObject({ placeName: 'Plass C', placeId: 3 });
    expect(obs.visitId).toMatch(/^visit:id:3:/);
  });
});

describe('aktivPlassSomMaal', () => {
  it('er berre eit eige mål når plassen ikkje har noka gruppe', () => {
    expect(aktivPlassSomMaal([lagObs()], { navn: 'Plass B', id: 2 })).toEqual({ navn: 'Plass B', id: 2 });
    expect(aktivPlassSomMaal([lagObs(), iB()], { navn: 'Plass B', id: 2 })).toBeNull();
    expect(aktivPlassSomMaal([lagObs()], { navn: ' ', id: null })).toBeNull();
  });
});
