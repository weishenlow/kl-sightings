// End-to-end checks of the main rules. Run with: npm test
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'kls-'));
process.env.ADMIN_PHONES = '0100000000';
process.env.DAILY_POST_LIMIT = '2';
const app = require('../src/server');

let server; let base;
before(async () => {
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const form = (o) => new URLSearchParams(o);
async function login(phone) {
  const r1 = await fetch(base + '/login', { method: 'POST', body: form({ phone }) });
  const code = (await r1.text()).match(/Your code is <strong>(\d{6})/)[1];
  const r2 = await fetch(base + '/login/verify', { method: 'POST', body: form({ phone, code }), redirect: 'manual' });
  assert.equal(r2.status, 302);
  return r2.headers.get('set-cookie').match(/sid=[^;]+/)[0];
}
const get = (url, cookie) => fetch(base + url, { headers: { cookie }, redirect: 'manual' });
const post = (url, cookie, body) => fetch(base + url, { method: 'POST', headers: { cookie }, body, redirect: 'manual' });

const fixture = (f) => fs.readFileSync(path.join(__dirname, 'fixtures', f));
function sighting(extra = {}) {
  const fd = new FormData();
  fd.append('original', new Blob([fixture('sample.jpg')], { type: 'image/jpeg' }), 'IMG_0001.jpg');
  fd.append('blurred', new Blob([fixture('blurred.jpg')], { type: 'image/jpeg' }), 'blurred.jpg');
  const fields = { category: 'car', plate: 'wxy 1234', area: 'Cheras', occurred_at: '2026-12-01T02:15', description: 'Car towed by unmarked truck', ...extra };
  for (const [k, v] of Object.entries(fields)) fd.append(k, v);
  return fd;
}

let witness; let victim; let admin; let postId;

test('pages show the 999 prompt and searching needs a login', async () => {
  const home = await (await fetch(base + '/')).text();
  assert.match(home, /Call 999/);
  assert.doesNotMatch(home, /result/); // no public feed
  const r = await get('/search?mode=plate&plate=WXY1234');
  assert.equal(r.status, 302);
});

test('phone login: wrong code is refused', async () => {
  await fetch(base + '/login', { method: 'POST', body: form({ phone: '0123456789' }) });
  const r = await fetch(base + '/login/verify', { method: 'POST', body: form({ phone: '0123456789', code: '000000' }) });
  assert.equal(r.status, 400);
  const bad = await fetch(base + '/login', { method: 'POST', body: form({ phone: '12345' }) });
  assert.equal(bad.status, 400);
});

test('witness posts a sighting; original kept byte-for-byte with EXIF', async () => {
  witness = await login('012-345 6789');
  victim = await login('0198765432');
  admin = await login('0100000000');
  const r = await post('/new', witness, sighting());
  assert.equal(r.status, 302);
  postId = r.headers.get('location').split('/').pop();
  const page = await (await get(`/p/${postId}`, witness)).text();
  assert.match(page, /GPS: 3\.14167, 101\.68667/);
  assert.match(page, /Camera time: 2026-12-01 02:15:00/);
  const orig = Buffer.from(await (await get(`/media/${postId}/original`, witness)).arrayBuffer());
  assert.ok(orig.equals(fixture('sample.jpg')));
  assert.match(page, new RegExp(crypto.createHash('sha256').update(orig).digest('hex')));
});

test('a post without the blurred copy is refused', async () => {
  const fd = sighting();
  fd.delete('blurred');
  const r = await post('/new', witness, fd);
  assert.equal(r.status, 400);
});

test('daily post limit', async () => {
  assert.equal((await post('/new', witness, sighting({ plate: '' }))).status, 302);
  assert.equal((await post('/new', witness, sighting())).status, 400); // limit is 2 in tests
});

test('search: exact plate only, or area + item + dates', async () => {
  const hit = await (await get('/search?mode=plate&plate=wxy-1234', victim)).text();
  assert.match(hit, new RegExp(`/p/${postId}`));
  const partial = await (await get('/search?mode=plate&plate=WXY123', victim)).text();
  assert.doesNotMatch(partial, /\/p\/\d+/);
  const area = await (await get('/search?mode=area&area=Cheras&category=car&from=2026-11-30&to=2026-12-01', victim)).text();
  assert.match(area, new RegExp(`/p/${postId}`));
  const wrongItem = await (await get('/search?mode=area&area=Cheras&category=laptop&from=2026-11-30&to=2026-12-01', victim)).text();
  assert.doesNotMatch(wrongItem, /\/p\/\d+/);
  const tooWide = await get('/search?mode=area&area=Cheras&category=car&from=2026-01-01&to=2026-12-01', victim);
  assert.equal(tooWide.status, 400);
});

test('only the witness and police can get the unblurred original', async () => {
  assert.equal((await get(`/media/${postId}/original`, victim)).status, 404);
  assert.equal((await get(`/media/${postId}/blurred`, victim)).status, 200);
  const page = await (await get(`/p/${postId}`, victim)).text();
  assert.doesNotMatch(page, /Download original/);
  assert.doesNotMatch(page, /6789/); // witness phone never shown

  await post('/admin/police', admin, form({ phone: '0198765432' }));
  assert.equal((await get(`/media/${postId}/original`, victim)).status, 200);
});

test('anonymous messaging between searcher and witness', async () => {
  const stranger = await login('0111111111');
  const r = await post(`/p/${postId}/message`, stranger, form({ body: 'Hi, I think that is my car' }));
  assert.equal(r.status, 302);
  const convo = r.headers.get('location');
  const inbox = await (await get('/inbox', witness)).text();
  assert.match(inbox, new RegExp(convo));
  const thread = await (await get(convo, witness)).text();
  assert.match(thread, /Searcher/);
  assert.match(thread, /I think that is my car/);
  assert.doesNotMatch(thread, /0111111111|601111111111/);
  await post(convo, witness, form({ body: 'It went towards Jalan Cheras' }));
  assert.match(await (await get(convo, stranger)).text(), /Witness/);
  // someone else cannot read it
  assert.equal((await get(convo, victim)).status, 404);
});

test('report hides a post until an admin reviews it', async () => {
  const reporter = await login('0122222222');
  await post(`/p/${postId}/report`, reporter, form({ reason: 'Spam' }));
  const gone = await (await get('/search?mode=plate&plate=WXY1234', reporter)).text();
  assert.doesNotMatch(gone, new RegExp(`/p/${postId}`));
  assert.match(await (await get('/admin', admin)).text(), new RegExp(`Sighting #${postId}`));
  assert.equal((await get('/admin', reporter)).status, 404);
  await post(`/admin/${postId}`, admin, form({ decision: 'restore' }));
  const back = await (await get('/search?mode=plate&plate=WXY1234', reporter)).text();
  assert.match(back, new RegExp(`/p/${postId}`));
});
