/**
 * Delt modul for «Flere felt»-modalen (brukes av både index.html og arter.html).
 */

import { initPhotoPicker } from './photo-picker.js?v=v1.75.20';
import { initProjectPicker, lagretProsjekt, lagreProsjekt } from './project-picker.js?v=v1.75.5';
import { kobleAo2HjelpeKnapper } from './ao2-fields.js?v=0.3.3';

const extraModal = document.getElementById('extra-fields-modal');
const extraOpenBtn = document.getElementById('extra-fields-open-btn');
const extraCloseBtn = document.getElementById('extra-fields-close-btn');

if (extraModal && extraOpenBtn && extraCloseBtn) {
  kobleAo2HjelpeKnapper(extraModal);
  const extraFieldEls = [
    document.getElementById('extra-uncertain'),
    document.getElementById('extra-not-spontaneous'),
    document.getElementById('extra-interesting'),
    document.getElementById('extra-not-refound'),
    document.getElementById('extra-not-found'),
    document.getElementById('extra-secondhand'),
  ].filter(Boolean);
  const extraPrivateComment = document.getElementById('extra-private-comment');
  const extraComment = document.getElementById('extra-comment');
  const extraHideUntil = document.getElementById('extra-hide-until');
  const extraPhotoValue = document.getElementById('extra-photo-value');

  const extraPhotoPicker = initPhotoPicker(
    {
      fileInput: document.getElementById('extra-photo'),
      pickBtn: document.getElementById('extra-photo-pick-btn'),
      pasteBtn: document.getElementById('extra-photo-paste-btn'),
      editBtn: document.getElementById('extra-photo-edit-btn'),
      previewWrap: document.getElementById('extra-photo-preview-wrap'),
      previewImg: document.getElementById('extra-photo-preview'),
      removeBtn: document.getElementById('extra-photo-remove-btn'),
    },
    () => extraModal.style.display === 'flex',
    (value) => {
      if (extraPhotoValue) extraPhotoValue.value = value || '';
      updateExtraFieldsBadge();
    }
  );

  function updateExtraFieldsBadge() {
    const antallSatt =
      extraFieldEls.filter((el) => el.checked).length +
      (extraPrivateComment && extraPrivateComment.value.trim() ? 1 : 0) +
      (extraComment && extraComment.value.trim() ? 1 : 0) +
      (extraHideUntil && extraHideUntil.value ? 1 : 0) +
      (extraPhotoValue && extraPhotoValue.value ? 1 : 0) +
      (lagretProsjekt() ? 1 : 0);
    extraOpenBtn.classList.toggle('has-extra', antallSatt > 0);
    extraOpenBtn.dataset.extraCount = String(antallSatt);
  }

  const extraProjectPicker = initProjectPicker({
    input: document.getElementById('extra-project'),
    list: document.getElementById('extra-project-list'),
    clearBtn: document.getElementById('extra-project-clear'),
    onChange: (p) => lagreProsjekt(p),
  });
  extraProjectPicker.setValue(lagretProsjekt());
  document.addEventListener('obs:prosjekt-endret', (e) => {
    extraProjectPicker.setValue(e.detail);
    updateExtraFieldsBadge();
  });
  updateExtraFieldsBadge();

  extraFieldEls.forEach((el) => el.addEventListener('change', updateExtraFieldsBadge));
  if (extraPrivateComment) extraPrivateComment.addEventListener('input', updateExtraFieldsBadge);
  if (extraComment) extraComment.addEventListener('input', updateExtraFieldsBadge);
  if (extraHideUntil) extraHideUntil.addEventListener('change', updateExtraFieldsBadge);

  document.addEventListener('obs:extra-felt-nullstilt', () => {
    extraPhotoPicker.resetToUntouched();
    updateExtraFieldsBadge();
  });

  function openModal() {
    extraModal.style.display = 'flex';
  }
  function closeModal() {
    extraModal.style.display = 'none';
  }

  extraOpenBtn.addEventListener('click', openModal);
  extraCloseBtn.addEventListener('click', closeModal);
  extraModal.addEventListener('click', (e) => {
    if (e.target === extraModal) closeModal();
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && extraModal.style.display === 'flex') closeModal();
  });
}
