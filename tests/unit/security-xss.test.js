import { describe, it, expect, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openShareDialog } from '../../public/js/share.js';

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

  it('brukar trygg escaping i fellestur, ao-direct, artsobservasjoner og sendt', () => {
    const root = resolve(__dirname, '../..');
    const fellestur = readFileSync(resolve(root, 'public/js/fellestur.js'), 'utf8');
    expect(fellestur).toContain('data-id="${attr(o.id)}"');
    expect(fellestur).toContain('data-slett-id="${attr(o.id)}"');

    const aoDirect = readFileSync(resolve(root, 'public/ao-direct.html'), 'utf8');
    expect(aoDirect).toContain('nameSpan.textContent = selectedArea.name');
    expect(aoDirect).not.toContain('tag.innerHTML = `<span>${selectedArea.name}');

    const aoPage = readFileSync(resolve(root, 'public/artsobservasjoner.html'), 'utf8');
    expect(aoPage).toContain('_safeHttpsUrl(rad.href)');
    expect(aoPage).toContain('data-samtale-id="${_esc(rad.samtaleId)}"');

    const sendt = readFileSync(resolve(root, 'public/sendt.html'), 'utf8');
    expect(sendt).toContain('tryggHttpsUrl(funn.url)');
    expect(sendt).toContain('CSS.escape');
    expect(sendt).not.toContain('const vit = a.scientificNameHtml ||');
  });
});
