'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const session = require('express-session');
const Database = require('better-sqlite3');

const app = express();
const PORT = process.env.PORT || 3001;
const isProduction = process.env.NODE_ENV === 'production';
const publicDir = path.join(__dirname, '../public');
if (isProduction && !process.env.SESSION_SECRET) throw new Error('Set SESSION_SECRET before starting in production.');
const dataDir = process.env.DATA_DIR || path.join(__dirname, '../data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'atf.sqlite'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT UNIQUE COLLATE NOCASE,
    username TEXT UNIQUE COLLATE NOCASE,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL,
    due_date TEXT,
    priority TEXT NOT NULL DEFAULT 'medium',
    completed INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    sid TEXT PRIMARY KEY,
    sess TEXT NOT NULL,
    expire INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS lists (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS lists_user_idx ON lists(user_id);
  CREATE TABLE IF NOT EXISTS items (
    id TEXT PRIMARY KEY,
    list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
    text TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS items_list_idx ON items(list_id);
  CREATE INDEX IF NOT EXISTS sessions_expire_idx ON sessions(expire);
  CREATE INDEX IF NOT EXISTS tasks_user_idx ON tasks(user_id);
`);

// A small SQLite-backed session store, so sessions survive server restarts.
class SQLiteSessionStore extends session.Store {
  get(sid, callback) {
    try {
      const row = db.prepare('SELECT sess, expire FROM sessions WHERE sid = ?').get(sid);
      if (!row) return callback(null, null);
      if (row.expire <= Date.now()) {
        db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid);
        return callback(null, null);
      }
      callback(null, JSON.parse(row.sess));
    } catch (error) { callback(error); }
  }
  set(sid, sess, callback = () => {}) {
    try {
      const expire = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 7 * 86400000;
      db.prepare(`INSERT INTO sessions (sid, sess, expire) VALUES (?, ?, ?)
        ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess, expire=excluded.expire`)
        .run(sid, JSON.stringify(sess), expire);
      callback(null);
    } catch (error) { callback(error); }
  }
  destroy(sid, callback = () => {}) {
    try { db.prepare('DELETE FROM sessions WHERE sid = ?').run(sid); callback(null); }
    catch (error) { callback(error); }
  }
  touch(sid, sess, callback = () => {}) { this.set(sid, sess, callback); }
}

app.disable('x-powered-by');
if (isProduction) app.set('trust proxy', 1);
if (isProduction) app.use((req, res, next) => {
  if (!req.secure) return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
  res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.use(express.json({ limit: '20kb' }));
app.use(session({
  name: 'atf.sid',
  // Local runs without SESSION_SECRET get a random one, so logins reset on restart.
  secret: process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex'),
  store: new SQLiteSessionStore(),
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: isProduction,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
}));

function requireAuth(req, res, next) {
  if (!req.session.userId) return res.status(401).json({ success: false, message: 'Please log in to continue.' });
  next();
}
function publicUser(user) {
  return { id: user.id, email: user.email, username: user.username };
}
function validEmail(value) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value); }

app.get('/api', (req, res) => res.json({ success: true, message: 'ATF To-Do List API is running' }));

// Slows password guessing: 10 failed logins per address and account in 15 minutes.
const failedLogins = new Map();
function limitLogins(req, res, next) {
  const key = `${req.ip}|${String(req.body.identifier || '').trim().toLowerCase()}`;
  const now = Date.now();
  let entry = failedLogins.get(key);
  if (!entry || entry.resetAt <= now) entry = { count: 0, resetAt: now + 15 * 60 * 1000 };
  if (entry.count >= 10) return res.status(429).json({ success: false, message: 'Too many failed attempts. Try again in 15 minutes.' });
  res.on('finish', () => {
    if (res.statusCode === 401) { entry.count += 1; failedLogins.set(key, entry); }
    else if (res.statusCode === 200) failedLogins.delete(key);
  });
  next();
}

app.post('/api/auth/signup', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const username = String(req.body.username || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!email && !username) return res.status(400).json({ success: false, message: 'Enter an email address or username.' });
  if (email && !validEmail(email)) return res.status(400).json({ success: false, message: 'Enter a valid email address.' });
  if (username && !/^[a-z0-9_.-]{3,30}$/.test(username)) return res.status(400).json({ success: false, message: 'Username must be 3–30 characters and use letters, numbers, dots, underscores or hyphens.' });
  if (password.length < 8) return res.status(400).json({ success: false, message: 'Password must be at least 8 characters.' });
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const user = { id: crypto.randomUUID(), email: email || null, username: username || null, passwordHash, createdAt: new Date().toISOString() };
    db.prepare('INSERT INTO users (id,email,username,password_hash,created_at) VALUES (?,?,?,?,?)')
      .run(user.id, user.email, user.username, user.passwordHash, user.createdAt);
    req.session.regenerate(error => {
      if (error) return res.status(500).json({ success: false, message: 'Could not start your session. Please try again.' });
      req.session.userId = user.id;
      req.session.save(saveError => {
        if (saveError) return res.status(500).json({ success: false, message: 'Account created, but sign-in failed. Please log in.' });
        res.status(201).json({ success: true, message: 'Account created successfully.', user: publicUser(user) });
      });
    });
  } catch (error) {
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return res.status(409).json({ success: false, message: 'That email address or username is already registered.' });
    console.error(error);
    res.status(500).json({ success: false, message: 'Could not create your account. Please try again.' });
  }
});

app.post('/api/auth/login', limitLogins, (req, res) => {
  const identifier = String(req.body.identifier || '').trim().toLowerCase();
  const password = String(req.body.password || '');
  if (!identifier || !password) return res.status(400).json({ success: false, message: 'Enter your email/username and password.' });
  const user = db.prepare('SELECT * FROM users WHERE email = ? OR username = ?').get(identifier, identifier);
  if (!user || !bcrypt.compareSync(password, user.password_hash)) return res.status(401).json({ success: false, message: 'Incorrect email/username or password.' });
  req.session.regenerate(error => {
    if (error) return res.status(500).json({ success: false, message: 'Could not start your session. Please try again.' });
    req.session.userId = user.id;
    req.session.save(saveError => {
      if (saveError) return res.status(500).json({ success: false, message: 'Could not save your session. Please try again.' });
      res.json({ success: true, message: 'You are now logged in.', user: publicUser(user) });
    });
  });
});

app.get('/api/auth/me', requireAuth, (req, res) => {
  const user = db.prepare('SELECT id,email,username FROM users WHERE id = ?').get(req.session.userId);
  if (!user) return req.session.destroy(() => res.status(401).json({ success: false, message: 'Please log in again.' }));
  res.json({ success: true, user });
});
app.post('/api/auth/logout', (req, res) => {
  req.session.destroy(error => {
    if (error) return res.status(500).json({ success: false, message: 'Could not log out. Please try again.' });
    res.clearCookie('atf.sid', { httpOnly: true, secure: isProduction, sameSite: 'lax' });
    res.json({ success: true, message: 'You have logged out.' });
  });
});

// Every task endpoint is authenticated and scoped to the signed-in account.
app.get('/api/tasks', requireAuth, (req, res) => {
  const tasks = db.prepare('SELECT id,title,due_date AS dueDate,priority,completed,created_at AS createdAt FROM tasks WHERE user_id = ? ORDER BY completed ASC, COALESCE(due_date, \'9999\') ASC')
    .all(req.session.userId).map(task => ({ ...task, completed: Boolean(task.completed) }));
  res.json({ success: true, data: tasks });
});
app.post('/api/tasks', requireAuth, (req, res) => {
  const title = String(req.body.title || '').trim();
  const dueDate = req.body.dueDate ? String(req.body.dueDate) : null;
  const priority = ['low','medium','high'].includes(req.body.priority) ? req.body.priority : 'medium';
  if (!title) return res.status(400).json({ success: false, message: 'Task title is required.' });
  const task = { id: crypto.randomUUID(), title, dueDate, priority, completed: false, createdAt: new Date().toISOString() };
  db.prepare('INSERT INTO tasks (id,user_id,title,due_date,priority,completed,created_at) VALUES (?,?,?,?,?,0,?)')
    .run(task.id, req.session.userId, task.title, task.dueDate, task.priority, task.createdAt);
  res.status(201).json({ success: true, data: task });
});
app.patch('/api/tasks/:id', requireAuth, (req, res) => {
  const existing = db.prepare('SELECT * FROM tasks WHERE id = ? AND user_id = ?').get(req.params.id, req.session.userId);
  if (!existing) return res.status(404).json({ success: false, message: 'Task not found.' });
  const title = req.body.title === undefined ? existing.title : String(req.body.title).trim();
  const dueDate = req.body.dueDate === undefined ? existing.due_date : (req.body.dueDate || null);
  const priority = req.body.priority === undefined ? existing.priority : req.body.priority;
  const completed = req.body.completed === undefined ? Boolean(existing.completed) : Boolean(req.body.completed);
  if (!title) return res.status(400).json({ success: false, message: 'Task title is required.' });
  if (!['low','medium','high'].includes(priority)) return res.status(400).json({ success: false, message: 'Invalid task priority.' });
  db.prepare('UPDATE tasks SET title=?,due_date=?,priority=?,completed=? WHERE id=? AND user_id=?')
    .run(title, dueDate, priority, completed ? 1 : 0, req.params.id, req.session.userId);
  res.json({ success: true, message: 'Task updated.' });
});
app.delete('/api/tasks/:id', requireAuth, (req, res) => {
  const result = db.prepare('DELETE FROM tasks WHERE id = ? AND user_id = ?').run(req.params.id, req.session.userId);
  if (!result.changes) return res.status(404).json({ success: false, message: 'Task not found.' });
  res.json({ success: true, message: 'Task deleted.' });
});

// Upgrade databases created by earlier versions without losing data.
const itemColumns = db.prepare('PRAGMA table_info(items)').all().map(column => column.name);
if (!itemColumns.includes('due_date')) db.exec('ALTER TABLE items ADD COLUMN due_date TEXT');
if (!itemColumns.includes('position')) db.exec('ALTER TABLE items ADD COLUMN position INTEGER NOT NULL DEFAULT 0');
db.exec(`CREATE TABLE IF NOT EXISTS list_shares (
  list_id TEXT NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (list_id, user_id)
)`);

// Lists. The owner can rename, delete and share. People it is shared with can work on its items.
const fail = (res, status, message) => res.status(status).json({ success: false, message });
function requireList(req, res, next) {
  const list = db.prepare(`SELECT id, user_id AS ownerId FROM lists WHERE id = ? AND (user_id = ?
    OR EXISTS (SELECT 1 FROM list_shares WHERE list_id = lists.id AND user_id = ?))`)
    .get(req.params.listId, req.session.userId, req.session.userId);
  if (!list) return fail(res, 404, 'List not found.');
  req.list = list;
  next();
}
function requireOwner(req, res, next) {
  if (req.list.ownerId !== req.session.userId) return fail(res, 403, 'Only the list owner can do that.');
  next();
}
const listAccess = [requireAuth, requireList];
const ownerAccess = [requireAuth, requireList, requireOwner];
const listName = body => String(body.name || '').trim();
const listNameError = 'List name must be 1–60 characters.';

app.get('/api/lists', requireAuth, (req, res) => {
  const me = req.session.userId;
  const lists = db.prepare(`SELECT lists.id, lists.name, lists.user_id = ? AS isOwner,
      COALESCE(users.username, users.email) AS ownerName,
      (SELECT COUNT(*) FROM items WHERE items.list_id = lists.id AND done = 0) AS openCount
    FROM lists JOIN users ON users.id = lists.user_id
    WHERE lists.user_id = ? OR EXISTS (SELECT 1 FROM list_shares WHERE list_id = lists.id AND user_id = ?)
    ORDER BY lists.created_at ASC`).all(me, me, me).map(list => ({ ...list, isOwner: Boolean(list.isOwner) }));
  res.json({ success: true, data: lists });
});
app.post('/api/lists', requireAuth, (req, res) => {
  const name = listName(req.body);
  if (!name || name.length > 60) return fail(res, 400, listNameError);
  const list = { id: crypto.randomUUID(), name, createdAt: new Date().toISOString() };
  db.prepare('INSERT INTO lists (id,user_id,name,created_at) VALUES (?,?,?,?)').run(list.id, req.session.userId, list.name, list.createdAt);
  res.status(201).json({ success: true, data: list });
});
app.patch('/api/lists/:listId', ownerAccess, (req, res) => {
  const name = listName(req.body);
  if (!name || name.length > 60) return fail(res, 400, listNameError);
  db.prepare('UPDATE lists SET name = ? WHERE id = ?').run(name, req.list.id);
  res.json({ success: true, message: 'List renamed.' });
});
app.delete('/api/lists/:listId', ownerAccess, (req, res) => {
  db.prepare('DELETE FROM lists WHERE id = ?').run(req.list.id);
  res.json({ success: true, message: 'List deleted.' });
});

// Sharing
app.get('/api/lists/:listId/shares', ownerAccess, (req, res) => {
  const people = db.prepare(`SELECT users.id, COALESCE(users.username, users.email) AS name
    FROM list_shares JOIN users ON users.id = list_shares.user_id WHERE list_id = ? ORDER BY name`).all(req.list.id);
  res.json({ success: true, data: people });
});
app.post('/api/lists/:listId/shares', ownerAccess, (req, res) => {
  const identifier = String(req.body.identifier || '').trim().toLowerCase();
  const user = identifier && db.prepare('SELECT id FROM users WHERE username = ? OR email = ?').get(identifier, identifier);
  if (!user) return fail(res, 404, 'No account has that username or email.');
  if (user.id === req.session.userId) return fail(res, 400, 'You already own this list.');
  db.prepare('INSERT OR IGNORE INTO list_shares (list_id,user_id) VALUES (?,?)').run(req.list.id, user.id);
  res.status(201).json({ success: true, message: 'List shared.' });
});
// The owner can remove anyone; other people can only remove themselves.
app.delete('/api/lists/:listId/shares/:userId', listAccess, (req, res) => {
  const userId = req.params.userId === 'me' ? req.session.userId : req.params.userId;
  if (req.list.ownerId !== req.session.userId && userId !== req.session.userId) return fail(res, 403, 'Only the list owner can do that.');
  db.prepare('DELETE FROM list_shares WHERE list_id = ? AND user_id = ?').run(req.list.id, userId);
  res.json({ success: true, message: 'Access removed.' });
});

// Items
const itemTextError = 'Item text must be 1–200 characters.';
const validItemText = text => typeof text === 'string' && text.trim().length >= 1 && text.trim().length <= 200;
function validDueDate(value) {
  if (value === null || value === '') return true;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
app.get('/api/lists/:listId/items', listAccess, (req, res) => {
  const items = db.prepare('SELECT id,text,done,due_date AS dueDate FROM items WHERE list_id = ? ORDER BY done ASC, position ASC, created_at ASC')
    .all(req.list.id).map(item => ({ ...item, done: Boolean(item.done) }));
  res.json({ success: true, data: items });
});
app.post('/api/lists/:listId/items', listAccess, (req, res) => {
  const { text, dueDate = null } = req.body;
  if (!validItemText(text)) return fail(res, 400, itemTextError);
  if (!validDueDate(dueDate)) return fail(res, 400, 'Enter a valid due date.');
  const item = { id: crypto.randomUUID(), text: text.trim(), done: false, dueDate: dueDate || null };
  const { next } = db.prepare('SELECT COALESCE(MAX(position), 0) + 1 AS next FROM items WHERE list_id = ?').get(req.list.id);
  db.prepare('INSERT INTO items (id,list_id,text,done,created_at,due_date,position) VALUES (?,?,?,0,?,?,?)')
    .run(item.id, req.list.id, item.text, new Date().toISOString(), item.dueDate, next);
  res.status(201).json({ success: true, data: item });
});
app.put('/api/lists/:listId/order', listAccess, (req, res) => {
  const ids = req.body.ids;
  const current = db.prepare('SELECT id FROM items WHERE list_id = ?').all(req.list.id).map(item => item.id);
  if (!Array.isArray(ids) || ids.length !== current.length || new Set(ids).size !== ids.length || !current.every(id => ids.includes(id))) {
    return fail(res, 409, 'This list changed. Please try again.');
  }
  const move = db.prepare('UPDATE items SET position = ? WHERE id = ? AND list_id = ?');
  db.transaction(() => ids.forEach((id, index) => move.run(index + 1, id, req.list.id)))();
  res.json({ success: true, message: 'Order saved.' });
});
app.post('/api/lists/:listId/clear-completed', listAccess, (req, res) => {
  const result = db.prepare('DELETE FROM items WHERE list_id = ? AND done = 1').run(req.list.id);
  res.json({ success: true, removed: result.changes });
});
app.patch('/api/lists/:listId/items/:id', listAccess, (req, res) => {
  const existing = db.prepare('SELECT * FROM items WHERE id = ? AND list_id = ?').get(req.params.id, req.list.id);
  if (!existing) return fail(res, 404, 'Item not found.');
  const { text, done, dueDate } = req.body;
  if (text !== undefined && !validItemText(text)) return fail(res, 400, itemTextError);
  if (done !== undefined && typeof done !== 'boolean') return fail(res, 400, 'Done must be true or false.');
  if (dueDate !== undefined && !validDueDate(dueDate)) return fail(res, 400, 'Enter a valid due date.');
  db.prepare('UPDATE items SET text = ?, done = ?, due_date = ? WHERE id = ?').run(
    text === undefined ? existing.text : text.trim(),
    done === undefined ? existing.done : Number(done),
    dueDate === undefined ? existing.due_date : (dueDate || null),
    existing.id);
  res.json({ success: true, message: 'Item updated.' });
});
app.delete('/api/lists/:listId/items/:id', listAccess, (req, res) => {
  const result = db.prepare('DELETE FROM items WHERE id = ? AND list_id = ?').run(req.params.id, req.list.id);
  if (!result.changes) return fail(res, 404, 'Item not found.');
  res.json({ success: true, message: 'Item deleted.' });
});

// Do not expose index.html through static middleware: it is served only after auth.
app.use(express.static(publicDir, { index: false }));
app.get('/login', (req, res) => req.session.userId ? res.redirect('/') : res.sendFile(path.join(publicDir, 'login.html')));
app.get('/signup', (req, res) => req.session.userId ? res.redirect('/') : res.sendFile(path.join(publicDir, 'signup.html')));
app.get('/', (req, res) => req.session.userId ? res.sendFile(path.join(publicDir, 'index.html')) : res.redirect('/login'));
app.get('*', (req, res) => res.status(404).send('Page not found'));

app.listen(PORT, () => console.log(`ATF To-Do List running on port ${PORT}`));
