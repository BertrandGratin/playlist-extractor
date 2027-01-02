// ==UserScript==
// @name         zig-zag.fm : remplissage depuis Playlist Extractor
// @version      1.3.0
// @description  Fills the "Add a release" form from a YouTube playlist link, looked up by Playlist Extractor (started if needed on Windows). Never submits.
// @match        https://zig-zag.fm/*
// @match        https://www.zig-zag.fm/*
// @match        http://127.0.0.1/*
// @grant        GM_xmlhttpRequest
// @grant        GM_openInTab
// @connect      127.0.0.1
// ==/UserScript==
(function () {
  'use strict';
  // On Playlist Extractor's own page, only say that the script is installed (its setup guide shows it).
  if (location.hostname === '127.0.0.1') {
    document.documentElement.dataset.zzScript = typeof GM_info === 'object' ? GM_info.script.version : 'yes';
    return;
  }

  const COUNTRIES = { US: 'United States', UK: 'United Kingdom' };
  // Playlist Extractor formats the site lists under another name (case doesn't matter).
  const FORMATS = { '8-Track': '8-Track Cartridge', SACD: 'CD' };
  const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

  // The text copied by Playlist Extractor's "Copy for zig-zag" button.
  function readData(text) {
    let d;
    try { d = JSON.parse(text); } catch { return null; }
    if (d?.source !== 'playlist-extractor' || !Array.isArray(d.tracks) || !Array.isArray(d.genres)) return null;
    return { ...d, country: COUNTRIES[d.country] || d.country, format: FORMATS[d.format] || d.format };
  }

  // ---------- Filling the page ----------
  // Landmarks taken from the real form's code (www.zig-zag.fm, December 2026):
  // search fields with aria-label "Search countries" / "Search formats" / "Search genres",
  // suggestions = buttons next to the field, tracks as tabs (track-row-N, add-track button),
  // cover = file input that opens a crop window.
  const sleep = ms => new Promise(f => setTimeout(f, ms));
  const visible = el => el.getClientRects().length > 0;
  const own = el => !el.closest('#zz-panel');
  const form = () => document.querySelector('[data-testid="contribute-track-form"]') || document;

  // Goes through the native setter so that React sees the input.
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
  // Search field, once its vocabulary has loaded (it is disabled during "Loading formats…").
  const searchInput = label => waitFor(() => inputs().find(i => i.getAttribute('aria-label') === label && !i.disabled));

  // A suggestion's label without the genres' source tag ("map", "community").
  const optionText = el => [...el.childNodes]
    .filter(n => !(n.nodeType === 1 && n.matches('[data-testid="genre-source-tag"]')))
    .map(n => n.textContent).join('').trim();

  // Types into a search field, then clicks the suggestion with the exact label among that field's buttons.
  // The site shows only 8 suggestions ("Vinyl" comes after "CD, Vinyl"…): for formats and genres,
  // Enter picks the exact label from the whole list. Not for countries, where Enter accepts any text.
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
    // No exact label: note what the site suggests for the start of the word, to know what to map it to.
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
    if (!data.year) missing.push('year');
    text('Release title', data.title, 'title');
    if (data.year) text('Missing year', data.year, 'year');
    if (!await pick('Search countries', data.country)) missing.push(`country (${data.country || 'unknown'})`);
    if (!await pick('Search formats', data.format)) missing.push(`format (${data.format || 'unknown'})`);

    let genres = 0;
    for (const g of data.genres) if (await pick('Search genres', g)) genres++;
    if (!genres) missing.push(`genres (${data.genres.join(', ') || 'none known'})`);
    else if (genres < data.genres.length) check.push('genres: only those that exist on the site were added');

    // Artist and label: the name is typed, you pick the existing entry or "add as a new".
    for (const [kind, name] of [['artist', data.artist], ['label', data.label]]) {
      const input = byPlaceholder(`Search existing ${kind}s`);
      const fr = kind;
      if (input && name) { setValue(input, name); check.push(`${fr}: pick "${name}" in the list`); }
      else missing.push(name ? fr : `${fr} (unknown)`);
    }

    for (let n = 0; n < data.tracks.length; n++) {
      if (n > 0) {
        const add = form().querySelector('[data-testid="add-track"]');
        if (!add) { missing.push(`tracks ${n + 1} to ${data.tracks.length} (add button not found)`); break; }
        add.click();
      }
      const row = await waitFor(() => form().querySelector(`[data-testid="track-row-${n}"]`), 3000);
      if (!row) { missing.push(`tracks ${n + 1} to ${data.tracks.length}`); break; }
      const track = data.tracks[n];
      text('Track title', track.title, `track ${n + 1} title`, row);
      text('https://www.youtube.com', track.video, `track ${n + 1} video (${track.title})`, row);
    }
    if (data.tracks.length) check.push('tracks: confirm duplicates if the site flags any');
    const support = byPlaceholder('https://…', form().querySelector('[data-testid="contribute-support-section"]') || undefined);
    if (support && data.support) { setValue(support, data.support); check.push('support link: Bandcamp page found, check it'); }
    else missing.push('support link (Bandcamp, website, Discogs…)');

    // Last: the cover opens a crop window to confirm.
    const fileInput = [...form().querySelectorAll('input[type="file"]')].find(own);
    if (fileInput && coverBlob) {
      const dt = new DataTransfer();
      const type = coverBlob.type || 'image/jpeg';
      dt.items.add(new File([coverBlob], `cover.${type.split('/')[1]}`, { type }));
      fileInput.files = dt.files;
      fileInput.dispatchEvent(new Event('change', { bubbles: true }));
      check.push('cover: confirm the framing');
    } else missing.push('cover');
    for (const [label, opts] of Object.entries(seen))
      if (opts.length) check.push(`${label.replace('Search ', '')} the site suggests: ${opts.join(', ')}`);
    return { missing, check };
  }

  // ---------- Editing a release already in the catalogue ("Modify release") ----------
  // Only the tracks, and only when the box is ticked: adds the playlist's tracks the release doesn't have yet and
  // fills empty video links. Release details and existing tracks are never changed.
  const isEditing = () => !!document.querySelector('[data-testid="modify-release-note"]');
  // Titles compared without their "(feat. …)" part, which the release may write differently.
  const baseTitle = t => norm(String(t || '').replace(/\s*[(\[]\s*(?:feat\.?|ft\.?|featuring|with)\s+[^)\]]*[)\]]|\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, ''));
  const videoId = u => (String(u || '').match(/(?:[?&]v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/) || [])[1] || '';

  async function openTrack(i) {
    form().querySelector(`[data-testid="track-tab-${i}"]`)?.click();
    return waitFor(() => form().querySelector(`[data-testid="track-row-${i}"]`), 3000);
  }

  async function fillExistingTracks(data) {
    const missing = [], check = [], existing = [];
    const count = form().querySelectorAll('[data-testid^="track-tab-"]:not([data-testid^="track-tab-grip"])').length || 1;
    for (let i = 0; i < count; i++) {
      const row = await openTrack(i);
      if (row) existing.push({ i, title: byPlaceholder('Track title', row)?.value || '', video: byPlaceholder('https://www.youtube.com', row)?.value || '' });
    }
    let added = 0, linked = 0, already = 0, n = existing.length;
    for (const t of data.tracks) {
      const same = existing.find(e => (videoId(e.video) && videoId(e.video) === videoId(t.video)) || (e.title && baseTitle(e.title) === baseTitle(t.title)));
      if (same) {
        if (same.video.trim() || !t.video) { already++; continue; }
        const row = await openTrack(same.i);
        const input = row && byPlaceholder('https://www.youtube.com', row);
        if (input) { setValue(input, t.video); same.video = t.video; linked++; } else missing.push(`video link of "${same.title}"`);
        continue;
      }
      const add = form().querySelector('[data-testid="add-track"]');
      if (!add) { missing.push(`"${t.title}" and the next tracks (add button not found)`); break; }
      add.click();
      const row = await waitFor(() => form().querySelector(`[data-testid="track-row-${n}"]`), 3000);
      if (!row) { missing.push(`"${t.title}" and the next tracks`); break; }
      byPlaceholder('Track title', row) ? setValue(byPlaceholder('Track title', row), t.title) : missing.push(`title of "${t.title}"`);
      byPlaceholder('https://www.youtube.com', row) ? setValue(byPlaceholder('https://www.youtube.com', row), t.video) : missing.push(`video of "${t.title}"`);
      existing.push({ i: n, title: t.title, video: t.video });
      n++; added++;
    }
    check.push(`tracks: ${added} added, ${linked} video link${linked === 1 ? '' : 's'} filled, ${already} already in the release`);
    if (added) check.push('tracks: confirm duplicates if the site flags any');
    return { missing, check };
  }

  // ---------- From a YouTube playlist link: Playlist Extractor does the lookup in its own tab ----------
  // The app opens the playlist (its results show there), then leaves the album's data with the app, collected here.
  const APP = 'http://127.0.0.1:8765';
  const call = path => new Promise(ok => GM_xmlhttpRequest({
    method: 'GET', url: APP + path, responseType: 'json', timeout: 3000,
    onload: r => ok({ status: r.status, json: typeof r.response === 'string' ? JSON.parse(r.response || 'null') : r.response }),
    onerror: () => ok(null), ontimeout: () => ok(null),
  }));
  let appUp = false;  // kept up to date beforehand: starting the app by a link must happen within the click
  const checkApp = async () => { appUp = (await call('/api/version'))?.json?.app === 'playlist-extractor'; };
  const isWindows = /Win/.test(navigator.platform);

  // Synchronous part (within the click): opens the app's tab, or starts the app (Windows) by its link.
  function openApp(url, id) {
    const q = `?${new URLSearchParams({ url, zz: id })}`;
    if (appUp) { GM_openInTab(`${APP}/${q}`, { active: false, insert: true }); return true; }
    if (!isWindows) return false;
    location.href = `playlist-extractor://open${q}`;  // the browser asks before opening Playlist Extractor
    return true;
  }

  async function waitForApp(id, log) {
    for (let t = 0; t < 600; t += 2) {
      const r = await call(`/api/zz/${id}`);
      if (r?.status === 200) {
        if (r.json?.error) throw new Error(`Playlist Extractor : ${r.json.error}`);
        return r.json;
      }
      log(r ? 'Playlist Extractor is looking up the playlist (see its tab)…'
        : t < 60 ? 'Starting Playlist Extractor…' : 'Playlist Extractor isn\'t answering: start it, then try again.');
      if (!r && t >= 60) return null;
      await sleep(2000);
    }
    throw new Error('Playlist Extractor is taking too long.');
  }

  // ---------- Cover and panel ----------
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
    if (!isLink && !readData(text)) return log('Paste a YouTube playlist link, or the data copied with "Copy for zig-zag".');
    if (!byPlaceholder('Release title')) return log('Open the "Add a release" form first.');
    const editing = isEditing();
    if (editing && !document.getElementById('zz-tracks')?.checked)
      return log('This release is already in the catalogue: tick "Add the playlist\'s tracks" to fill its tracks. Its details are left as they are.');
    let data = readData(text);
    if (isLink) {
      const id = (crypto.randomUUID?.() || String(Math.random()).slice(2)).replace(/[^\w-]/g, '');
      if (!openApp(text, id)) return log('Start Playlist Extractor on this computer, then try again.');
      const found = await waitForApp(id, log);
      if (!found) return;
      data = readData(JSON.stringify(found));
      if (!data) return log('Playlist Extractor sent back unexpected data.');
    }
    log('Filling…');
    const { missing, check } = editing ? await fillExistingTracks(data) : await fill(data, await getCover(data.cover));
    log([check.length && `To check:\n- ${check.join('\n- ')}`, missing.length && `To fill in by hand:\n- ${missing.join('\n- ')}`,
      'Nothing is submitted. Review before sending.'].filter(Boolean).join('\n\n'));
  }

  function panel() {
    const box = document.createElement('div');
    box.id = 'zz-panel';
    box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:99999;width:320px;background:#111;color:#eee;border:2px solid #ff8c00;' +
      'box-shadow:0 4px 24px rgba(0,0,0,.6);font:13px sans-serif';
    box.innerHTML = '<div style="display:flex;justify-content:space-between;align-items:center;background:#ff8c00;color:#000;padding:6px 10px;font-weight:bold">' +
      '<span>Fill with Playlist Extractor</span>' +
      '<button id="zz-min" title="Fold / unfold" style="background:none;border:0;color:#000;cursor:pointer;font:bold 18px sans-serif;line-height:1">–</button></div>' +
      '<div id="zz-body" style="padding:10px"><textarea id="zz-data" placeholder="Paste the YouTube playlist link here" rows="3" ' +
      'style="width:100%;box-sizing:border-box;background:#fff;color:#000;border:0;padding:6px;font:13px sans-serif"></textarea>' +
      '<label id="zz-edit" style="display:none;margin-top:6px;cursor:pointer"><input type="checkbox" id="zz-tracks"> Add the playlist\'s tracks to this existing release</label>' +
      '<button id="zz-go" style="width:100%;margin-top:6px;padding:8px;background:#ff8c00;color:#000;border:0;font:bold 14px sans-serif;cursor:pointer">Fill the form</button>' +
      '<div id="zz-log" style="white-space:pre-wrap;max-height:160px;overflow:auto;margin-top:8px"></div></div>';
    document.body.append(box);
    const log = m => { box.querySelector('#zz-log').textContent = m; };
    const go = box.querySelector('#zz-go');
    // Can be folded so as not to hide the site's buttons; the state is kept from page to page.
    const body = box.querySelector('#zz-body'), min = box.querySelector('#zz-min');
    const setMin = m => { body.style.display = m ? 'none' : ''; min.textContent = m ? '+' : '–'; localStorage.zzMin = m ? '1' : ''; };
    setMin(localStorage.zzMin === '1');
    min.onclick = () => setMin(body.style.display !== 'none');
    // The site is a single page: the panel shows only while the "Add a release" form is open,
    // and is reset (unfolded, empty) for each new form.
    let shownFor = null;
    const sync = () => {
      const f = document.querySelector('[data-testid="contribute-track-form"]');
      box.style.display = f ? '' : 'none';
      box.querySelector('#zz-edit').style.display = f && isEditing() ? 'block' : 'none';
      if (f && f !== shownFor && !go.disabled) {
        if (shownFor) { box.querySelector('#zz-data').value = ''; log(''); setMin(false); }
        box.querySelector('#zz-tracks').checked = false;  // off for each new form: ticked on purpose only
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
      catch (e) { log(`Error: ${e.message}`); }
      go.disabled = false;
    };
  }
  panel();
})();
