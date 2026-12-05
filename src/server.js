// KL Sightings: main web server.
const express = require('express');
const multer = require('multer');
const cookieParser = require('cookie-parser');
const exifr = require('exifr');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { db, DATA_DIR } = require('./db');
const C = require('./constants');
const V = require('./views');

const app = express();
const PROD = process.env.NODE_ENV === 'production';
// Until a real SMS provider is plugged in (see README), the login code is shown on screen.
const SMS_TEST_MODE = !process.env.SMS_PROVIDER;
const ADMIN_PHONES = new Set((process.env.ADMIN_PHONES || '').split(',').map(C.normalisePhone).filter(Boolean));

app.set('trust proxy', 1);
app.use(express.urlencoded({ extended: false, limit: '20kb' }));
app.use(cookieParser());
app.use(express.static(path.join(__dirname, '..', 'public')));
// Face detection + EXIF reader for the browser, served from our own server (no third-party CDN).
const modDir = (p) => path.dirname(require.resolve(p));
app.use('/vendor/mediapipe', express.static(modDir('@mediapipe/tasks-vision'), { maxAge: '7d' }));
app.use('/vendor/exifr', express.static(path.join(modDir('exifr/package.json'), 'dist'), { maxAge: '7d' }));
app.use((req, res, next) => {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'same-origin');
  res.set('X-Frame-Options', 'DENY');
  next();
});

// ---------- helpers ----------
const one = (sql, ...a) => db.prepare(sql).get(...a);
const all = (sql, ...a) => db.prepare(sql).all(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);

// Simple in-memory limiter: max `n` hits per `ms` per key.
const hits = new Map();
function limited(key, n, ms) {
  const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => now - t < ms);
  list.push(now);
  hits.set(key, list);
  return list.length > n;
}

app.use((req, res, next) => {
  const token = req.cookies.sid;
  req.user = token ? one('SELECT u.* FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?', token) : null;
  next();
});

const render = (res, html, status = 200) => res.status(status).type('html').send(html);
const notFound = (req, res) => render(res, V.message({ user: req.user, title: 'Not found', text: 'That page does not exist or is no longer available.' }), 404);

function requireLogin(req, res, next) {
  if (!req.user) return res.redirect('/login?next=' + encodeURIComponent(req.originalUrl));
  next();
}

const isStaff = (u) => u && (u.role === 'admin' || u.role === 'police');
const klToday = (offsetDays = 0) => new Date(Date.now() + 8 * 3600e3 - offsetDays * 86400e3).toISOString().slice(0, 10);

// Can this user see this post at all?
function canView(user, post) {
  if (!post) return false;
  if (post.status === 'visible') return true;
  return user && (post.user_id === user.id || user.role === 'admin');
}

// ---------- pages ----------
app.get('/', (req, res) => render(res, V.home({ user: req.user, today: klToday(), weekAgo: klToday(7) })));

app.get('/login', (req, res) => {
  if (req.query.next) res.cookie('next', String(req.query.next).startsWith('/') ? req.query.next : '/', { httpOnly: true, sameSite: 'lax' });
  render(res, V.login({ user: req.user }));
});

app.post('/login', (req, res) => {
  const phone = C.normalisePhone(req.body.phone);
  if (!phone) return render(res, V.login({ phone: req.body.phone, error: 'Please enter a Malaysian mobile number, like 012-345 6789.' }), 400);
  if (limited('otp:' + phone, 3, 15 * 60e3) || limited('otpip:' + req.ip, 10, 15 * 60e3)) {
    return render(res, V.login({ phone, error: 'Too many codes requested. Please wait 15 minutes.' }), 429);
  }
  const code = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  run(`INSERT INTO otp_codes (phone, code, expires_at, attempts) VALUES (?, ?, ?, 0)
       ON CONFLICT(phone) DO UPDATE SET code = excluded.code, expires_at = excluded.expires_at, attempts = 0`,
  phone, code, Date.now() + 10 * 60e3);
  if (!SMS_TEST_MODE) {
    // TODO: send `code` by SMS here (e.g. Twilio Verify). See README.
  }
  render(res, V.login({ phone, step: 'code', devCode: SMS_TEST_MODE ? code : null }));
});

app.post('/login/verify', (req, res) => {
  const phone = C.normalisePhone(req.body.phone);
  const row = phone && one('SELECT * FROM otp_codes WHERE phone = ?', phone);
  const fail = (msg) => render(res, V.login({ phone, step: 'code', error: msg }), 400);
  if (!row || row.expires_at < Date.now()) return fail('That code has expired. Go back and request a new one.');
  if (row.attempts >= 5) return fail('Too many wrong tries. Go back and request a new code.');
  if (!crypto.timingSafeEqual(Buffer.from(row.code), Buffer.from(String(req.body.code || '').padEnd(6).slice(0, 6)))) {
    run('UPDATE otp_codes SET attempts = attempts + 1 WHERE phone = ?', phone);
    return fail('Wrong code. Please try again.');
  }
  run('DELETE FROM otp_codes WHERE phone = ?', phone);
  let user = one('SELECT * FROM users WHERE phone = ?', phone);
  if (!user) {
    run('INSERT INTO users (phone, phone_verified, role) VALUES (?, 1, ?)', phone, ADMIN_PHONES.has(phone) ? 'admin' : 'user');
    user = one('SELECT * FROM users WHERE phone = ?', phone);
  } else if (ADMIN_PHONES.has(phone) && user.role !== 'admin') {
    run("UPDATE users SET role = 'admin' WHERE id = ?", user.id);
  }
  const token = crypto.randomBytes(32).toString('hex');
  run('INSERT INTO sessions (token, user_id) VALUES (?, ?)', token, user.id);
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: PROD, maxAge: 30 * 86400e3 });
  const next = req.cookies.next && req.cookies.next.startsWith('/') && !req.cookies.next.startsWith('//') ? req.cookies.next : '/';
  res.clearCookie('next');
  res.redirect(next);
});

app.post('/logout', (req, res) => {
  if (req.cookies.sid) run('DELETE FROM sessions WHERE token = ?', req.cookies.sid);
  res.clearCookie('sid');
  res.redirect('/');
});

// ---------- search (the only way to see posts) ----------
app.get('/search', requireLogin, (req, res) => {
  if (limited('search:' + req.user.id, 30, 60 * 60e3)) {
    return render(res, V.searchResults({ user: req.user, posts: [], summary: 'your search', error: 'Too many searches this hour. Please try again later.' }), 429);
  }
  const fail = (summary, error) => render(res, V.searchResults({ user: req.user, posts: [], summary, error }), 400);
  if (req.query.mode === 'plate') {
    const plate = C.normalisePlate(req.query.plate);
    if (plate.length < 2 || plate.length > 10) return fail('that plate', 'Please enter a full plate number.');
    const posts = all("SELECT * FROM posts WHERE plate = ? AND status = 'visible' ORDER BY occurred_at DESC LIMIT 50", plate);
    return render(res, V.searchResults({ user: req.user, posts, summary: `plate ${plate}` }));
  }
  const { area, category, from, to } = req.query;
  if (!C.AREAS.includes(area) || !C.CATEGORIES[category]) return fail('that search', 'Please choose an area and an item.');
  const re = /^\d{4}-\d{2}-\d{2}$/;
  if (!re.test(from || '') || !re.test(to || '') || from > to) return fail('that search', 'Please choose a valid date range.');
  const days = (new Date(to) - new Date(from)) / 86400e3;
  if (days > C.MAX_SEARCH_DAYS) return fail('that search', `Please search ${C.MAX_SEARCH_DAYS} days or fewer at a time.`);
  const posts = all(`SELECT * FROM posts WHERE area = ? AND category = ? AND status = 'visible'
    AND occurred_at >= ? AND occurred_at < ? ORDER BY occurred_at DESC LIMIT 50`,
  area, category, from, to + 'T99');
  render(res, V.searchResults({ user: req.user, posts, summary: `${C.CATEGORIES[category]} in ${area}, ${from} to ${to}` }));
});

// ---------- posting ----------
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 100 * 1024 * 1024, files: 2, fields: 20 },
});

const postsToday = (userId) => one("SELECT COUNT(*) AS n FROM posts WHERE user_id = ? AND created_at > datetime('now', '-1 day')", userId).n;

app.get('/new', requireLogin, (req, res) => {
  const remaining = Math.max(0, C.DAILY_POST_LIMIT - postsToday(req.user.id));
  if (!remaining) return render(res, V.message({ user: req.user, title: 'Daily limit reached', text: `You can post ${C.DAILY_POST_LIMIT} sightings a day. Please come back tomorrow.` }));
  render(res, V.newPost({ user: req.user, remaining }));
});

const isJpegOrPng = (b) => b && b.length > 8 && ((b[0] === 0xff && b[1] === 0xd8) || b.slice(1, 4).toString() === 'PNG');

app.post('/new', requireLogin, upload.fields([{ name: 'original', maxCount: 1 }, { name: 'blurred', maxCount: 1 }]), async (req, res) => {
  const user = req.user;
  const remaining = Math.max(0, C.DAILY_POST_LIMIT - postsToday(user.id));
  const fail = (error) => render(res, V.newPost({ user, remaining, error }), 400);
  if (!remaining) return fail(`You can post ${C.DAILY_POST_LIMIT} sightings a day. Please come back tomorrow.`);

  const original = req.files?.original?.[0];
  const blurred = req.files?.blurred?.[0];
  if (!original) return fail('Please choose a photo or video.');
  const mediaType = original.mimetype.startsWith('image/') ? 'image' : original.mimetype.startsWith('video/') ? 'video' : null;
  if (!mediaType) return fail('Only photos and videos can be uploaded.');
  if (!blurred || !isJpegOrPng(blurred.buffer) || blurred.size > 10 * 1024 * 1024) {
    return fail('The face-blur step did not finish. Please wait for the preview to appear, then post again.');
  }

  const b = req.body;
  if (!C.CATEGORIES[b.category]) return fail('Please choose what you saw.');
  if (!C.AREAS.includes(b.area)) return fail('Please choose an area.');
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(b.occurred_at || '')) return fail('Please enter when you saw it.');
  if (b.occurred_at > klToday(-1)) return fail('The date cannot be in the future.');
  const plate = C.normalisePlate(b.plate) || null;
  if (plate && plate.length > 10) return fail('That plate number looks too long.');

  // Read camera time + GPS from the untouched original (photos only).
  let exifTime = null; let lat = null; let lng = null;
  if (mediaType === 'image') {
    try {
      const ex = await exifr.parse(original.buffer, { gps: true, tiff: true, exif: true });
      const t = ex?.DateTimeOriginal || ex?.CreateDate;
      if (t instanceof Date && !isNaN(t)) exifTime = t.toISOString().slice(0, 19).replace('T', ' ');
      if (Number.isFinite(ex?.latitude) && Number.isFinite(ex?.longitude)) { lat = ex.latitude; lng = ex.longitude; }
    } catch { /* no EXIF: fine */ }
  }

  const sha256 = crypto.createHash('sha256').update(original.buffer).digest('hex');
  const result = run(`INSERT INTO posts (user_id, category, plate, area, spot, occurred_at, description, media_type,
      original_name, original_mime, original_sha256, original_size, exif_time, exif_lat, exif_lng, faces_blurred)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  user.id, b.category, plate, b.area, (b.spot || '').slice(0, 120) || null, b.occurred_at,
  (b.description || '').slice(0, 1000) || null, mediaType, (original.originalname || '').slice(0, 200),
  original.mimetype, sha256, original.size, exifTime, lat, lng, Math.max(0, parseInt(b.faces_blurred, 10) || 0));
  const id = Number(result.lastInsertRowid);
  // Original is saved byte-for-byte (keeps EXIF timestamp/GPS as evidence).
  fs.writeFileSync(path.join(DATA_DIR, 'originals', String(id)), original.buffer, { flag: 'wx' });
  fs.writeFileSync(path.join(DATA_DIR, 'blurred', String(id)), blurred.buffer, { flag: 'wx' });
  res.redirect(`/p/${id}`);
});

// ---------- viewing a post ----------
const getPost = (id) => one('SELECT * FROM posts WHERE id = ?', Number(id) || 0);

app.get('/p/:id', requireLogin, (req, res) => {
  const post = getPost(req.params.id);
  if (!canView(req.user, post)) return notFound(req, res);
  const isOwner = post.user_id === req.user.id;
  const conversations = isOwner
    ? all('SELECT c.id, (SELECT COUNT(*) FROM messages m WHERE m.conversation_id = c.id) AS n FROM conversations c WHERE c.post_id = ?', post.id)
    : [];
  render(res, V.postPage({ user: req.user, post, isOwner, canSeeOriginal: isOwner || isStaff(req.user), conversations }));
});

app.get('/media/:id/blurred', requireLogin, (req, res) => {
  const post = getPost(req.params.id);
  if (!canView(req.user, post)) return notFound(req, res);
  res.set('Cache-Control', 'private, max-age=3600');
  res.type('image/jpeg').sendFile(path.join(DATA_DIR, 'blurred', String(post.id)));
});

app.get('/media/:id/original', requireLogin, (req, res) => {
  const post = getPost(req.params.id);
  if (!post || !(post.user_id === req.user.id || isStaff(req.user))) return notFound(req, res);
  run('INSERT INTO access_log (post_id, user_id, action) VALUES (?, ?, ?)', post.id, req.user.id, 'download_original');
  const ext = path.extname(post.original_name || '') || '';
  res.set('Cache-Control', 'no-store');
  res.set('X-Content-SHA256', post.original_sha256);
  res.type(post.original_mime).download(path.join(DATA_DIR, 'originals', String(post.id)), `sighting-${post.id}${ext}`);
});

app.post('/p/:id/delete', requireLogin, (req, res) => {
  const post = getPost(req.params.id);
  if (!post || post.user_id !== req.user.id) return notFound(req, res);
  run("UPDATE posts SET status = 'removed' WHERE id = ?", post.id);
  render(res, V.message({ user: req.user, title: 'Removed', text: 'Your sighting no longer appears in any search.' }));
});

// ---------- reporting ----------
app.post('/p/:id/report', requireLogin, (req, res) => {
  const post = getPost(req.params.id);
  if (!canView(req.user, post) || post.user_id === req.user.id) return notFound(req, res);
  const reason = String(req.body.reason || '').slice(0, 100);
  if (!reason) return res.redirect(`/p/${post.id}`);
  if (limited('report:' + req.user.id, 10, 86400e3)) {
    return render(res, V.message({ user: req.user, title: 'Slow down', text: 'You have sent a lot of reports today. Please try again tomorrow.' }), 429);
  }
  if (!one('SELECT 1 FROM reports WHERE post_id = ? AND reporter_id = ?', post.id, req.user.id)) {
    run('INSERT INTO reports (post_id, reporter_id, reason) VALUES (?, ?, ?)', post.id, req.user.id, reason);
  }
  if (post.status === 'visible') run("UPDATE posts SET status = 'hidden' WHERE id = ?", post.id);
  render(res, V.message({ user: req.user, title: 'Thanks for reporting', text: 'This sighting is now hidden until a moderator reviews it.' }));
});

// ---------- anonymous messaging ----------
app.post('/p/:id/message', requireLogin, (req, res) => {
  const post = getPost(req.params.id);
  if (!post || post.status !== 'visible' || post.user_id === req.user.id) return notFound(req, res);
  const body = String(req.body.body || '').trim().slice(0, 2000);
  if (!body) return res.redirect(`/p/${post.id}`);
  if (limited('msg:' + req.user.id, 30, 60 * 60e3)) return render(res, V.message({ user: req.user, title: 'Slow down', text: 'Too many messages this hour.' }), 429);
  run('INSERT OR IGNORE INTO conversations (post_id, seeker_id) VALUES (?, ?)', post.id, req.user.id);
  const convo = one('SELECT * FROM conversations WHERE post_id = ? AND seeker_id = ?', post.id, req.user.id);
  run('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)', convo.id, req.user.id, body);
  res.redirect(`/c/${convo.id}`);
});

const getConvo = (id, user) => {
  const c = one('SELECT c.*, p.user_id AS owner_id FROM conversations c JOIN posts p ON p.id = c.post_id WHERE c.id = ?', Number(id) || 0);
  return c && (c.seeker_id === user.id || c.owner_id === user.id) ? c : null;
};

app.get('/inbox', requireLogin, (req, res) => {
  const convos = all(`SELECT c.id, c.seeker_id, p.category, p.area, p.plate,
      (SELECT MAX(created_at) FROM messages m WHERE m.conversation_id = c.id) AS last_at
    FROM conversations c JOIN posts p ON p.id = c.post_id
    WHERE c.seeker_id = ? OR p.user_id = ? ORDER BY last_at DESC`, req.user.id, req.user.id);
  render(res, V.inbox({ user: req.user, convos }));
});

app.get('/c/:id', requireLogin, (req, res) => {
  const convo = getConvo(req.params.id, req.user);
  if (!convo) return notFound(req, res);
  const messages = all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY id', convo.id);
  render(res, V.conversation({ user: req.user, convo, messages }));
});

app.post('/c/:id', requireLogin, (req, res) => {
  const convo = getConvo(req.params.id, req.user);
  if (!convo) return notFound(req, res);
  const body = String(req.body.body || '').trim().slice(0, 2000);
  if (body && !limited('msg:' + req.user.id, 30, 60 * 60e3)) {
    run('INSERT INTO messages (conversation_id, sender_id, body) VALUES (?, ?, ?)', convo.id, req.user.id, body);
  }
  res.redirect(`/c/${convo.id}`);
});

app.get('/mine', requireLogin, (req, res) => {
  const posts = all("SELECT * FROM posts WHERE user_id = ? AND status != 'removed' ORDER BY created_at DESC", req.user.id);
  render(res, V.mine({ user: req.user, posts }));
});

// ---------- moderation ----------
function requireAdmin(req, res, next) {
  if (!req.user || req.user.role !== 'admin') return notFound(req, res);
  next();
}

app.get('/admin', requireAdmin, (req, res) => {
  const reports = all(`SELECT r.post_id, p.status, COUNT(*) AS n, GROUP_CONCAT(DISTINCT r.reason) AS reasons
    FROM reports r JOIN posts p ON p.id = r.post_id WHERE r.resolved = 0 GROUP BY r.post_id ORDER BY MIN(r.created_at)`);
  render(res, V.admin({ user: req.user, reports }));
});

app.post('/admin/police', requireAdmin, (req, res) => {
  const phone = C.normalisePhone(req.body.phone);
  const r = phone ? run("UPDATE users SET role = 'police' WHERE phone = ? AND role = 'user'", phone) : { changes: 0 };
  render(res, V.message({ user: req.user, title: r.changes ? 'Done' : 'Not found',
    text: r.changes ? `${phone} now has police access.` : 'No ordinary account with that number. They must log in once first.' }));
});

app.post('/admin/:postId', requireAdmin, (req, res) => {
  const post = getPost(req.params.postId);
  if (!post) return notFound(req, res);
  const status = req.body.decision === 'restore' ? 'visible' : 'removed';
  run('UPDATE posts SET status = ? WHERE id = ?', status, post.id);
  run('UPDATE reports SET resolved = 1 WHERE post_id = ?', post.id);
  res.redirect('/admin');
});

app.use(notFound);
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const tooBig = err && err.code === 'LIMIT_FILE_SIZE';
  if (!tooBig) console.error(err);
  render(res, V.message({ user: req.user, title: tooBig ? 'File too big' : 'Something went wrong',
    text: tooBig ? 'Files can be up to 100 MB. Try a shorter video.' : 'Please try again.' }), tooBig ? 413 : 500);
});

if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`KL Sightings running at http://localhost:${port}${SMS_TEST_MODE ? ' (SMS test mode: login codes shown on screen)' : ''}`));
}

module.exports = app;
