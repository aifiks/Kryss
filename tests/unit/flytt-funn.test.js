import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { aktivPlassSomMaal, finnDraRadForFunn, flyttFunn, initFlyttFunn } from '../../public/js/flytt-funn.js';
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

describe('finnDraRadForFunn', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function lagRadMedMaal({ venstreHand = false, wrappa = false } = {}) {
    document.body.innerHTML = `
      <table class="obs-table"><tbody>
        <tr data-obs-index="0" data-visit-key="${A}">
          <td class="obs-cell-primary"><div class="obs-primary">toppand – Overflygande</div></td>
          <td class="obs-cell-count">
            <div class="obs-count-wrap">
              <button type="button" class="count-btn obs-step-minus">−</button>
              <span class="obs-count-val">1</span>
              <button type="button" class="count-btn obs-step-plus">+</button>
            </div>
          </td>
          <td class="action-td"><button type="button" class="edit-obs-btn">Rediger</button></td>
        </tr>
      </tbody></table>
    `;
    const rad = document.querySelector('tr');
    const primaryTd = rad.querySelector('td.obs-cell-primary');
    const countTd = rad.querySelector('td.obs-cell-count');
    const minusBtn = rad.querySelector('.obs-step-minus');
    const countVal = rad.querySelector('.obs-count-val');
    const plusBtn = rad.querySelector('.obs-step-plus');
    const actionTd = rad.querySelector('td.action-td');

    const r = (left, top, width, height) => ({
      left, top, right: left + width, bottom: top + height, width, height,
    });

    if (wrappa && venstreHand) {
      rad.getBoundingClientRect = () => r(10, 10, 340, 74);
      primaryTd.getBoundingClientRect = () => r(10, 10, 340, 30);
      actionTd.getBoundingClientRect = () => r(10, 44, 70, 36);
      countTd.getBoundingClientRect = () => r(86, 44, 114, 36);
      minusBtn.getBoundingClientRect = () => r(90, 46, 34, 32);
      plusBtn.getBoundingClientRect = () => r(160, 46, 34, 32);
    } else if (wrappa) {
      rad.getBoundingClientRect = () => r(10, 10, 340, 74);
      primaryTd.getBoundingClientRect = () => r(10, 10, 340, 30);
      countTd.getBoundingClientRect = () => r(150, 44, 114, 36);
      minusBtn.getBoundingClientRect = () => r(156, 46, 34, 32);
      plusBtn.getBoundingClientRect = () => r(226, 46, 34, 32);
      actionTd.getBoundingClientRect = () => r(270, 44, 80, 36);
    } else if (venstreHand) {
      rad.getBoundingClientRect = () => r(10, 10, 340, 50);
      actionTd.getBoundingClientRect = () => r(10, 10, 70, 50);
      countTd.getBoundingClientRect = () => r(80, 10, 110, 50);
      minusBtn.getBoundingClientRect = () => r(84, 18, 34, 32);
      plusBtn.getBoundingClientRect = () => r(150, 18, 34, 32);
      primaryTd.getBoundingClientRect = () => r(190, 10, 160, 50);
    } else {
      rad.getBoundingClientRect = () => r(10, 10, 348, 50);
      primaryTd.getBoundingClientRect = () => r(18, 18, 160, 34);
      countTd.getBoundingClientRect = () => r(178, 10, 110, 50);
      minusBtn.getBoundingClientRect = () => r(186, 18, 34, 32);
      plusBtn.getBoundingClientRect = () => r(252, 18, 34, 32);
      actionTd.getBoundingClientRect = () => r(288, 10, 70, 50);
    }

    return { rad, primaryTd, countTd, minusBtn, countVal, plusBtn, actionTd };
  }

  it('treffer heile området til venstre for minus-knappen i normalmodus', () => {
    const { rad, primaryTd, countTd, minusBtn, countVal, actionTd } = lagRadMedMaal();
    // Padding på tr over, under og til venstre for primærcella
    expect(finnDraRadForFunn(rad, 12, 12)).toBe(rad);
    expect(finnDraRadForFunn(rad, 100, 12)).toBe(rad);
    expect(finnDraRadForFunn(rad, 100, 58)).toBe(rad);
    // Primærcella sjølv
    expect(finnDraRadForFunn(primaryTd.firstElementChild, 80, 35)).toBe(rad);
    // Venstre padding i antalscella fram til minus-knappen
    expect(finnDraRadForFunn(countTd, 182, 35)).toBe(rad);
    // Ikkje frå minus-knapp, tal, handlingsområde eller høgre for minus-knappen
    expect(finnDraRadForFunn(minusBtn, 200, 35)).toBeNull();
    expect(finnDraRadForFunn(countVal, 230, 35)).toBeNull();
    expect(finnDraRadForFunn(actionTd, 320, 35)).toBeNull();
    expect(finnDraRadForFunn(rad, 200, 12)).toBeNull();
  });

  it('treffer området på høgre side av antalsknappane i venstrehandsmodus', () => {
    const { rad, countTd, plusBtn, actionTd } = lagRadMedMaal({ venstreHand: true });
    expect(finnDraRadForFunn(rad, 340, 12)).toBe(rad);
    expect(finnDraRadForFunn(countTd, 188, 35)).toBe(rad);
    expect(finnDraRadForFunn(plusBtn, 165, 35)).toBeNull();
    expect(finnDraRadForFunn(actionTd, 40, 35)).toBeNull();
    expect(finnDraRadForFunn(rad, 120, 12)).toBeNull();
  });

  it('treffer både øvre linje og feltet til venstre for minus-knappen ved stor tekststorleik (wrappa rad)', () => {
    const { rad, countTd, minusBtn, actionTd } = lagRadMedMaal({ wrappa: true });
    // Øvre linje
    expect(finnDraRadForFunn(rad, 20, 20)).toBe(rad);
    // Nedre linje, tomt felt til venstre for minus-knappen (som på mobil med stor skrift)
    expect(finnDraRadForFunn(rad, 60, 60)).toBe(rad);
    expect(finnDraRadForFunn(countTd, 152, 60)).toBe(rad);
    // Ikkje frå knappar eller mellomrom mellom antals- og handlingsknappar
    expect(finnDraRadForFunn(minusBtn, 170, 60)).toBeNull();
    expect(finnDraRadForFunn(rad, 267, 60)).toBeNull();
    expect(finnDraRadForFunn(actionTd, 300, 60)).toBeNull();
  });

  it('treffer òg ope felt til høgre for knappane på wrappa rad i venstrehandsmodus', () => {
    const { rad, plusBtn, actionTd } = lagRadMedMaal({ wrappa: true, venstreHand: true });
    expect(finnDraRadForFunn(rad, 280, 60)).toBe(rad);
    expect(finnDraRadForFunn(plusBtn, 170, 60)).toBeNull();
    expect(finnDraRadForFunn(actionTd, 40, 60)).toBeNull();
    expect(finnDraRadForFunn(rad, 83, 60)).toBeNull();
  });
});

describe('initFlyttFunn i botnark (.felt-sheet-body)', () => {
  let cleanup;
  let rafQueue;
  let origElementFromPoint;

  beforeEach(() => {
    vi.useFakeTimers();
    rafQueue = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    });
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => {});
    origElementFromPoint = document.elementFromPoint;
    document.elementFromPoint = vi.fn(() => null);
  });

  afterEach(() => {
    cleanup?.();
    document.body.innerHTML = '';
    document.body.className = '';
    document.elementFromPoint = origElementFromPoint;
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  it('sendar flytt-funn:start/end, stoppar touchmove mot botnarket og rullar lista nedover', () => {
    const observations = [lagObs(), iB()];
    document.body.innerHTML = `
      <div class="felt-sheet">
        <div class="felt-sheet-body">
          <div id="obs-list">
            <table class="obs-table"><tbody>
              <tr data-obs-index="0" data-visit-key="${A}"><td class="obs-cell-primary">Heilo</td></tr>
              <tr data-obs-index="1" data-visit-key="${B}"><td class="obs-cell-primary">Heilo B</td></tr>
            </tbody></table>
          </div>
        </div>
      </div>
    `;
    const sheetEl = document.querySelector('.felt-sheet');
    const sheetBody = document.querySelector('.felt-sheet-body');
    const listeEl = document.getElementById('obs-list');
    const cell = listeEl.querySelector('td.obs-cell-primary');

    Object.defineProperty(sheetBody, 'scrollHeight', { value: 1200, configurable: true });
    Object.defineProperty(sheetBody, 'clientHeight', { value: 500, configurable: true });
    sheetBody.scrollTop = 0;
    sheetBody.getBoundingClientRect = () => ({ top: 100, bottom: 600, left: 0, right: 390, width: 390, height: 500 });

    const onStart = vi.fn();
    const onEnd = vi.fn();
    const parentTouchMove = vi.fn();
    document.addEventListener('flytt-funn:start', onStart);
    document.addEventListener('flytt-funn:end', onEnd);
    sheetEl.addEventListener('touchmove', parentTouchMove);

    cleanup = initFlyttFunn({
      listeEl,
      observations,
      hentAktivPlass: () => ({ navn: 'Plass A', id: 1 }),
      lagre: () => true,
      tegn: () => {},
      varsle: () => {},
      sendingPagar: () => false,
    });

    const pDown = new Event('pointerdown', { bubbles: true });
    Object.assign(pDown, { isPrimary: true, button: 0, pointerId: 1, pointerType: 'touch', clientX: 100, clientY: 200 });
    cell.dispatchEvent(pDown);

    // Hald i 350 ms for å starta dra-og-slepp
    vi.advanceTimersByTime(360);
    expect(document.body.classList.contains('flytter-funn')).toBe(true);
    expect(onStart).toHaveBeenCalledTimes(1);

    // Dra ned mot nedre kant av botnarket med touchmove
    const tMove = new Event('touchmove', { bubbles: true, cancelable: true });
    Object.defineProperty(tMove, 'touches', { value: [{ clientX: 100, clientY: 590 }] });
    cell.dispatchEvent(tMove);

    // Botnarket skal ikkje få touchmove (så det aldri vert drege ned og lukka)
    expect(tMove.defaultPrevented).toBe(true);
    expect(parentTouchMove).not.toHaveBeenCalled();

    // Køyr ei rulle-ramme: lista inne i .felt-sheet-body skal rulla nedover
    const nextFrame = rafQueue.shift();
    expect(typeof nextFrame).toBe('function');
    nextFrame();
    expect(sheetBody.scrollTop).toBeGreaterThan(0);

    // Slepp fingeren
    const pUp = new Event('pointerup', { bubbles: true });
    Object.assign(pUp, { pointerId: 1 });
    document.dispatchEvent(pUp);
    expect(document.body.classList.contains('flytter-funn')).toBe(false);
    expect(onEnd).toHaveBeenCalledTimes(1);

    document.removeEventListener('flytt-funn:start', onStart);
    document.removeEventListener('flytt-funn:end', onEnd);
  });
});
