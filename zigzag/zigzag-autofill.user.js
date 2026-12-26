// ==UserScript==
// @name         zig-zag.fm : remplissage depuis Playlist Extractor
// @version      0.3.0
// @description  Remplit le formulaire "Add a release" depuis Playlist Extractor. Ne publie rien.
// @match        https://zig-zag.fm/*
// @match        https://www.zig-zag.fm/*
// @grant        GM_xmlhttpRequest
// @connect      127.0.0.1
// ==/UserScript==
(function () {
  'use strict';

  const COUNTRIES = { US: 'United States', UK: 'United Kingdom' };
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // Le texte copié par le bouton "Copy for zig-zag" de Playlist Extractor.
  function readData(text) {
    let d;
    try { d = JSON.parse(text); } catch { return null; }
    if (d?.source !== 'playlist-extractor' || !Array.isArray(d.tracks) || !Array.isArray(d.genres)) return null;
    return { ...d, country: COUNTRIES[d.country] || d.country };
  }

  // ---------- Remplissage de la page ----------
  const sleep = ms => new Promise(f => setTimeout(f, ms));
  const visible = el => el.getClientRects().length > 0;
  const own = el => !el.closest('#zz-panel');

  // Passe par le setter natif pour que React/Vue voient la saisie.
  function setValue(input, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, value);
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  const byPlaceholder = text => [...document.querySelectorAll('input')]
    .find(i => own(i) && visible(i) && i.placeholder.startsWith(text));

  const findClickable = test => [...document.querySelectorAll('button, [role="option"], [role="button"], li')]
    .find(el => own(el) && visible(el) && test(el.textContent.trim()));

  // Tape dans un champ de recherche puis clique la suggestion au libellé exact.
  async function pick(placeholder, wanted) {
    const input = byPlaceholder(placeholder);
    if (!input || !wanted) return false;
    input.focus();
    setValue(input, wanted);
    for (let i = 0; i < 20; i++) {
      await sleep(100);
      const option = findClickable(t => norm(t) === norm(wanted));
      if (option) { option.click(); await sleep(100); return true; }
    }
    setValue(input, '');
    return false;
  }

  async function fill(data, coverBlob) {
    const missing = [];
    const text = (ph, value, label) => {
      const input = byPlaceholder(ph);
      if (input && value) setValue(input, value); else missing.push(label);
    };
    text('Release title', data.title, 'titre');
    text('Missing year', data.year, 'année');
    if (!await pick('Search countries', data.country)) missing.push(`pays (${data.country || 'inconnu'})`);
    if (!await pick('Search formats', data.format)) missing.push(`format (${data.format || 'inconnu'})`);

    const fileInput = [...document.querySelectorAll('input[type="file"]')].find(own);
    if (fileInput && coverBlob) {
      const dt = new DataTransfer();
      const type = coverBlob.type || 'image/jpeg';
      dt.items.add(new File([coverBlob], `cover.${type.split('/')[1]}`, { type }));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
    } else missing.push('pochette');

    let genres = 0;
    for (const g of data.genres) if (await pick('Search genres', g)) genres++;
    if (!genres) missing.push(`genres (${data.genres.join(', ')})`);

    for (let n = 0; n < data.tracks.length; n++) {
      if (n > 0) {
        const add = findClickable(t => /^\+?\s*add( a| another)? track/i.test(t));
        if (!add) { missing.push(`pistes ${n + 1} à ${data.tracks.length} (bouton d'ajout introuvable)`); break; }
        add.click();
        await sleep(200);
      }
      const track = data.tracks[n];
      text('Track title', track.title, `titre piste ${n + 1}`);
      text('https://www.youtube.com', track.video, `vidéo piste ${n + 1} (${track.title})`);
    }
    return missing;
  }

  // ---------- Pochette et panneau ----------
  function getCover(url) {
    if (!/^http:\/\/127\.0\.0\.1:\d+\//.test(url)) return Promise.resolve(null);
    return new Promise(ok => GM_xmlhttpRequest({
      method: 'GET', url, responseType: 'blob',
      onload: r => ok(r.status === 200 ? r.response : null), onerror: () => ok(null),
    }));
  }

  async function run(input, log) {
    const data = readData(input);
    if (!data) return log('Collez les données copiées avec "Copy for zig-zag".');
    if (!byPlaceholder('Release title')) return log('Ouvrez d\'abord le formulaire "Add a release".');
    log('Remplissage…');
    const missing = await fill(data, await getCover(data.cover));
    log(missing.length ? `À compléter à la main :\n- ${missing.join('\n- ')}` : 'Tout est rempli. Vérifiez avant de publier.');
  }

  function panel() {
    const box = document.createElement('div');
    box.id = 'zz-panel';
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;width:300px;padding:12px;background:#222;color:#eee;border:1px solid #a60;font:13px sans-serif';
    box.innerHTML = '<textarea id="zz-data" placeholder="Collez ici (Copy for zig-zag)" rows="3" style="width:100%;box-sizing:border-box"></textarea>' +
      '<button id="zz-go">Remplir</button><div id="zz-log" style="white-space:pre-wrap;max-height:200px;overflow:auto"></div>';
    document.body.append(box);
    const log = m => { box.querySelector('#zz-log').textContent = m; };
    const go = box.querySelector('#zz-go');
    go.onclick = async () => {
      go.disabled = true;
      try { await run(box.querySelector('#zz-data').value, log); }
      catch (e) { log(`Erreur : ${e.message}`); }
      go.disabled = false;
    };
  }
  panel();
})();
