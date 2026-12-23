/**
 * Hjelpar for felt og val som berre er støtta i AO2 (www.artsobservasjoner.no),
 * ikkje ved direkte publisering til AO3 (mobil.artsobservasjoner.no).
 *
 * Brukt til:
 * - å merka felta med «AO2 ?» og opna forklaring når brukaren trykkjer «?»
 * - å velja AO3 som standard ved direkte innsending, og berre ruta via AO2
 *   når eit funn brukar eitt av felta under (eller ikkje har e-post/innhenta).
 */

import { t } from './i18n.js';
import { hentAoStatusTilstand } from './ao-status.js';

export const AO2_FIELD_DOCS = Object.freeze({
  interesting: {
    labelKey: 'ao2.field.interesting',
    titleKey: 'ao2.modal.interesting.title',
    bodyKey: 'ao2.modal.interesting.body',
  },
  notSpontaneous: {
    labelKey: 'ao2.field.notSpontaneous',
    titleKey: 'ao2.modal.notSpontaneous.title',
    bodyKey: 'ao2.modal.notSpontaneous.body',
  },
  secondhand: {
    labelKey: 'ao2.field.secondhand',
    titleKey: 'ao2.modal.secondhand.title',
    bodyKey: 'ao2.modal.secondhand.body',
  },
  unknownCount: {
    labelKey: 'ao2.field.unknownCount',
    titleKey: 'ao2.modal.unknownCount.title',
    bodyKey: 'ao2.modal.unknownCount.body',
  },
  bothComments: {
    labelKey: 'ao2.field.bothComments',
    titleKey: 'ao2.modal.bothComments.title',
    bodyKey: 'ao2.modal.bothComments.body',
  },
  missingPlaceId: {
    labelKey: 'ao2.field.missingPlaceId',
    titleKey: 'ao2.modal.missingPlaceId.title',
    bodyKey: 'ao2.modal.missingPlaceId.body',
  },
});

const REKKEFOLGJE = [
  'interesting',
  'notSpontaneous',
  'secondhand',
  'unknownCount',
  'bothComments',
  'missingPlaceId',
];

/**
 * Finn kva AO2-spesifikke felt eller krav som gjeld for éin observasjon.
 * @param {object} obs
 * @returns {string[]}
 */
export function finnAo2FelterForObs(obs) {
  if (!obs || typeof obs !== 'object') return [];
  const funne = [];
  if (obs.interesting) funne.push('interesting');
  if (obs.notSpontaneous) funne.push('notSpontaneous');
  if (obs.secondhand) funne.push('secondhand');

  const fravaer = Boolean(obs.notRefound || obs.notFound);
  const harUgyldigAntal = obs.count === null || obs.count === undefined || Number(obs.count) < 1;
  if (harUgyldigAntal && !fravaer) {
    funne.push('unknownCount');
  }

  const harOffentleg = Boolean(String(obs.comment || '').trim());
  const harPrivat = Boolean(String(obs.privateComment || '').trim());
  if (harOffentleg && harPrivat) {
    funne.push('bothComments');
  }

  const nyLok = obs.newSiteInfo;
  const harNyAo3Lokalitet = Boolean(
    nyLok && typeof nyLok === 'object'
    && typeof nyLok.siteName === 'string' && nyLok.siteName.trim() !== ''
    && nyLok.latitude != null && nyLok.longitude != null
  );
  if (!(Number(obs.placeId) > 0) && !harNyAo3Lokalitet) {
    funne.push('missingPlaceId');
  }

  return funne;
}

/**
 * Samla vurdering for ei liste av observasjonar før direkte innsending.
 * @param {Array<object>} observations
 * @returns {{
 *   kreverAo2: boolean,
 *   feltNokler: string[],
 *   harManglerPlaceId: boolean,
 *   harUstottetFelt: boolean,
 * }}
 */
export function finnAo2FelterForLista(observations) {
  const sett = new Set();
  for (const obs of observations || []) {
    for (const nokkel of finnAo2FelterForObs(obs)) {
      sett.add(nokkel);
    }
  }
  const feltNokler = REKKEFOLGJE.filter((k) => sett.has(k));
  const harManglerPlaceId = sett.has('missingPlaceId');
  const harUstottetFelt = feltNokler.some((k) => k !== 'missingPlaceId');
  return {
    kreverAo2: feltNokler.length > 0,
    feltNokler,
    harManglerPlaceId,
    harUstottetFelt,
  };
}

/**
 * Omset ei liste av felt-nøklar til lesbare etikettar på aktivt språk.
 * @param {string[]} feltNokler
 * @returns {string[]}
 */
export function hentAo2FeltLabels(feltNokler) {
  return (feltNokler || [])
    .map((k) => AO2_FIELD_DOCS[k])
    .filter(Boolean)
    .map((doc) => t(doc.labelKey));
}

/**
 * Opne ein enkel og tilgjengeleg modal som forklarar kvifor feltet er merkt «AO2».
 * @param {string} feltKey
 */
export function visAo2FeltInfoModal(feltKey) {
  const doc = AO2_FIELD_DOCS[feltKey];
  if (!doc) return;

  const tidlegare = document.getElementById('ao2-help-modal');
  if (tidlegare) tidlegare.remove();

  const backdrop = document.createElement('div');
  backdrop.id = 'ao2-help-modal';
  backdrop.className = 'ao2-help-modal-backdrop';
  backdrop.setAttribute('role', 'dialog');
  backdrop.setAttribute('aria-modal', 'true');
  backdrop.setAttribute('aria-labelledby', 'ao2-help-modal-title');

  const card = document.createElement('div');
  card.className = 'ao2-help-modal-card';

  const header = document.createElement('div');
  header.className = 'ao2-help-modal-head';

  const badge = document.createElement('span');
  badge.className = 'ao2-badge';
  badge.textContent = t('ao2.badge');

  const title = document.createElement('h3');
  title.id = 'ao2-help-modal-title';
  title.className = 'ao2-help-modal-title';
  title.textContent = t(doc.titleKey);

  header.append(badge, title);

  const body = document.createElement('p');
  body.className = 'ao2-help-modal-body';
  body.textContent = t(doc.bodyKey);

  // Vis live AO2-tilstand eller manglande AO2-innlogging med direkte lenkje til profilsida
  let statusBox = null;
  const { ao2ErNede } = hentAoStatusTilstand();
  let lagret = {};
  try { lagret = JSON.parse(localStorage.getItem('ao_tokens') || '{}') || {}; } catch {}
  const harAo2 = Boolean(lagret.loginToken && lagret.authCookie);
  const harAo3 = Boolean(lagret.ao3Cookies && lagret.ao3UserId);

  if (ao2ErNede === true) {
    statusBox = document.createElement('div');
    statusBox.className = 'ao2-help-modal-status';
    statusBox.textContent = t(
      harAo2 ? 'ao2.modal.status_ao2_down' : 'ao2.modal.status_ao2_down_and_missing'
    );
  } else if (harAo3 && !harAo2) {
    statusBox = document.createElement('div');
    statusBox.className = 'ao2-help-modal-status is-info';
    const tekst = document.createElement('div');
    tekst.textContent = t('ao2.modal.status_missing_ao2');
    const lenkje = document.createElement('a');
    lenkje.className = 'ao2-help-modal-status-link';
    lenkje.href = '/profil.html?krever=ao2';
    lenkje.textContent = t('ao2.modal.status_login_ao2_link');
    statusBox.append(tekst, lenkje);
  }

  const closeBtn = document.createElement('button');
  closeBtn.type = 'button';
  closeBtn.className = 'btn btn-primary-action ao2-help-modal-close';
  closeBtn.textContent = t('ao2.modal.ok_btn');

  if (statusBox) {
    card.append(header, body, statusBox, closeBtn);
  } else {
    card.append(header, body, closeBtn);
  }
  backdrop.appendChild(card);
  document.body.appendChild(backdrop);

  const lukk = () => {
    document.removeEventListener('keydown', onKeyDown);
    backdrop.remove();
  };
  const onKeyDown = (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      lukk();
    }
  };

  closeBtn.addEventListener('click', lukk);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) lukk();
  });
  document.addEventListener('keydown', onKeyDown);
  closeBtn.focus?.({ preventScroll: true });
}

/**
 * Kople klikk-handterar på alle `[data-ao2-help]`-knappar i ei rot-eining.
 * Hindrar alltid at klikk inne i ein `<label>` slår av/på avkryssingsboksen.
 * @param {ParentNode} [root=document]
 */
export function kobleAo2HjelpeKnapper(root = document) {
  if (!root || typeof root.querySelectorAll !== 'function') return;
  root.querySelectorAll('[data-ao2-help]').forEach((btn) => {
    if (btn.dataset.ao2Bound === '1') return;
    btn.dataset.ao2Bound = '1';
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      visAo2FeltInfoModal(btn.dataset.ao2Help);
    });
  });
}
