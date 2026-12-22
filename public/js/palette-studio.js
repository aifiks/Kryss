/**
 * Fargetema-verkstad i Innstillingar.
 *
 * Lèt brukaren testa førehandsvalde fargetema eller velja farge for kvart
 * einskild GUI-element i både lyst og mørkt tema, med direkte førehandsvising
 * og ei tydeleg, kopierbar oversikt over alle valde fargekodar.
 */
import { t } from './i18n.js';

const GROUP_ORDER = ['surfaces', 'text', 'choices', 'actions'];

const PRESET_LABEL_KEYS = {
  'kryss-default': 'settings.palette.preset.kryss_default',
  'warm-orange': 'settings.palette.preset.warm_orange',
  forest: 'settings.palette.preset.forest',
  fjord: 'settings.palette.preset.fjord',
  ochre: 'settings.palette.preset.ochre',
  'slate-ocean': 'settings.palette.preset.slate_ocean',
  heather: 'settings.palette.preset.heather',
  'deep-teal': 'settings.palette.preset.deep_teal',
  monochrome: 'settings.palette.preset.monochrome',
};

const GROUP_LABEL_KEYS = {
  surfaces: 'settings.palette.group.surfaces',
  text: 'settings.palette.group.text',
  choices: 'settings.palette.group.choices',
  actions: 'settings.palette.group.actions',
};

const FIELD_META_KEYS = {
  canvas: { label: 'settings.palette.field.canvas.label', desc: 'settings.palette.field.canvas.desc' },
  surface: { label: 'settings.palette.field.surface.label', desc: 'settings.palette.field.surface.desc' },
  subtle: { label: 'settings.palette.field.subtle.label', desc: 'settings.palette.field.subtle.desc' },
  border: { label: 'settings.palette.field.border.label', desc: 'settings.palette.field.border.desc' },
  borderStrong: { label: 'settings.palette.field.border_strong.label', desc: 'settings.palette.field.border_strong.desc' },
  ink: { label: 'settings.palette.field.ink.label', desc: 'settings.palette.field.ink.desc' },
  inkSecondary: { label: 'settings.palette.field.ink_secondary.label', desc: 'settings.palette.field.ink_secondary.desc' },
  inkMuted: { label: 'settings.palette.field.ink_muted.label', desc: 'settings.palette.field.ink_muted.desc' },
  segTrack: { label: 'settings.palette.field.seg_track.label', desc: 'settings.palette.field.seg_track.desc' },
  segActiveBg: { label: 'settings.palette.field.seg_active_bg.label', desc: 'settings.palette.field.seg_active_bg.desc' },
  segActiveInk: { label: 'settings.palette.field.seg_active_ink.label', desc: 'settings.palette.field.seg_active_ink.desc' },
  segActiveBorder: { label: 'settings.palette.field.seg_active_border.label', desc: 'settings.palette.field.seg_active_border.desc' },
  accent: { label: 'settings.palette.field.accent.label', desc: 'settings.palette.field.accent.desc' },
  actionBg: { label: 'settings.palette.field.action_bg.label', desc: 'settings.palette.field.action_bg.desc' },
  actionInk: { label: 'settings.palette.field.action_ink.label', desc: 'settings.palette.field.action_ink.desc' },
  cta: { label: 'settings.palette.field.cta.label', desc: 'settings.palette.field.cta.desc' },
  ctaInk: { label: 'settings.palette.field.cta_ink.label', desc: 'settings.palette.field.cta_ink.desc' },
  positive: { label: 'settings.palette.field.positive.label', desc: 'settings.palette.field.positive.desc' },
  danger: { label: 'settings.palette.field.danger.label', desc: 'settings.palette.field.danger.desc' },
};

function upperHex(hex) {
  return String(hex || '').toUpperCase();
}

function presetDisplayName(presetId) {
  return PRESET_LABEL_KEYS[presetId]
    ? t(PRESET_LABEL_KEYS[presetId])
    : t('settings.palette.custom_badge');
}

function formatRatio(ratio) {
  if (typeof ratio !== 'number' || Number.isNaN(ratio)) return '–';
  return ratio.toFixed(1).replace('.', ',');
}

function contrastLevel(ratio) {
  if (typeof ratio !== 'number' || Number.isNaN(ratio)) return '';
  if (ratio >= 7) return 'AAA';
  if (ratio >= 4.5) return 'AA';
  return t('settings.palette.contrast_low');
}

export function buildPaletteSummaryText(cfg, fields) {
  const lightPresetName = presetDisplayName(cfg.lightPreset || cfg.preset);
  const darkPresetName = presetDisplayName(cfg.darkPreset || cfg.preset);

  const formatMode = (modeKey, modeTitle, presetName) => {
    const colors = cfg[modeKey] || {};
    const lines = [`[${modeTitle} – ${presetName}]`];
    for (const f of fields) {
      const meta = FIELD_META_KEYS[f.key];
      const name = meta ? t(meta.label) : f.key;
      const hex = upperHex(colors[f.key] || '');
      lines.push(`- ${name}: ${hex} (${f.cssVar})`);
    }
    return lines.join('\n');
  };

  return [
    t('settings.palette.summary_header'),
    '',
    formatMode('light', t('settings.palette.mode_light'), lightPresetName),
    '',
    formatMode('dark', t('settings.palette.mode_dark'), darkPresetName),
  ].join('\n');
}

export function initPaletteStudio() {
  const root = document.getElementById('palette-studio');
  const api = window.__kryssPalette;
  if (!root || !api) return;

  const modeSeg = document.getElementById('palette-mode-seg');
  const presetsGrid = document.getElementById('palette-presets-grid');
  const activeBadge = document.getElementById('palette-active-badge');
  const fieldsWrap = document.getElementById('palette-fields-wrap');
  const summaryList = document.getElementById('palette-summary-list');
  const copyBtn = document.getElementById('palette-copy-btn');
  const resetBtn = document.getElementById('palette-reset-btn');
  const statusEl = document.getElementById('palette-status');

  let cfg = api.loadConfig();
  let statusTimer = null;

  function showStatus(msg) {
    if (!statusEl) return;
    statusEl.textContent = msg;
    statusEl.hidden = !msg;
    if (statusTimer) clearTimeout(statusTimer);
    if (msg) {
      statusTimer = setTimeout(() => {
        statusEl.hidden = true;
      }, 3200);
    }
  }

  function currentMode() {
    return api.getBaseMode();
  }

  function currentPresetId() {
    const mode = currentMode();
    return mode === 'light' ? (cfg.lightPreset || cfg.preset) : (cfg.darkPreset || cfg.preset);
  }

  function renderModeSwitch() {
    if (!modeSeg) return;
    const mode = currentMode();
    modeSeg.querySelectorAll('[data-palette-mode]').forEach((btn) => {
      btn.setAttribute('aria-checked', btn.dataset.paletteMode === mode ? 'true' : 'false');
    });
  }

  function renderActiveBadge() {
    if (!activeBadge) return;
    const modeLabel = currentMode() === 'light'
      ? t('settings.palette.mode_light')
      : t('settings.palette.mode_dark');
    activeBadge.textContent = `${modeLabel}: ${presetDisplayName(currentPresetId())}`;
  }

  function renderPresets() {
    if (!presetsGrid) return;
    const mode = currentMode();
    const activeId = currentPresetId();
    presetsGrid.innerHTML = '';
    for (const preset of api.PRESETS) {
      const palette = preset[mode];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'palette-preset-card';
      btn.dataset.palettePreset = preset.id;
      btn.setAttribute('aria-pressed', activeId === preset.id ? 'true' : 'false');

      const swatches = document.createElement('span');
      swatches.className = 'palette-preset-swatches';
      swatches.setAttribute('aria-hidden', 'true');
      for (const hex of [palette.canvas, palette.segActiveBg, palette.accent, palette.actionBg]) {
        const dot = document.createElement('span');
        dot.className = 'palette-preset-dot';
        dot.style.background = hex;
        swatches.appendChild(dot);
      }

      const label = document.createElement('span');
      label.className = 'palette-preset-name';
      label.textContent = PRESET_LABEL_KEYS[preset.id] ? t(PRESET_LABEL_KEYS[preset.id]) : preset.id;

      btn.appendChild(swatches);
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        const activeMode = currentMode();
        const modeName = activeMode === 'light'
          ? t('settings.palette.mode_light')
          : t('settings.palette.mode_dark');
        cfg = api.saveConfig({
          preset: preset.id,
          lightPreset: activeMode === 'light' ? preset.id : (cfg.lightPreset || cfg.preset),
          darkPreset: activeMode === 'dark' ? preset.id : (cfg.darkPreset || cfg.preset),
          light: activeMode === 'light' ? { ...preset.light } : { ...cfg.light },
          dark: activeMode === 'dark' ? { ...preset.dark } : { ...cfg.dark },
        });
        renderAll();
        showStatus(t('settings.palette.status_preset', { name: label.textContent, mode: modeName }));
      });
      presetsGrid.appendChild(btn);
    }
  }

  function updateContrastBadges() {
    if (!fieldsWrap || typeof api.contrastRatio !== 'function') return;
    const colors = cfg[currentMode()];

    const segBadge = fieldsWrap.querySelector('[data-contrast-badge="choices"]');
    if (segBadge) {
      const ratio = api.contrastRatio(colors.segActiveInk, colors.segActiveBg);
      segBadge.textContent = t('settings.palette.contrast_seg', {
        ratio: formatRatio(ratio),
        level: contrastLevel(ratio),
      });
      segBadge.classList.toggle('is-low', typeof ratio === 'number' && ratio < 4.5);
    }

    const actionBadge = fieldsWrap.querySelector('[data-contrast-badge="actions"]');
    if (actionBadge) {
      const ratio = api.contrastRatio(colors.actionInk, colors.actionBg);
      actionBadge.textContent = t('settings.palette.contrast_action', {
        ratio: formatRatio(ratio),
        level: contrastLevel(ratio),
      });
      actionBadge.classList.toggle('is-low', typeof ratio === 'number' && ratio < 4.5);
    }
  }

  function updateSummaryReadout() {
    if (!summaryList) return;
    const mode = currentMode();
    const colors = cfg[mode];
    summaryList.innerHTML = '';
    for (const f of api.FIELDS) {
      const meta = FIELD_META_KEYS[f.key];
      const row = document.createElement('div');
      row.className = 'palette-readout-row';

      const left = document.createElement('div');
      left.className = 'palette-readout-left';

      const swatch = document.createElement('span');
      swatch.className = 'palette-readout-swatch';
      swatch.style.background = colors[f.key];
      swatch.setAttribute('aria-hidden', 'true');

      const name = document.createElement('span');
      name.className = 'palette-readout-name';
      name.textContent = meta ? t(meta.label) : f.key;

      left.appendChild(swatch);
      left.appendChild(name);

      const right = document.createElement('div');
      right.className = 'palette-readout-right';

      const hexCode = document.createElement('code');
      hexCode.className = 'palette-readout-hex';
      hexCode.textContent = upperHex(colors[f.key]);

      const varCode = document.createElement('code');
      varCode.className = 'palette-readout-var';
      varCode.textContent = f.cssVar;

      right.appendChild(hexCode);
      right.appendChild(varCode);

      row.appendChild(left);
      row.appendChild(right);
      summaryList.appendChild(row);
    }
  }

  function commitSingleColor(fieldKey, hexValue) {
    const mode = currentMode();
    const norm = api.normalizeHex(hexValue);
    if (!norm) return false;
    cfg = api.saveConfig({
      preset: 'custom',
      lightPreset: mode === 'light' ? 'custom' : (cfg.lightPreset || cfg.preset),
      darkPreset: mode === 'dark' ? 'custom' : (cfg.darkPreset || cfg.preset),
      light: mode === 'light' ? { ...cfg.light, [fieldKey]: norm } : { ...cfg.light },
      dark: mode === 'dark' ? { ...cfg.dark, [fieldKey]: norm } : { ...cfg.dark },
    });
    renderActiveBadge();
    if (presetsGrid) {
      const activeId = currentPresetId();
      presetsGrid.querySelectorAll('[data-palette-preset]').forEach((b) => {
        b.setAttribute('aria-pressed', b.dataset.palettePreset === activeId ? 'true' : 'false');
      });
    }
    updateContrastBadges();
    updateSummaryReadout();
    return true;
  }

  function renderFields() {
    if (!fieldsWrap) return;
    const mode = currentMode();
    const colors = cfg[mode];
    fieldsWrap.innerHTML = '';

    for (const groupId of GROUP_ORDER) {
      const groupFields = api.FIELDS.filter((f) => f.group === groupId);
      if (!groupFields.length) continue;

      const groupEl = document.createElement('div');
      groupEl.className = 'palette-field-group';

      const headerRow = document.createElement('div');
      headerRow.className = 'palette-group-header';

      const heading = document.createElement('h4');
      heading.className = 'palette-group-heading';
      heading.textContent = t(GROUP_LABEL_KEYS[groupId]);
      headerRow.appendChild(heading);

      if (groupId === 'choices' || groupId === 'actions') {
        const badge = document.createElement('span');
        badge.className = 'palette-contrast-badge';
        badge.dataset.contrastBadge = groupId;
        headerRow.appendChild(badge);
      }

      groupEl.appendChild(headerRow);

      for (const f of groupFields) {
        const meta = FIELD_META_KEYS[f.key];
        const labelText = meta ? t(meta.label) : f.key;
        const descText = meta ? t(meta.desc) : '';
        const val = colors[f.key];

        const row = document.createElement('div');
        row.className = 'palette-field-row';
        row.dataset.paletteField = f.key;

        const info = document.createElement('div');
        info.className = 'palette-field-info';

        const titleRow = document.createElement('div');
        titleRow.className = 'palette-field-title-row';

        const title = document.createElement('label');
        title.className = 'palette-field-label';
        title.htmlFor = `palette-color-${f.key}`;
        title.textContent = labelText;

        const tokenBadge = document.createElement('code');
        tokenBadge.className = 'palette-field-token';
        tokenBadge.textContent = f.cssVar;

        titleRow.appendChild(title);
        titleRow.appendChild(tokenBadge);
        info.appendChild(titleRow);

        if (descText) {
          const desc = document.createElement('div');
          desc.className = 'palette-field-desc';
          desc.textContent = descText;
          info.appendChild(desc);
        }

        const controls = document.createElement('div');
        controls.className = 'palette-field-controls';

        const colorInput = document.createElement('input');
        colorInput.type = 'color';
        colorInput.id = `palette-color-${f.key}`;
        colorInput.className = 'palette-color-input';
        colorInput.value = val;
        colorInput.setAttribute('aria-label', `${labelText} (${f.cssVar})`);

        const hexInput = document.createElement('input');
        hexInput.type = 'text';
        hexInput.className = 'palette-hex-input';
        hexInput.value = upperHex(val);
        hexInput.maxLength = 7;
        hexInput.spellcheck = false;
        hexInput.autocomplete = 'off';
        hexInput.setAttribute('aria-label', `${labelText} hex`);

        colorInput.addEventListener('input', () => {
          const next = colorInput.value;
          hexInput.value = upperHex(next);
          hexInput.classList.remove('is-invalid');
          commitSingleColor(f.key, next);
        });

        hexInput.addEventListener('input', () => {
          let raw = hexInput.value.trim();
          if (raw && raw[0] !== '#') raw = `#${raw}`;
          const norm = api.normalizeHex(raw);
          if (norm) {
            colorInput.value = norm;
            hexInput.classList.remove('is-invalid');
            commitSingleColor(f.key, norm);
          } else {
            hexInput.classList.add('is-invalid');
          }
        });

        hexInput.addEventListener('blur', () => {
          const activeVal = cfg[currentMode()][f.key];
          hexInput.value = upperHex(activeVal);
          hexInput.classList.remove('is-invalid');
        });

        controls.appendChild(colorInput);
        controls.appendChild(hexInput);

        row.appendChild(info);
        row.appendChild(controls);
        groupEl.appendChild(row);
      }

      fieldsWrap.appendChild(groupEl);
    }

    updateContrastBadges();
  }

  function renderAll() {
    renderModeSwitch();
    renderActiveBadge();
    renderPresets();
    renderFields();
    updateSummaryReadout();
  }

  if (modeSeg) {
    modeSeg.querySelectorAll('[data-palette-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.paletteMode;
        if (nextMode !== currentMode()) {
          api.setBaseMode(nextMode);
          renderAll();
        }
      });
    });
  }

  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      const summary = buildPaletteSummaryText(cfg, api.FIELDS);
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(summary);
          showStatus(t('settings.palette.status_copied'));
          return;
        }
      } catch {
        // Fallback til utvalgt textarea under
      }
      const ta = document.createElement('textarea');
      ta.value = summary;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showStatus(t('settings.palette.status_copied'));
      } catch {
        showStatus(t('settings.palette.status_copy_failed'));
      } finally {
        ta.remove();
      }
    });
  }

  if (resetBtn) {
    resetBtn.addEventListener('click', () => {
      api.resetConfig();
      cfg = api.loadConfig();
      renderAll();
      showStatus(t('settings.palette.status_reset'));
    });
  }

  document.addEventListener('i18n:language-changed', renderAll);
  window.addEventListener('storage', (e) => {
    if (!e || e.key === api.STORAGE_KEY || e.key === 'ao_theme' || e.key === null) {
      cfg = api.loadConfig();
      renderAll();
    }
  });

  renderAll();
}
