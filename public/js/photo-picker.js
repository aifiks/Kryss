/**
 * Bilde-velger: fil-valg, lim inn (knapp + Ctrl/Cmd+V), nedskalering, forhåndsvisning.
 * Delt mellom registrerings-modalen (✎ Flere felt i ②) og redigerings-modalen
 * (✎ i observasjonslisten) — begge trenger nøyaktig samme oppførsel.
 */

// Versjonert: bilde-rediger-modal.js er ny, og drar i sin tur inn bilde-editor.js.
// Se «Versjonering» i CLAUDE.md — en stale kopi her ville tatt hele velgeren.
import { apneBildeRedigering } from './bilde-rediger-modal.js?v=v1.75.5';
import { t } from './i18n.js?v=v1.75.5';
import { hentAktivFellestur } from './fellestur-client.js?v=v1.75.20';

const MAX_SIDE = 1600;

// Skalerer ned til maks 1600px langside (samme grense AO selv bruker server-side)
// og komprimerer til JPEG — mobilkamera leverer ofte langt større bilder enn
// nødvendig for et artsfunn, og base64 i JSON øker størrelsen med ~33 %.
//
// Eksportert fordi «Tidligere sendt» trenger nøyaktig samme nedskalering når et
// bilde legges på et allerede publisert funn, uten å trenge resten av velgeren.
// Et Z9-bilde er 40–60 MB; uten dette ville det gått rått gjennom JSON-bodyen.
function computeScaledSize(width, height) {
  let w = width;
  let h = height;
  if (w > MAX_SIDE || h > MAX_SIDE) {
    if (w > h) {
      h = Math.round(h * MAX_SIDE / w);
      w = MAX_SIDE;
    } else {
      w = Math.round(w * MAX_SIDE / h);
      h = MAX_SIDE;
    }
  }
  return { width: w, height: h };
}

function drawAndExportJpeg(source, srcWidth, srcHeight) {
  const { width, height } = computeScaledSize(srcWidth, srcHeight);
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Kunne ikke lese bildet');
    ctx.drawImage(source, 0, 0, width, height);
    return canvas.toDataURL('image/jpeg', 0.85);
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

async function loadImageViaObjectUrl(file) {
  const objectUrl = URL.createObjectURL(file);
  const img = new Image();
  try {
    await new Promise((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error('Kunne ikke lese bildet'));
      img.src = objectUrl;
    });
    return drawAndExportJpeg(img, img.naturalWidth || img.width, img.naturalHeight || img.height);
  } finally {
    img.onload = null;
    img.onerror = null;
    img.src = '';
    URL.revokeObjectURL(objectUrl);
  }
}

export async function downscaleImage(file) {
  if (typeof createImageBitmap === 'function') {
    let bitmap = null;
    try {
      bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
      return drawAndExportJpeg(bitmap, bitmap.width, bitmap.height);
    } catch {
      // Fall tilbake til objectURL + <img> dersom nettlesaren avviser opsjonane eller formatet
    } finally {
      if (bitmap && typeof bitmap.close === 'function') {
        try { bitmap.close(); } catch { /* Ignorer */ }
      }
      bitmap = null;
    }
  }
  return loadImageViaObjectUrl(file);
}

/**
 * @param {object} els - { fileInput, pickBtn, pasteBtn (valgfri), dropZone (valgfri),
 *   editBtn (valgfri), previewWrap, previewImg, removeBtn }
 * @param {() => boolean} isActive - lim inn med Ctrl/Cmd+V håndteres kun når denne returnerer true
 *   (f.eks. «modalen er åpen») — ellers ville et bilde limt inn hvor som helst på siden
 *   uventet havnet i et skjult skjema.
 * @param {(value: string|null) => void} [onChange] - kalt med samme verdi som getValue()
 *   hver gang bildet endres — nyttig for en forbruker som selv ikke er en ES-modul
 *   (f.eks. et inline-script) og trenger verdien speilet i et skjult DOM-felt.
 */
export function initPhotoPicker(els, isActive, onChange) {
  const { fileInput, pickBtn, pasteBtn, dropZone, editBtn,
          previewWrap, previewImg, removeBtn } = els;
  const notify = () => { if (onChange) onChange(photoDataUrl); };
  const isDisabled = () => !!hentAktivFellestur();

  const hint = document.createElement('p');
  hint.className = 'photo-picker-disabled-hint';
  hint.textContent = t('fellestur.photo_disabled_hint');
  hint.hidden = true;
  if (pickBtn?.parentElement) pickBtn.parentElement.insertAdjacentElement('afterend', hint);

  function updateDisabledState() {
    const disabled = isDisabled();
    [fileInput, pickBtn, pasteBtn, editBtn, removeBtn].filter(Boolean).forEach((el) => {
      el.disabled = disabled;
      el.classList.toggle('photo-picker-disabled', disabled);
      el.setAttribute('aria-disabled', String(disabled));
    });
    hint.hidden = !disabled;
  }
  document.addEventListener('fellestur:status-endret', updateDisabledState);
  updateDisabledState();

  // null = urørt (behold det obs allerede har, om noe). '' = eksplisitt fjernet.
  // Ellers: valgt/eksisterende bilde som data-URL.
  let photoDataUrl = null;

  function show(dataUrl) {
    photoDataUrl = dataUrl;
    if (previewImg) previewImg.src = dataUrl;
    if (previewWrap) previewWrap.style.display = 'block';
    notify();
  }

  function clear() {
    photoDataUrl = '';
    if (previewImg) previewImg.src = '';
    if (previewWrap) previewWrap.style.display = 'none';
    if (fileInput) fileInput.value = '';
    notify();
  }

  function resetToUntouched() {
    photoDataUrl = null;
    if (previewImg) previewImg.src = '';
    if (previewWrap) previewWrap.style.display = 'none';
    if (fileInput) fileInput.value = '';
    notify();
  }

  async function handlePickedFile(file) {
    if (isDisabled() || !file) return;
    try {
      const dataUrl = await downscaleImage(file);
      show(dataUrl);
    } catch (e) {
      console.warn('Kunne ikke lese bildet', e);
      alert(t('photo_picker.read_error'));
    }
  }

  pickBtn?.addEventListener('click', () => { if (!isDisabled() && fileInput) fileInput.click(); });
  fileInput?.addEventListener('change', () => {
    handlePickedFile(fileInput.files && fileInput.files[0]);
  });
  removeBtn?.addEventListener('click', () => { if (!isDisabled()) clear(); });

  // Beskjæring og lysjustering. Valgfri — en kaller uten knapp er uberørt.
  // Redigeringen skjer på det NEDSKALERTE bildet, altså nøyaktig det som ville
  // blitt lagret uansett; da er det ingen skjult forskjell mellom å gå innom
  // redigeringen og å la være.
  if (editBtn) {
    editBtn.addEventListener('click', async () => {
      if (isDisabled() || !photoDataUrl) return;
      editBtn.disabled = true;
      try {
        const redigert = await apneBildeRedigering(photoDataUrl);
        if (redigert) show(redigert);
      } catch (e) {
        console.warn('Kunne ikke redigere bildet', e);
      } finally {
        editBtn.disabled = false;
      }
    });
  }

  // Lim inn med tastatur (Ctrl/Cmd+V) — samme mønster som orakel-prosjektet.
  document.addEventListener('paste', (e) => {
    if (!isActive() || isDisabled()) return;
    const fil = [...(e.clipboardData && e.clipboardData.items || [])]
      .filter((i) => i.kind === 'file' && i.type.startsWith('image/'))
      .map((i) => i.getAsFile())
      .find(Boolean);
    if (fil) {
      e.preventDefault();
      handlePickedFile(fil);
    }
  });

  // Lim inn med knapp — mobil har ingen Ctrl+V. Vises bare der API-et finnes.
  if (pasteBtn && navigator.clipboard && navigator.clipboard.read) {
    pasteBtn.classList.remove('skjult');
    pasteBtn.addEventListener('click', async () => {
      if (isDisabled()) return;
      // Tre ulike ting kan feile her (Android leverer ofte galleri-bilder som en
      // URI/annet format enn image/*, ikke bare en ren tilgangsnekt) — skill dem
      // fra hverandre i loggen så vi vet HVA som feilet neste gang noen rapporterer dette.
      let items;
      try {
        items = await navigator.clipboard.read();
      } catch (e) {
        console.warn('navigator.clipboard.read() feilet:', e.name, e.message);
        const arsak = e.name === 'NotAllowedError' ? 'NotAllowedError' : (e.name || t('photo_picker.unknown_error'));
        alert(t('photo_picker.clipboard_denied', { reason: arsak }));
        return;
      }

      for (const element of items) {
        const type = element.types.find((t) => t.startsWith('image/'));
        if (!type) {
          console.warn('Utklippstavle-element uten bilde-type, fant:', element.types);
          continue;
        }
        try {
          const blob = await element.getType(type);
          await handlePickedFile(new File([blob], 'limt-inn', { type: blob.type }));
          return;
        } catch (e) {
          console.warn('Fant bilde-type på utklippstavla, men klarte ikke hente den:', type, e.name, e.message);
          alert(t('photo_picker.clipboard_read_failed', { reason: e.name || t('photo_picker.unknown_error') }));
          return;
        }
      }
      console.warn('Utklippstavla hadde ingen elementer med bilde-type');
      alert(t('photo_picker.clipboard_empty'));
    });
  }

  // Dra og slipp — den naturlige veien på PC når bildet ligger i Finder eller er
  // nettopp eksportert fra Lightroom. Valgfri: kallere uten en dropsone er uberørt.
  if (dropZone) {
    const stopp = (e) => { e.preventDefault(); e.stopPropagation(); };

    // Nettleseren åpner som standard filen i fanen hvis man bommer på sonen, og da
    // mister man både siden og bildet. Vi svelger derfor dragover/drop på hele
    // dokumentet så lenge velgeren er aktiv.
    ['dragenter', 'dragover', 'drop'].forEach((navn) => {
      document.addEventListener(navn, (e) => { if (isActive()) stopp(e); });
    });

    ['dragenter', 'dragover'].forEach((navn) => {
      dropZone.addEventListener(navn, (e) => { stopp(e); dropZone.classList.add('drar-over'); });
    });
    ['dragleave', 'drop'].forEach((navn) => {
      dropZone.addEventListener(navn, (e) => { stopp(e); dropZone.classList.remove('drar-over'); });
    });

    dropZone.addEventListener('drop', (e) => {
      if (isDisabled()) return;
      const fil = [...(e.dataTransfer && e.dataTransfer.files || [])]
        .find((f) => f.type.startsWith('image/'));
      if (fil) {
        handlePickedFile(fil);
      } else {
        alert(t('photo_picker.not_an_image'));
      }
    });
  }

  return {
    /** null = urørt, '' = eksplisitt fjernet, ellers data-URL */
    getValue: () => photoDataUrl,
    /** Vis et allerede lagret bilde (åpning av redigering på en obs som har bilde) */
    loadExisting: (dataUrl) => { if (dataUrl) show(dataUrl); },
    /** Nullstill til tomt/urørt skjema (ny registrering, eller etter lagring) */
    resetToUntouched,
  };
}
