/**
 * Delt modul for «👥 Medobservatører»-modalen (brukes av både index.html og arter.html).
 */

import { loadMedobs, saveMedobs, refreshMedobsFromServer } from './storage.js';
import { t } from './i18n.js';

const modal = document.getElementById('medobs-modal');
const tbody = document.getElementById('medobs-modal-tbody');
const openBtn = document.getElementById('medobs-open-btn');
const closeBtn = document.getElementById('medobs-close-btn');
const applyAllBtn = document.getElementById('medobs-apply-all-btn');
const addRowBtn = document.getElementById('medobs-add-row-btn');

if (modal && tbody && openBtn && closeBtn && applyAllBtn && addRowBtn) {
  function load() {
    return loadMedobs().map((it) => {
      const rad = { name: it.name || '', alias: it.alias || '', active: !!it.active };
      if (Number(it.ao3Id) > 0) rad.ao3Id = Number(it.ao3Id);
      return rad;
    });
  }

  function esc(s) {
    return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
  }

  // Autocomplete-søk mot AO
  let acDebounce = null;
  let acActiveIdx = -1;

  function getTokens() {
    try {
      return JSON.parse(localStorage.getItem('ao_tokens') || '{}');
    } catch {
      return {};
    }
  }

  async function searchObservers(query) {
    const tokens = getTokens();
    const hasAo2 = Boolean(tokens.loginToken && tokens.authCookie);
    const hasAo3 = Boolean(tokens.ao3Cookies && tokens.ao3UserId);
    if (!hasAo2 && !hasAo3) return [];
    try {
      const resp = await fetch('/api/ao-search-observers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          search: query,
          ...(tokens.loginToken ? { loginToken: tokens.loginToken } : {}),
          ...(tokens.authCookie ? { authCookie: tokens.authCookie } : {}),
          ...(tokens.ao3Cookies ? { ao3Cookies: tokens.ao3Cookies } : {}),
          ...(tokens.ao3UserId ? { ao3UserId: tokens.ao3UserId } : {}),
        }),
      });
      if (!resp.ok) return [];
      return await resp.json();
    } catch {
      return [];
    }
  }

  function setupModalAutocomplete(inp) {
    const td = inp.parentElement;
    const wrap = document.createElement('div');
    wrap.className = 'medobs-ac-wrap';
    td.appendChild(wrap);
    wrap.appendChild(inp);

    const dropdown = document.createElement('div');
    dropdown.className = 'medobs-ac-list';
    wrap.appendChild(dropdown);

    let lastResults = [];

    function hideDropdown() {
      dropdown.classList.remove('show');
      dropdown.innerHTML = '';
      acActiveIdx = -1;
    }

    function selectItem(name, alias, id) {
      inp.value = name;
      const i = Number(inp.dataset.i);
      const l = load();
      l[i].name = name;
      l[i].alias = alias || '';
      if (Number(id) > 0) l[i].ao3Id = Number(id);
      else delete l[i].ao3Id;
      saveMedobs(l);
      hideDropdown();
    }

    inp.addEventListener('input', () => {
      const i = Number(inp.dataset.i);
      const l = load();
      l[i].name = inp.value;
      l[i].alias = '';
      delete l[i].ao3Id;
      saveMedobs(l);

      const query = inp.value.trim();
      if (query.length < 3) {
        hideDropdown();
        return;
      }

      clearTimeout(acDebounce);
      acDebounce = setTimeout(async () => {
        dropdown.innerHTML = `<div class="medobs-ac-spinner">${esc(t('medobs.searching'))}</div>`;
        dropdown.classList.add('show');
        acActiveIdx = -1;

        const results = await searchObservers(query);
        dropdown.innerHTML = '';
        if (results.length === 0) {
          dropdown.innerHTML = `<div class="medobs-ac-spinner">${esc(t('medobs.no_hits'))}</div>`;
          return;
        }
        results.sort((a, b) => (b.isCoObserver ? 1 : 0) - (a.isCoObserver ? 1 : 0));
        lastResults = results;
        results.forEach((user) => {
          const item = document.createElement('div');
          item.className = 'medobs-ac-item';
          let html = '';
          if (user.isCoObserver) html += '<span class="ac-fav">★</span> ';
          html += esc(user.name);
          if (user.city) html += ` <span class="ac-city">${esc(user.city)}</span>`;
          item.innerHTML = html;
          item.addEventListener('mousedown', (e) => {
            e.preventDefault();
            selectItem(user.name, user.alias, user.id);
          });
          dropdown.appendChild(item);
        });
      }, 400);
    });

    inp.addEventListener('keydown', (e) => {
      const items = dropdown.querySelectorAll('.medobs-ac-item');
      if (!items.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        acActiveIdx = Math.min(acActiveIdx + 1, items.length - 1);
        items.forEach((it, i) => it.classList.toggle('active', i === acActiveIdx));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        acActiveIdx = Math.max(acActiveIdx - 1, 0);
        items.forEach((it, i) => it.classList.toggle('active', i === acActiveIdx));
      } else if (e.key === 'Enter' && acActiveIdx >= 0) {
        e.preventDefault();
        const user = lastResults[acActiveIdx];
        if (user) selectItem(user.name, user.alias, user.id);
      } else if (e.key === 'Escape') {
        hideDropdown();
      }
    });

    inp.addEventListener('blur', () => {
      setTimeout(hideDropdown, 200);
    });
  }

  function renderModal(focusIndex, focusHandle) {
    const list = load();
    tbody.innerHTML = '';

    if (list.length === 0) {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td colspan="4" style="padding:10px 4px;font-size:0.85em;color:var(--muted);">${t('index.medobs.empty')}</td>`;
      tbody.appendChild(tr);
    }

    list.forEach((it, i) => {
      const tr = document.createElement('tr');
      tr.className = 'medobs-row';
      tr.draggable = true;
      tr.innerHTML = `
        <td style="text-align:center;padding:4px 0;">
          <span class="medobs-drag-handle" title="${esc(t('medobs.drag_title'))}" aria-label="${esc(t('medobs.drag_aria'))}" role="button" tabindex="0">⠿</span>
        </td>
        <td style="padding:4px 2px;">
          <input type="text" data-i="${i}" value="${esc(it.name)}" autocomplete="off" placeholder="${t('index.medobs.name_placeholder')}"
            style="width:100%;padding:6px 8px;border:1px solid var(--border);border-radius:6px;font-size:16px;background:var(--card-bg);color:var(--text);box-sizing:border-box;" />
        </td>
        <td style="text-align:center;padding:4px 2px;">
          <input type="checkbox" data-i="${i}" ${it.active ? 'checked' : ''} style="width:20px;height:20px;" />
        </td>
        <td style="text-align:center;padding:4px 0;">
          <button type="button" data-i="${i}" aria-label="${esc(t('medobs.remove_aria'))}" style="background:none;border:none;color:var(--muted);cursor:pointer;font-size:1.1em;padding:4px 5px;border-radius:5px;line-height:1;" title="${esc(t('medobs.remove_title'))}">✕</button>
        </td>`;
      tbody.appendChild(tr);
      setupRowDrag(tr);
    });

    tbody.querySelectorAll('input[type="text"]').forEach((inp) => {
      setupModalAutocomplete(inp);
    });
    tbody.querySelectorAll('input[type="checkbox"]').forEach((cb) => {
      cb.addEventListener('change', () => {
        const l = load();
        l[Number(cb.dataset.i)].active = cb.checked;
        saveMedobs(l);
      });
    });
    tbody.querySelectorAll('button[data-i]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const l = load();
        l.splice(Number(btn.dataset.i), 1);
        saveMedobs(l);
        renderModal();
      });
    });

    if (focusIndex >= 0) {
      if (focusHandle) {
        const handles = tbody.querySelectorAll('.medobs-drag-handle');
        if (handles[focusIndex]) handles[focusIndex].focus();
      } else {
        const inputs = tbody.querySelectorAll('input[type="text"]');
        if (inputs[focusIndex]) inputs[focusIndex].focus();
      }
    }
  }

  function rowsToList(tbodyEl) {
    const master = load();
    return Array.from(tbodyEl.querySelectorAll('.medobs-row')).map((row) => {
      const name = row.querySelector('input[type="text"]').value;
      const active = row.querySelector('input[type="checkbox"]').checked;
      const existing = master.find((it) => it.name === name);
      const rad = { name, active, alias: existing ? existing.alias || '' : '' };
      if (existing && Number(existing.ao3Id) > 0) rad.ao3Id = Number(existing.ao3Id);
      return rad;
    });
  }

  function saveOrderFromDom() {
    saveMedobs(rowsToList(tbody));
  }

  function saveOrderAndRerender() {
    saveOrderFromDom();
    renderModal();
  }

  let draggedRow = null;

  tbody.addEventListener('dragover', (e) => {
    e.preventDefault();
    if (!draggedRow) return;
    const targetRow = e.target.closest('.medobs-row');
    if (targetRow && targetRow !== draggedRow && targetRow.parentNode === tbody) {
      const rect = targetRow.getBoundingClientRect();
      const midY = rect.top + rect.height / 2;
      if (e.clientY < midY) {
        tbody.insertBefore(draggedRow, targetRow);
      } else {
        tbody.insertBefore(draggedRow, targetRow.nextSibling);
      }
    }
  });

  tbody.addEventListener('drop', (e) => {
    e.preventDefault();
    if (draggedRow) {
      draggedRow.classList.remove('is-dragging');
      draggedRow = null;
      saveOrderAndRerender();
    }
  });

  function setupRowDrag(row) {
    const handle = row.querySelector('.medobs-drag-handle');

    row.addEventListener('dragstart', (e) => {
      draggedRow = row;
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', '');
      requestAnimationFrame(() => row.classList.add('is-dragging'));
    });
    row.addEventListener('dragend', () => {
      row.classList.remove('is-dragging');
      draggedRow = null;
      saveOrderAndRerender();
    });

    handle.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        const prev = row.previousElementSibling;
        if (!prev) return;
        tbody.insertBefore(row, prev);
        saveOrderFromDom();
        renderModal(Array.from(tbody.children).indexOf(row), true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        const next = row.nextElementSibling;
        if (!next) return;
        tbody.insertBefore(row, next.nextSibling);
        saveOrderFromDom();
        renderModal(Array.from(tbody.children).indexOf(row), true);
      }
    });

    let isTouching = false;
    handle.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      isTouching = true;
      row.classList.add('is-touch-dragging');
    }, { passive: false });

    handle.addEventListener('touchmove', (e) => {
      if (!isTouching || e.touches.length !== 1) return;
      e.preventDefault();
      const touch = e.touches[0];
      const elUnder = document.elementFromPoint(touch.clientX, touch.clientY);
      const targetRow = elUnder ? elUnder.closest('.medobs-row') : null;
      if (targetRow && targetRow !== row && targetRow.parentNode === tbody) {
        const rect = targetRow.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (touch.clientY < midY) {
          tbody.insertBefore(row, targetRow);
        } else {
          tbody.insertBefore(row, targetRow.nextSibling);
        }
      }
    }, { passive: false });

    const finishTouch = () => {
      if (isTouching) {
        isTouching = false;
        row.classList.remove('is-touch-dragging');
        saveOrderAndRerender();
      }
    };
    handle.addEventListener('touchend', finishTouch);
    handle.addEventListener('touchcancel', finishTouch);
  }

  addRowBtn.addEventListener('click', () => {
    const l = load();
    l.push({ name: '', alias: '', active: false });
    saveMedobs(l);
    renderModal(l.length - 1);
  });

  openBtn.addEventListener('click', () => {
    renderModal();
    modal.style.display = 'flex';
    refreshMedobsFromServer().then((changed) => {
      if (changed && modal.style.display !== 'none') renderModal();
    });
  });

  closeBtn.addEventListener('click', () => {
    modal.style.display = 'none';
  });

  modal.addEventListener('click', (e) => {
    if (e.target === modal) modal.style.display = 'none';
  });

  applyAllBtn.addEventListener('click', () => {
    const list = load();
    const active = list
      .filter((m) => m.active && m.name.trim())
      .map((m) => {
        const idNum = Number(m.ao3Id) > 0 ? Number(m.ao3Id) : 0;
        if (!m.alias && !idNum) return m.name.trim();
        const obj = { name: m.name.trim() };
        if (m.alias) obj.alias = m.alias;
        if (idNum) obj.ao3Id = idNum;
        return obj;
      });
    if (active.length === 0) {
      alert(t('medobs.none_selected'));
      return;
    }

    const showUpdated = (count) => {
      if (!count) return;
      applyAllBtn.textContent = t('medobs.updated_count', { n: count });
      applyAllBtn.style.background = '#22c55e';
      setTimeout(() => {
        applyAllBtn.textContent = t('index.medobs.apply_all');
        applyAllBtn.style.background = '';
      }, 2500);
    };
    const detail = { coObservers: active, antall: null, onDone: showUpdated };
    document.dispatchEvent(new CustomEvent('obs:medobs-alle', { detail }));
    if (detail.antall) showUpdated(detail.antall);
  });

  document.addEventListener('i18n:language-changed', () => {
    if (modal.style.display !== 'none') renderModal();
  });

  document.addEventListener('medobs:restored', () => {
    if (modal.style.display !== 'none') renderModal();
  });
}
