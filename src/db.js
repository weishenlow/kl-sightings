// Database setup. Uses SQLite built into Node.js (no extra install needed).
// For real users later, this can be swapped for Postgres (see README).
const { DatabaseSync } = require('node:sqlite');
const fs = require('node:fs');
const path = require('node:path');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(path.join(DATA_DIR, 'originals'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'blurred'), { recursive: true });
fs.mkdirSync(path.join(DATA_DIR, 'tmp'), { recursive: true });

const db = new DatabaseSync(path.join(DATA_DIR, 'sightings.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  phone TEXT UNIQUE NOT NULL,
  role TEXT NOT NULL DEFAULT 'user',          -- user | police | admin
  phone_verified INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS otp_codes (
  phone TEXT PRIMARY KEY,
  code TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS sessions (
  token TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS posts (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id),
  category TEXT NOT NULL,
  plate TEXT,                       -- normalised: uppercase, no spaces
  area TEXT NOT NULL,
  spot TEXT,                        -- free-text place, e.g. "near LRT exit B"
  occurred_at TEXT NOT NULL,        -- ISO date-time (local KL time)
  description TEXT,
  media_type TEXT NOT NULL,         -- image | video
  original_name TEXT,
  original_mime TEXT,
  original_sha256 TEXT NOT NULL,
  original_size INTEGER NOT NULL,
  exif_time TEXT,
  exif_lat REAL,
  exif_lng REAL,
  faces_blurred INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'visible',  -- visible | hidden (reported) | removed
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS posts_plate ON posts(plate);
CREATE INDEX IF NOT EXISTS posts_area ON posts(area, category, occurred_at);
CREATE TABLE IF NOT EXISTS reports (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  reporter_id INTEGER NOT NULL REFERENCES users(id),
  reason TEXT NOT NULL,
  resolved INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS conversations (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL REFERENCES posts(id),
  seeker_id INTEGER NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(post_id, seeker_id)
);
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id),
  sender_id INTEGER NOT NULL REFERENCES users(id),
  body TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS access_log (
  id INTEGER PRIMARY KEY,
  post_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  action TEXT NOT NULL,             -- e.g. download_original
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);

// ---------- upgrades for databases made by older versions ----------
const hasColumn = (table, col) => db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === col);
// Posts get a random, unguessable id for links, so nobody can walk through /p/1, /p/2, ...
// and see every sighting without searching.
if (!hasColumn('posts', 'public_id')) db.exec('ALTER TABLE posts ADD COLUMN public_id TEXT');
for (const row of db.prepare('SELECT id FROM posts WHERE public_id IS NULL').all()) {
  db.prepare('UPDATE posts SET public_id = ? WHERE id = ?').run(newPublicId(), row.id);
}
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS posts_public_id ON posts(public_id)');
// Sessions: `elevated` = moderator/police powers switched on for this login.
if (!hasColumn('sessions', 'elevated')) db.exec('ALTER TABLE sessions ADD COLUMN elevated INTEGER NOT NULL DEFAULT 0');

function newPublicId() {
  return require('node:crypto').randomBytes(12).toString('base64url');
}

module.exports = { db, DATA_DIR, newPublicId };
