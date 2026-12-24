const express = require('express'), bcrypt = require('bcryptjs'), nodemailer = require('nodemailer'), { Pool } = require('pg');
const crypto = require('crypto'), fs = require('fs'), path = require('path');

// Load .env if present
try {
  for (const line of fs.readFileSync(path.join(__dirname, '.env'), 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/);
    if (m && m[2] && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
} catch {}
const PORT = process.env.PORT || 3000;
const BASE = (process.env.BASE_URL || process.env.RENDER_EXTERNAL_URL || `http://localhost:${PORT}`).replace(/\/$/, '');

// Data is kept in Postgres when DATABASE_URL is set (online), otherwise in a JSON file (your computer)
const FILE = process.env.DB_FILE || path.join(__dirname, 'data.json');
const pool = process.env.DATABASE_URL && new Pool({ connectionString: process.env.DATABASE_URL });
if (pool) pool.on('error', e => console.error(e.message));
let db = { users: [], sessions: {} };
async function load() {
  if (!pool) { if (fs.existsSync(FILE)) db = JSON.parse(fs.readFileSync(FILE, 'utf8')); return; }
  await pool.query('CREATE TABLE IF NOT EXISTS app_state (id int PRIMARY KEY, body text NOT NULL)');
  const r = await pool.query('SELECT body FROM app_state WHERE id = 1');
  if (r.rows[0]) db = JSON.parse(r.rows[0].body);
}
let queue = Promise.resolve();
function save() {
  if (!pool) { fs.writeFileSync(FILE + '.tmp', JSON.stringify(db)); fs.renameSync(FILE + '.tmp', FILE); return Promise.resolve(); }
  const write = queue.then(() => pool.query('INSERT INTO app_state (id, body) VALUES (1, $1) ON CONFLICT (id) DO UPDATE SET body = $1', [JSON.stringify(db)]));
  queue = write.catch(e => console.error('Save failed:', e.message));
  return write;
}

const mail = process.env.SMTP_USER && nodemailer.createTransport({
  host: process.env.SMTP_HOST, port: +process.env.SMTP_PORT || 465,
  secure: (+process.env.SMTP_PORT || 465) === 465,
  auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
});
const hash = t => crypto.createHash('sha256').update(t).digest('hex');

async function sendVerification(user) {
  const token = crypto.randomBytes(32).toString('hex');
  user.verifyHash = hash(token); user.verifyUntil = Date.now() + 864e5; await save();
  const link = `${BASE}/verify?token=${token}`;
  const subject = 'Verify your Gryffindor Teacher Tool account';
  const text = `Open this link within 24 hours to verify your email:\n${link}`;
  // Brevo sends over HTTPS, which works on hosts that block email ports
  if (process.env.BREVO_API_KEY) {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: { 'api-key': process.env.BREVO_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ sender: { name: 'Gryffindor Teacher Tool', email: process.env.MAIL_FROM },
        to: [{ email: user.email }], subject, textContent: text })
    });
    if (!r.ok) throw Error(`Brevo ${r.status}: ${await r.text()}`);
    return;
  }
  if (!mail) return console.log(`\nVerification link for ${user.email}:\n${link}\n`);
  await mail.sendMail({ from: process.env.SMTP_USER, to: user.email, subject, text });
}

const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '200kb' }));

// Limit sign-in and sign-up attempts
const hits = new Map();
setInterval(() => hits.clear(), 15 * 60e3).unref();
const limit = (req, res, next) => {
  const n = (hits.get(req.ip) || 0) + 1; hits.set(req.ip, n);
  n > 30 ? res.status(429).json({ error: 'Too many tries. Wait 15 minutes.' }) : next();
};

const cookie = req => (req.headers.cookie || '').match(/(?:^|; )sid=([a-f0-9]+)/)?.[1];
function current(req) {
  const t = cookie(req); if (!t) return null;
  const s = db.sessions[hash(t)];
  return s && s.until > Date.now() ? db.users.find(u => u.id === s.user && u.verified) : null;
}
const auth = (req, res, next) => {
  req.user = current(req);
  req.user ? next() : res.status(401).json({ error: 'Please sign in.' });
};
const creds = req => ({
  email: String(req.body?.email || '').trim().toLowerCase(),
  password: String(req.body?.password || '')
});

app.post('/api/signup', limit, async (req, res) => {
  const { email, password } = creds(req);
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 8 || password.length > 72) return res.status(400).json({ error: 'Use a password of 8 to 72 characters.' });
  try {
    let user = db.users.find(u => u.email === email);
    if (!user || !user.verified) {
      const pass = await bcrypt.hash(password, 11);
      user = db.users.find(u => u.email === email);
      if (!user) { user = { id: crypto.randomUUID(), email, verified: false, data: {} }; db.users.push(user); }
      if (!user.verified) { user.pass = pass; await sendVerification(user); }
    }
    res.json({ message: 'Check your email for a verification link. If you already have an account, sign in.' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'The email could not be sent. Try again.' }); }
});

app.get('/verify', async (req, res) => {
  const h = hash(String(req.query.token || ''));
  const user = db.users.find(u => u.verifyHash === h && u.verifyUntil > Date.now());
  if (!user) return res.redirect('/?verified=0');
  user.verified = true; delete user.verifyHash; delete user.verifyUntil;
  try { await save(); } catch { return res.status(500).send('Could not save. Open the link again.'); }
  res.redirect('/?verified=1');
});

app.post('/api/login', limit, async (req, res) => {
  const { email, password } = creds(req);
  const user = db.users.find(u => u.email === email);
  if (!user || !(await bcrypt.compare(password, user.pass))) return res.status(401).json({ error: 'Wrong email or password.' });
  if (!user.verified) return res.status(403).json({ error: 'Verify your email first. Sign up again to get a new link.' });
  const token = crypto.randomBytes(32).toString('hex');
  for (const [k, s] of Object.entries(db.sessions)) if (s.until < Date.now()) delete db.sessions[k];
  db.sessions[hash(token)] = { user: user.id, until: Date.now() + 7 * 864e5 };
  try { await save(); } catch { return res.status(500).json({ error: 'Could not save. Try again.' }); }
  res.cookie('sid', token, { httpOnly: true, sameSite: 'lax', secure: BASE.startsWith('https'), maxAge: 7 * 864e5 });
  res.json({ ok: true });
});

app.post('/api/logout', (req, res) => {
  const t = cookie(req); if (t) { delete db.sessions[hash(t)]; save().catch(() => {}); }
  res.clearCookie('sid'); res.json({ ok: true });
});

app.get('/api/me', auth, (req, res) => res.json({ id: req.user.id, email: req.user.email }));

// Saved lesson plans and answer sheets, per user
const list = (req, res, next) => ['plans', 'exams'].includes(req.params.kind) ? next() : res.sendStatus(404);
app.get('/api/data/:kind', auth, list, (req, res) => res.json(req.user.data[req.params.kind] || []));
app.put('/api/data/:kind', auth, list, async (req, res) => {
  if (!Array.isArray(req.body) || req.body.length > 100) return res.status(400).json({ error: 'You can keep up to 100 items.' });
  req.user.data[req.params.kind] = req.body;
  try { await save(); res.json({ ok: true }); } catch { res.status(500).json({ error: 'Could not save. Try again.' }); }
});

const page = name => path.join(__dirname, name);
app.get('/', (req, res) => current(req) ? res.redirect('/app') : res.sendFile(page('public/index.html')));
app.get('/app', (req, res) => current(req) ? res.sendFile(page('private/app.html')) : res.redirect('/'));
app.get('/whiteboard', (req, res) => current(req) ? res.sendFile(page('private/whiteboard.html')) : res.redirect('/'));
app.use(express.static(page('public')));

load().then(() => app.listen(PORT, () => console.log(`Gryffindor Teacher Tool is running at ${BASE}`)))
  .catch(e => { console.error('Database error:', e.message); process.exit(1); });
