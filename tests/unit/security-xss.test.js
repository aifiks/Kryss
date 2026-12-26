import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openShareDialog } from '../../public/js/share.js';
import { buildObservationRow } from '../../public/js/obs-rad.js';

describe('Frontend XSS-vern og sikkerheit', () => {
  beforeEach(() => {
    document.body.innerHTML = '';
    localStorage.clear();
  });

  it('escaper artsnamn, stadnamn, namn og avviser farleg photo-URL i delingsdialogen', () => {
    localStorage.setItem('shareDisplayName_v1', '" onfocus="alert(9)');
    openShareDialog([
      {
        species: { taxonName: '<img src=x onerror=alert(1)>' },
        count: '1<script>alert(2)</script>',
        placeName: '<svg onload=alert(3)>',
        timestamp: '2026-12-12T10:15:00',
        photo: 'javascript:alert(4)',
      },
    ]);

    const box = document.getElementById('share-modal');
    expect(box).not.toBeNull();
    expect(box.querySelector('img')).toBeNull();
    expect(box.querySelector('svg')).toBeNull();
    expect(box.querySelector('script')).toBeNull();
    expect(box.textContent).toContain('<img src=x onerror=alert(1)>');
    expect(box.textContent).toContain('<svg onload=alert(3)>');
    const nameInput = box.querySelector('#share-name');
    expect(nameInput.value).toBe('" onfocus="alert(9)');
  });

  it('beheld trygg data:image/-URL i delingsdialogen', () => {
    const safeImg = 'data:image/jpeg;base64,/9j/4AAQSkZJRg==';
    openShareDialog([
      {
        species: { taxonName: 'Tjeld' },
        count: 1,
        placeName: 'Revtangen',
        timestamp: '2026-12-12T10:15:00',
        photo: safeImg,
      },
    ]);
    const img = document.querySelector('#share-modal img');
    expect(img).not.toBeNull();
    expect(img.getAttribute('src')).toBe(safeImg);
  });

  it('brukar DOM-trygg escaping i obs-rad, fellestur, artsobservasjoner og sendt', () => {
    const root = resolve(__dirname, '../..');
    const fellestur = readFileSync(resolve(root, 'public/js/fellestur.js'), 'utf8');
    expect(fellestur).toContain("import { buildObservationRow } from './obs-rad.js';");

    const row = buildObservationRow(
      {
        id: 'id" onclick="alert(1)',
        species: { taxonName: '<img src=x onerror=alert(2)>' },
        count: 1,
        activity: '<script>alert(3)</script>',
        placeName: '<img src=y onerror=alert(4)>',
        registrert_av: '<b>brukar</b>',
      },
      {
        showDetailMeta: true,
        detailPlaceName: '<img src=y onerror=alert(4)>',
        detailTimeText: '10:00',
        detailReporter: '<b>brukar</b>',
        onEdit: () => {},
        onDelete: () => {},
      },
    );
    expect(row.querySelector('img')).toBeNull();
    expect(row.querySelector('script')).toBeNull();
    expect(row.querySelector('b')).toBeNull();
    expect(row.textContent).toContain('<img src=x onerror=alert(2)>');
    expect(row.textContent).toContain('<script>alert(3)</script>');
    expect(row.dataset.id).toBe('id" onclick="alert(1)');

    const aoPage = readFileSync(resolve(root, 'public/artsobservasjoner.html'), 'utf8');
    expect(aoPage).toContain('_safeHttpsUrl(rad.href)');
    expect(aoPage).toContain('data-samtale-id="${_esc(rad.samtaleId)}"');

    const sendt = readFileSync(resolve(root, 'public/sendt.html'), 'utf8');
    expect(sendt).toContain('tryggHttpsUrl(funn.url)');
    expect(sendt).toContain('CSS.escape');
    expect(sendt).not.toContain('const vit = a.scientificNameHtml ||');
  });
});
