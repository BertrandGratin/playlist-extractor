// End to end on fake data: app page (mocked API) -> "Copy for zig-zag" -> userscript on a MOCK of the form.
// Run: node zigzag/test.js  (needs Playwright)
const { chromium } = require('playwright');
const assert = require('assert');
const path = require('path');
const fs = require('fs');

(async () => {
  const b = await chromium.launch();
  const app = await b.newPage();
  const videos = ['Un', 'Deux', 'Trois'].map((n, i) => ({ name: n, title: 'A - ' + n, url: 'https://youtu.be/' + i, channel: 'A', tags: [], duration: 60 }));
  await app.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/') return route.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8') });
    if (url.pathname === '/api/playlist') return route.fulfill({ json: { title: 'Disque', count: 3, videos, hidden: 0, owner: 'A', description: '', thumbnails: [] } });
    if (url.pathname === '/api/enrich') {
      const t = route.request().postDataJSON().title;
      if (t === 'A - Trois') return route.fulfill({ json: { found: false } });  // unrecognised track must be kept
      return route.fulfill({ json: { found: true, track: t, album: 'Disque', album_id: 1, album_artist: 'A', cover: 'https://e-cdn.dzcdn.net/c.jpg',
        release_date: '2015-01-01', first_year: '1999', release_country: 'FR', album_formats: [{ name: 'Vinyl', editions: [], sources: ['Discogs'], count: 1 }],
        album_genres: [{ name: 'House', sources: ['Deezer'] }], genres: [], artists: [{ name: 'A', picture: '', images: [], genres: [], descriptions: [], links: {}, audiodb_genres: [] }] } });
    }
    return route.fulfill({ json: {} });
  });
  await app.goto('http://127.0.0.1:8765/');
  await app.evaluate(() => { window.copied = null; Object.defineProperty(navigator, 'clipboard', { value: { writeText: async t => { window.copied = t; } } }); });
  await app.fill('#url', 'https://www.youtube.com/playlist?list=x');
  await app.press('#url', 'Enter');
  await app.waitForFunction(() => document.getElementById('barLabel').textContent === 'All info loaded.');
  await app.click('[data-zz]');
  const copied = await app.evaluate(() => window.copied);
  const data = JSON.parse(copied);
  console.log(data);
  assert.deepStrictEqual([data.title, data.year, data.country, data.format], ['Disque', '1999', 'France', 'Vinyl']);
  assert.strictEqual(data.tracks.length, 3);
  assert.ok(data.cover.startsWith('http://127.0.0.1:8765/api/image?url='));

  const form = await b.newPage();
  await form.setContent(`
  <input placeholder="Release title"><input type="number" placeholder="Missing year">
  <input placeholder="Search countries"><button>France</button>
  <input placeholder="Search formats"><button>Vinyl</button>
  <input type="file">
  <input placeholder="Search genres"><button>House</button>
  <div id="t"><input placeholder="Track title"><input placeholder="https://www.youtube.com/watch?v=…"></div>
  <button id="add">Add track</button>
  <script>window.done=[];document.getElementById('add').onclick=()=>{const t=document.getElementById('t');
    done.push([...t.children].map(i=>i.value));[...t.children].forEach(i=>i.value='')}</script>`);
  await form.evaluate(() => { window.GM_xmlhttpRequest = o => o.onload({ status: 200, response: new Blob(['x'], { type: 'image/png' }) }); });
  await form.addScriptTag({ path: path.join(__dirname, 'zigzag-autofill.user.js') });
  await form.fill('#zz-data', copied);
  await form.click('#zz-go');
  await form.waitForFunction(() => !document.getElementById('zz-go').disabled);
  const r = await form.evaluate(() => ({ values: [...document.querySelectorAll('input:not([type=file])')].map(i => i.value),
    file: document.querySelector('input[type=file]').files[0]?.name, done: window.done, log: document.getElementById('zz-log').textContent }));
  console.log(r);
  assert.deepStrictEqual(r.values.slice(0, 2), ['Disque', '1999']);
  assert.strictEqual(r.file, 'cover.png');
  assert.deepStrictEqual([...r.done, r.values.slice(-2)], videos.map(v => [v.name, v.url]));
  assert.match(r.log, /Tout est rempli/);
  console.log('OK');
  await b.close();
})().catch(e => { console.error(e); process.exit(1); });
