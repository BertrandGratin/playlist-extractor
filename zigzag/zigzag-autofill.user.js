// ==UserScript==
// @name         zig-zag.fm : remplissage depuis Playlist Extractor
// @version      0.9.0
// @description  Remplit le formulaire "Add a release" depuis un lien de playlist YouTube, recherché par Playlist Extractor (lancé au besoin sous Windows). Ne publie rien.
// @match        https://zig-zag.fm/*
// @match        https://www.zig-zag.fm/*
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @connect      127.0.0.1
// ==/UserScript==
(function () {
  'use strict';

  const COUNTRIES = { US: 'United States', UK: 'United Kingdom' };
  // Formats de Playlist Extractor absents tels quels de la liste du site (la casse, elle, n'importe pas).
  const FORMATS = { '8-Track': '8-Track Cartridge', SACD: 'CD' };
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // Le texte copié par le bouton "Copy for zig-zag" de Playlist Extractor.
  function readData(text) {
    let d;
    try { d = JSON.parse(text); } catch { return null; }
    if (d?.source !== 'playlist-extractor' || !Array.isArray(d.tracks) || !Array.isArray(d.genres)) return null;
    return { ...d, country: COUNTRIES[d.country] || d.country, format: FORMATS[d.format] || d.format };
  }

  // ---------- Remplissage de la page ----------
  // Repères pris dans le code du vrai formulaire (www.zig-zag.fm, décembre 2026) :
  // champs de recherche avec aria-label "Search countries" / "Search formats" / "Search genres",
  // suggestions = boutons voisins du champ, pistes en onglets (track-row-N, bouton add-track),
  // pochette = input file qui ouvre une fenêtre de cadrage.
  const sleep = ms => new Promise(f => setTimeout(f, ms));
  const visible = el => el.getClientRects().length > 0;
  const own = el => !el.closest('#zz-panel');
  const form = () => document.querySelector('[data-testid="contribute-track-form"]') || document;

  // Passe par le setter natif pour que React voie la saisie.
  function setValue(input, value) {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }

  async function waitFor(get, ms = 8000) {
    for (let t = 0; t < ms; t += 100) { const v = get(); if (v) return v; await sleep(100); }
    return null;
  }

  const inputs = (root = form()) => [...root.querySelectorAll('input')].filter(i => own(i) && visible(i));
  const byPlaceholder = (text, root) => inputs(root).find(i => i.placeholder.startsWith(text));
  // Champ de recherche, une fois le vocabulaire chargé (il est désactivé pendant "Loading formats…").
  const searchInput = label => waitFor(() => inputs().find(i => i.getAttribute('aria-label') === label && !i.disabled));

  // Libellé d'une suggestion sans l'étiquette de source des genres ("map", "community").
  const optionText = el => [...el.childNodes]
    .filter(n => !(n.nodeType === 1 && n.matches('[data-testid="genre-source-tag"]')))
    .map(n => n.textContent).join('').trim();

  // Tape dans un champ de recherche puis clique la suggestion au libellé exact, parmi les boutons du champ.
  // Le site n'affiche que 8 suggestions ("Vinyl" passe après "CD, Vinyl"…) : pour les formats et genres,
  // Entrée choisit le libellé exact parmi toute la liste. Pas pour les pays, où Entrée accepte n'importe quel texte.
  const pressEnter = input => input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', keyCode: 13, bubbles: true, cancelable: true }));

  async function pick(label, wanted) {
    if (!wanted) return false;
    const input = await searchInput(label);
    if (!input) return false;
    input.focus();
    setValue(input, wanted);
    const useEnter = label !== 'Search countries';
    const option = await waitFor(() => {
      if (useEnter) { pressEnter(input); if (input.value === '') return 'enter'; }
      return [...input.parentElement.querySelectorAll('button')]
        .find(b => visible(b) && !b.disabled && norm(optionText(b)) === norm(wanted));
    }, 5000);
    if (option === 'enter') { await sleep(150); return true; }
    if (option) { option.click(); await sleep(150); return true; }
    // Pas de libellé exact : on note ce que le site propose pour un début du mot, pour savoir quoi faire correspondre.
    setValue(input, wanted.slice(0, 3));
    await sleep(800);
    seen[label] = [...input.parentElement.querySelectorAll('button')].filter(visible).map(optionText)
      .filter(t => t && !/^Use “/.test(t));
    setValue(input, '');
    return false;
  }
  let seen = {};

  async function fill(data, coverBlob) {
    const missing = [], check = [];
    seen = {};
    const text = (ph, value, label, root) => {
      const input = byPlaceholder(ph, root);
      if (input && value) setValue(input, value); else missing.push(label);
    };
    if (!data.year) missing.push('année');
    text('Release title', data.title, 'titre');
    if (data.year) text('Missing year', data.year, 'année');
    if (!await pick('Search countries', data.country)) missing.push(`pays (${data.country || 'inconnu'})`);
    if (!await pick('Search formats', data.format)) missing.push(`format (${data.format || 'inconnu'})`);

    let genres = 0;
    for (const g of data.genres) if (await pick('Search genres', g)) genres++;
    if (!genres) missing.push(`genres (${data.genres.join(', ') || 'aucun connu'})`);
    else if (genres < data.genres.length) check.push('genres : seuls ceux qui existent sur le site ont été ajoutés');

    // Artiste et label : on tape le nom, à vous de choisir la fiche existante ou "add as a new".
    for (const [kind, name] of [['artist', data.artist], ['label', data.label]]) {
      const input = byPlaceholder(`Search existing ${kind}s`);
      const fr = kind === 'artist' ? 'artiste' : 'label';
      if (input && name) { setValue(input, name); check.push(`${fr} : choisissez "${name}" dans la liste`); }
      else missing.push(name ? fr : `${fr} (inconnu)`);
    }

    for (let n = 0; n < data.tracks.length; n++) {
      if (n > 0) {
        const add = form().querySelector('[data-testid="add-track"]');
        if (!add) { missing.push(`pistes ${n + 1} à ${data.tracks.length} (bouton d'ajout introuvable)`); break; }
        add.click();
      }
      const row = await waitFor(() => form().querySelector(`[data-testid="track-row-${n}"]`), 3000);
      if (!row) { missing.push(`pistes ${n + 1} à ${data.tracks.length}`); break; }
      const track = data.tracks[n];
      text('Track title', track.title, `titre piste ${n + 1}`, row);
      text('https://www.youtube.com', track.video, `vidéo piste ${n + 1} (${track.title})`, row);
    }
    if (data.tracks.length) check.push('pistes : confirmez les doublons si le site en signale');
    const support = byPlaceholder('https://…', form().querySelector('[data-testid="contribute-support-section"]') || undefined);
    if (support && data.support) { setValue(support, data.support); check.push('lien de soutien : page Bandcamp trouvée, vérifiez-la'); }
    else missing.push('lien de soutien (Bandcamp, site, Discogs…)');

    // En dernier : la pochette ouvre une fenêtre de cadrage à valider.
    const fileInput = [...form().querySelectorAll('input[type="file"]')].find(own);
    if (fileInput && coverBlob) {
      const dt = new DataTransfer();
      const type = coverBlob.type || 'image/jpeg';
      dt.items.add(new File([coverBlob], `cover.${type.split('/')[1]}`, { type }));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      check.push('pochette : validez le cadrage');
    } else missing.push('pochette');
    for (const [label, opts] of Object.entries(seen))
      if (opts.length) check.push(`${label.replace('Search ', '')} proposés par le site : ${opts.join(', ')}`);
    return { missing, check };
  }

  // ---------- Depuis un lien de playlist YouTube : Playlist Extractor fait la recherche dans son propre onglet ----------
  // L'appli ouvre la playlist (on voit ses résultats), puis lui laisse les données de l'album, que l'on vient chercher ici.
  const APP = 'http://127.0.0.1:8765';
  const call = path => new Promise(ok => GM_xmlhttpRequest({
    method: 'GET', url: APP + path, responseType: 'json', timeout: 3000,
    onload: r => ok({ status: r.status, json: typeof r.response === 'string' ? JSON.parse(r.response || 'null') : r.response }),
    onerror: () => ok(null), ontimeout: () => ok(null),
  }));
  let appUp = false;  // tenu à jour à l'avance : lancer l'appli par un lien doit se faire dans le clic
  const checkApp = async () => { appUp = (await call('/api/version'))?.json?.app === 'playlist-extractor'; };
  const isWindows = /Win/.test(navigator.platform);

  // Partie synchrone (dans le clic) : ouvre l'onglet de l'appli, ou lance l'appli (Windows) par son lien.
  function openApp(url, id) {
    const q = `?${new URLSearchParams({ url, zz: id })}`;
    if (appUp) { GM_openInTab(`${APP}/${q}`, { active: false, insert: true }); return true; }
    if (!isWindows) return false;
    location.href = `playlist-extractor://open${q}`;  // le navigateur demande d'ouvrir Playlist Extractor
    return true;
  }

  async function waitForApp(id, log) {
    for (let t = 0; t < 600; t += 2) {
      const r = await call(`/api/zz/${id}`);
      if (r?.status === 200) {
        if (r.json?.error) throw new Error(`Playlist Extractor : ${r.json.error}`);
        return r.json;
      }
      log(r ? 'Playlist Extractor cherche les infos de la playlist (voir son onglet)…'
        : t < 60 ? 'Démarrage de Playlist Extractor…' : 'Playlist Extractor ne répond pas : lancez-le, puis réessayez.');
      if (!r && t >= 60) return null;
      await sleep(2000);
    }
    throw new Error('Playlist Extractor met trop de temps.');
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
    const text = input.trim();
    const isLink = /^https?:\/\/(www\.|m\.|music\.)?(youtube\.com|youtu\.be)\//.test(text);
    if (!isLink && !readData(text)) return log('Collez un lien de playlist YouTube, ou les données copiées avec "Copy for zig-zag".');
    if (!byPlaceholder('Release title')) return log('Ouvrez d\'abord le formulaire "Add a release".');
    let data = readData(text);
    if (isLink) {
      const id = (crypto.randomUUID?.() || String(Math.random()).slice(2)).replace(/[^\w-]/g, '');
      if (!openApp(text, id)) return log('Lancez Playlist Extractor sur cet ordinateur, puis réessayez.');
      const found = await waitForApp(id, log);
      if (!found) return;
      data = readData(JSON.stringify(found));
      if (!data) return log('Playlist Extractor a renvoyé des données inattendues.');
    }
    log('Remplissage…');
    const { missing, check } = await fill(data, await getCover(data.cover));
    log([check.length && `À vérifier :\n- ${check.join('\n- ')}`, missing.length && `À compléter à la main :\n- ${missing.join('\n- ')}`,
      'Rien n\'est publié. Relisez avant d\'envoyer.'].filter(Boolean).join('\n\n'));
  }

  function panel() {
    const box = document.createElement('div');
    box.id = 'zz-panel';
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;width:320px;background:#111;color:#eee;border:2px solid #ff8c00;' +
      'box-shadow:0 4px 24px rgba(0,0,0,.6);font:13px sans-serif';
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;background:#ff8c00;color:#000;padding:6px 10px;font-weight:bold">' +
      '<span>Remplir avec Playlist Extractor</span>' +
      '<button id="zz-min" title="Réduire / agrandir" style="background:none;border:0;color:#000;cursor:pointer;font:bold 18px sans-serif;line-height:1">–</button></div>' +
      '<div id="zz-body" style="padding:10px"><textarea id="zz-data" placeholder="Collez ici le lien de la playlist YouTube" rows="3" ' +
      'style="width:100%;box-sizing:border-box;background:#fff;color:#000;border:0;padding:6px;font:13px sans-serif"></textarea>' +
      '<button id="zz-go" style="width:100%;margin-top:6px;padding:8px;background:#ff8c00;color:#000;border:0;font:bold 14px sans-serif;cursor:pointer">Remplir le formulaire</button>' +
      '<div id="zz-log" style="white-space:pre-wrap;max-height:160px;overflow:auto;margin-top:8px"></div></div>';
    document.body.append(box);
    const log = m => { box.querySelector('#zz-log').textContent = m; };
    const go = box.querySelector('#zz-go');
    // Réductible, pour ne pas cacher les boutons du site ; l'état est gardé d'une page à l'autre.
    const body = box.querySelector('#zz-body'), min = box.querySelector('#zz-min');
    const setMin = m => { body.style.display = m ? 'none' : ''; min.textContent = m ? '+' : '–'; localStorage.zzMin = m ? '1' : ''; };
    setMin(localStorage.zzMin === '1');
    min.onclick = () => setMin(body.style.display !== 'none');
    // Le site est une seule page : on montre l'encart seulement quand le formulaire "Add a release" est ouvert,
    // et on le remet à zéro (ouvert, vide) à chaque nouveau formulaire.
    let shownFor = null;
    const sync = () => {
      const f = document.querySelector('[data-testid="contribute-track-form"]');
      box.style.display = f ? '' : 'none';
      if (f && f !== shownFor && !go.disabled) {
        if (shownFor) { box.querySelector('#zz-data').value = ''; log(''); setMin(false); }
        shownFor = f;
      }
    };
    sync();
    setInterval(sync, 500);
    checkApp();
    setInterval(() => { if (box.style.display !== 'none') checkApp(); }, 4000);
    go.onclick = async () => {
      go.disabled = true;
      try { await run(box.querySelector('#zz-data').value, log); }
      catch (e) { log(`Erreur : ${e.message}`); }
      go.disabled = false;
    };
  }
  panel();
})();
