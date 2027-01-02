// End to end on fake data: app page (mocked API) -> "Copy for zig-zag" -> userscript on mock-form.html,
// a mock that mirrors the real form's DOM (see the comment at its top).
// Run: node zigzag/test.js  (needs Playwright)
const { chromium } = require('playwright');
const assert = require('assert');
const path = require('path');
const fs = require('fs');

(async () => {
  const b = await chromium.launch();
  const app = await b.newPage();
  const videos = ['Un', 'Deux', 'Trois'].map((n, i) => ({ name: n, title: 'A - ' + n, url: 'https://youtu.be/' + i, channel: 'A', tags: [], duration: 60 }));
  videos[1].name = 'Deux (ft. B)';  // the YouTube title's own feat. part gets replaced by the track's artists
  const expected = [['Un', 'https://youtu.be/0'], ['Deux (feat. Bé & C)', 'https://youtu.be/1'], ['Trois', 'https://youtu.be/2']];
  const artist = name => ({ name, picture: '', images: [], genres: [], descriptions: [], links: {}, audiodb_genres: [] });
  const zzPosts = [];
  const routes = route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8') });
    if (url.pathname === '/api/playlist') return route.fulfill({ json: { title: 'Disque', count: 3, videos, hidden: 0, owner: 'A', description: '', thumbnails: [] } });
    if (url.pathname === '/api/enrich') {
      const t = route.request().postDataJSON().title;
      if (t === 'A - Trois') return route.fulfill({ json: { found: false } });  // unrecognised track must be kept
      return route.fulfill({ json: { found: true, track: t, album: 'Disque', album_id: 1, album_artist: 'A', cover: 'https://e-cdn.dzcdn.net/c.jpg',
        release_date: '2015-01-01', first_year: '1999', release_country: 'FR', album_formats: [{ name: 'Vinyl', editions: [], sources: ['Discogs'], count: 1 }],
        album_genres: [{ name: 'House', sources: ['Deezer'] }], genres: [], ai_facts: { year: '', country: 'France', label: '', sure: true, sources: [{ title: 'discogs.com', url: 'https://example.com/x' }] }, artists: t === 'A - Deux' ? [artist('A'), artist('Bé'), artist('C')] : [artist('A')] } });
    }
    if (url.pathname.startsWith('/api/zz/')) { zzPosts.push([url.pathname, route.request().postDataJSON()]); return route.fulfill({ json: { ok: true } }); }
    return route.fulfill({ json: {} });
  };
  await app.route('**/*', routes);
  await app.goto('http://127.0.0.1:8765/');
  await app.evaluate(() => { window.copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.copied = t; } } }); });
  await app.fill('#url', 'https://www.youtube.com/playlist?list=x');
  await app.press('#url', 'Enter');
  await app.waitForFunction(() => document.getElementById('barLabel').textContent === 'All info loaded.');
  assert.match(await app.textContent('.alb-sub'), /First release: 1999, France/);
  assert.strictEqual(await app.locator('.alb-sub .conf.ai').count(), 1);  // AI mark with its pages
  // Setup guide: not detected, then detected once the userscript runs on the app page.
  await app.click('#zzSetupBtn');
  assert.match(await app.textContent('#zzStatus'), /Not detected yet/);
  assert.match(await app.getAttribute('#zzTmLink', 'href'), /chromewebstore|tampermonkey/);
  await app.click('#zzClose');
  await app.evaluate(() => { window.GM_info = { script: { version: '9.9.9' } }; });
  await app.addScriptTag({ path: path.join(__dirname, 'zigzag-autofill.user.js') });
  assert.strictEqual(await app.locator('#zz-panel').count(), 0);  // no panel on the app's own page
  await app.click('#zzSetupBtn');
  assert.match(await app.textContent('#zzStatus'), /Ready: the zig-zag.fm script 9\.9\.9/);
  await app.click('#zzClose');
  await app.evaluate(() => { delete window.GM_info; });
  await app.click('[data-zz]');
  const copied = await app.evaluate(() => window.copied);
  const data = JSON.parse(copied);
  console.log(data);
  assert.deepStrictEqual([data.title, data.year, data.country, data.format], ['Disque', '1999', 'France', 'Vinyl']);
  assert.strictEqual(data.tracks.length, 3);
  assert.ok(data.cover.startsWith('http://127.0.0.1:8765/api/image?url='));

  const form = await b.newPage();
  await form.goto('file://' + path.join(__dirname, 'mock-form.html'));
  await form.evaluate(() => { const f = document.querySelector('[data-testid="contribute-track-form"]'); window.formEl = f; f.remove(); });
  await form.evaluate(() => { window.GM_xmlhttpRequest = o => o.onload({ status: 200, response: new Blob(['x'], { type: 'image/png' }) }); });
  await form.addScriptTag({ path: path.join(__dirname, 'zigzag-autofill.user.js') });
  assert.strictEqual(await form.isVisible('#zz-panel'), false);  // hidden away from the form
  await form.evaluate(() => document.body.append(window.formEl));
  await form.waitForSelector('#zz-panel', { state: 'visible' });
  await form.fill('#zz-data', copied);
  await form.click('#zz-go');
  await form.waitForFunction(() => !document.getElementById('zz-go').disabled);
  const r = await form.evaluate(() => ({ title: document.querySelector('[placeholder="Release title"]').value,
    year: document.querySelector('[placeholder="Missing year"]').value, artist: document.querySelector('[placeholder^="Search existing artists"]').value,
    state: window.state, log: document.getElementById('zz-log').textContent }));
  console.log(JSON.stringify(r, null, 1));
  assert.deepStrictEqual([r.title, r.year, r.artist], ['Disque', '1999', 'A']);
  assert.deepStrictEqual([r.state.country, r.state.format, r.state.genre], [['France'], ['Vinyl'], ['House']]);
  assert.strictEqual(r.state.cover, 'cover.png');
  assert.deepStrictEqual(r.state.tracks.map(t => [t.name, t.video]), expected);
  assert.match(r.log, /confirm the framing/);
  assert.match(r.log, /label \(unknown\)/);
  assert.doesNotMatch(r.log, /^- (title|year|country|format|genres \(|cover$)/m);
  assert.match(r.log, /support link \(Bandcamp/);

  // A new "Add a release" form gets a fresh panel (empty, unfolded).
  await form.evaluate(() => { const f = document.querySelector('[data-testid="contribute-track-form"]'); f.replaceWith(f.cloneNode(true)); });
  await form.waitForFunction(() => document.getElementById('zz-data').value === '' && document.getElementById('zz-log').textContent === '');
  assert.ok(await form.isVisible('#zz-go'));

  // From a playlist link. 1) The app page, opened as /?url=…&zz=<id>, extracts the playlist and hands the album to the app.
  const app2 = await b.newPage();
  await app2.route('**/*', routes);
  await app2.goto('http://127.0.0.1:8765/?url=' + encodeURIComponent('https://www.youtube.com/playlist?list=x') + '&zz=abcdef12');
  await app2.waitForFunction(() => /sent to zig-zag/.test(document.getElementById('barLabel').textContent));
  assert.strictEqual(new URL(app2.url()).search, '');  // link params dropped from the address bar
  assert.strictEqual(zzPosts.length, 1);
  assert.strictEqual(zzPosts[0][0], '/api/zz/abcdef12');
  const handed = zzPosts[0][1];
  assert.deepStrictEqual([handed.title, handed.year, handed.country, handed.tracks.length], ['Disque', '1999', 'France', 3]);

  // 2) The userscript opens that tab (app already running), waits for the album, then fills the form.
  await form.reload();
  await form.evaluate(json => {
    let polls = 0;
    window.opened = [];
    window.GM_openInTab = url => window.opened.push(url);
    window.GM_xmlhttpRequest = o => setTimeout(() => {
      const path = new URL(o.url).pathname;
      if (path === '/api/version') return o.onload({ status: 200, response: { app: 'playlist-extractor' } });
      if (path.startsWith('/api/zz/')) return ++polls < 2 ? o.onload({ status: 202, response: { pending: true } }) : o.onload({ status: 200, response: JSON.parse(json) });
      if (path === '/api/image') return o.onload({ status: 200, response: new Blob(['x'], { type: 'image/jpeg' }) });
      o.onerror();
    }, 20);
  }, JSON.stringify({ ...handed, label: 'Lbl', support: 'https://a.bandcamp.com/album/disque' }));
  await form.addScriptTag({ path: path.join(__dirname, 'zigzag-autofill.user.js') });
  await form.waitForTimeout(300);  // the script checks that the app is running
  await form.fill('#zz-data', 'https://www.youtube.com/playlist?list=x');
  await form.click('#zz-go');
  await form.waitForFunction(() => !document.getElementById('zz-go').disabled, null, { timeout: 15000 });
  const opened = await form.evaluate(() => window.opened);
  assert.strictEqual(opened.length, 1);
  assert.match(opened[0], /^http:\/\/127\.0\.0\.1:8765\/\?url=https%3A%2F%2Fwww\.youtube\.com%2Fplaylist%3Flist%3Dx&zz=[\w-]+$/);
  const r2 = await form.evaluate(() => ({ title: document.querySelector('[placeholder="Release title"]').value,
    year: document.querySelector('[placeholder="Missing year"]').value, label: document.querySelector('[placeholder^="Search existing labels"]').value,
    support: document.querySelector('[placeholder="https://…"]').value, state: window.state, log: document.getElementById('zz-log').textContent }));
  console.log(JSON.stringify(r2, null, 1));
  assert.deepStrictEqual([r2.title, r2.year, r2.label, r2.support], ['Disque', '1999', 'Lbl', 'https://a.bandcamp.com/album/disque']);
  assert.deepStrictEqual([r2.state.country, r2.state.format, r2.state.genre, r2.state.cover], [['France'], ['Vinyl'], ['House'], 'cover.jpeg']);
  assert.match(r2.log, /cover: confirm/);
  assert.deepStrictEqual(r2.state.tracks.map(t => [t.name, t.video]), expected);
  // 3) "Modify release" on a release already in the catalogue: nothing unless the box is ticked, then tracks only.
  await form.goto('file://' + path.join(__dirname, 'mock-form.html') + '?edit');
  await form.evaluate(() => { window.GM_xmlhttpRequest = o => o.onerror(); window.GM_openInTab = () => {}; });
  await form.addScriptTag({ path: path.join(__dirname, 'zigzag-autofill.user.js') });
  await form.waitForSelector('#zz-edit', { state: 'visible' });
  assert.strictEqual(await form.isChecked('#zz-tracks'), false);
  await form.fill('#zz-data', copied);
  await form.click('#zz-go');
  await form.waitForFunction(() => /already in the catalogue/.test(document.getElementById('zz-log').textContent));
  assert.strictEqual(await form.evaluate(() => window.state.tracks.length), 2);
  await form.check('#zz-tracks');
  await form.click('#zz-go');
  await form.waitForFunction(() => /tracks: \d+ added/.test(document.getElementById('zz-log').textContent));
  const r3 = await form.evaluate(() => ({ state: window.state, title: document.querySelector('[placeholder="Release title"]').value, log: document.getElementById('zz-log').textContent }));
  console.log(JSON.stringify(r3.state.tracks), r3.log);
  assert.deepStrictEqual(r3.state.tracks.map(t => [t.name, t.video]), [['Un', 'https://youtu.be/0'], ['Deux', 'https://youtu.be/1'], ['Trois', 'https://youtu.be/2']]);  // existing "Deux" kept, matched without its feat.
  assert.strictEqual(r3.title, '');  // release details untouched
  assert.deepStrictEqual([r3.state.country, r3.state.genre, r3.state.cover], [[], [], undefined]);
  assert.match(r3.log, /1 added, 1 video link filled, 1 already/);
  console.log('OK');
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
