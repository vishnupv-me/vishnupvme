/**
 * Vishnu P V — Full-Stack Portfolio Backend (Node.js + Express)
 * Supports:
 *  - Persistent cross-device JSON DB (data/db.json) + optional Supabase PostgreSQL REST sync
 *  - /me Admin Panel route & HMAC-SHA256 signed auth tokens
 *  - Cross-device PulsePay Expense Tracker accounts (username + salted SHA-256 PIN)
 *  - Game Leaderboard High Scores (TypeRush, Orbit Breaker, etc.)
 *  - VPI AI Assistant proxy (/api/ai/chat) -> Gemini 2.5 Flash / Groq Llama 3.3 / OpenAI
 *  - Auto-Email Contact Form (/api/contact) -> Nodemailer Gmail/SMTP + saved inbox
 */
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const nodemailer = require('nodemailer');

const app = express();
const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || 'change_this_secret_in_env_vishnu_2026';
const DEFAULT_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'vishnu@2026';

const DATA_DIR = path.join(__dirname, 'data');
const DB_FILE = path.join(DATA_DIR, 'db.json');
const PUBLIC_DIR = path.join(__dirname, 'public');
const UPLOADS_DIR = path.join(PUBLIC_DIR, 'uploads');

fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(UPLOADS_DIR, { recursive: true });

app.use(cors({ origin: process.env.CORS_ORIGIN || '*' }));
app.use(express.json({ limit: '15mb' }));
app.use(express.static(PUBLIC_DIR));

/* ---------------- Crypto & Token Helpers ---------------- */
function sha256(str) {
  return crypto.createHash('sha256').update(String(str)).digest('hex');
}

function signToken(payload, expiresInSec = 60 * 60 * 24 * 7) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + expiresInSec };
  const encoded = Buffer.from(JSON.stringify(body)).toString('base64url');
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(encoded).digest('base64url');
  return `${encoded}.${sig}`;
}

function verifyToken(token) {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = crypto.createHmac('sha256', JWT_SECRET).update(encoded).digest('base64url');
  if (sig.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function bearerToken(req) {
  const h = req.headers.authorization || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

function requireAdmin(req, res, next) {
  const p = verifyToken(bearerToken(req));
  if (!p || p.role !== 'admin') return res.status(401).json({ error: 'Unauthorized admin token' });
  req.admin = p;
  next();
}

function requireExpenseUser(req, res, next) {
  const p = verifyToken(bearerToken(req));
  if (!p || p.role !== 'pulsepay' || !p.username) return res.status(401).json({ error: 'Sign in required' });
  req.ppUser = p.username;
  next();
}

/* ---------------- Persistent DB (JSON + Optional Supabase Sync) ---------------- */
const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_KEY = process.env.SUPABASE_SERVICE_KEY || '';
const USE_SUPABASE = Boolean(SUPABASE_URL && SUPABASE_KEY);

async function sbFetch(table, query = '', options = {}) {
  const url = `${SUPABASE_URL}/rest/v1/${table}${query}`;
  const authHeaders = SUPABASE_KEY.startsWith('sb_secret_')
    ? { apikey: SUPABASE_KEY }
    : { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` };
  const resp = await fetch(url, {
    ...options,
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {})
    }
  });
  if (!resp.ok) {
    const txt = await resp.text();
    throw new Error(`Supabase ${table}: ${resp.status} ${txt}`);
  }
  const text = await resp.text();
  return text ? JSON.parse(text) : null;
}

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    const init = {
      adminPasswordHash: sha256(DEFAULT_ADMIN_PASSWORD),
      siteData: null,
      users: {},
      expenses: {},
      scores: {},
      messages: [],
      chatLogs: []
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(init, null, 2));
    return init;
  }
  return JSON.parse(fs.readFileSync(DB_FILE, 'utf8'));
}

function saveDb(db) {
  const tmp = DB_FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2));
  fs.renameSync(tmp, DB_FILE);
}

/* ---------------- Nodemailer Auto-Email Helper ---------------- */
function getTransporter() {
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return null;
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: Number(process.env.SMTP_PORT || 465),
    secure: String(process.env.SMTP_SECURE || 'true') === 'true',
    auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
  });
}

/* ---------------- Health Check ---------------- */
app.get('/api/health', (req, res) => {
  res.json({ ok: true, database: USE_SUPABASE ? 'supabase+json' : 'local-json', time: new Date().toISOString() });
});

/* ---------------- 1. Site CMS Config (/api/site) ---------------- */
app.get('/api/site', async (req, res) => {
  try {
    if (USE_SUPABASE) {
      const rows = await sbFetch('site_config', '?id=eq.main&select=payload');
      if (rows && rows[0] && rows[0].payload) {
        const clean = { ...rows[0].payload };
        if (clean.vpi) clean.vpi = { ...clean.vpi, apiKey: '' };
        return res.json(clean);
      }
    }
    const db = loadDb();
    if (!db.siteData) return res.json({});
    const clean = { ...db.siteData };
    if (clean.vpi) clean.vpi = { ...clean.vpi, apiKey: '' };
    res.json(clean);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/site', requireAdmin, async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') return res.status(400).json({ error: 'Invalid payload' });
    const db = loadDb();
    db.siteData = payload;
    if (payload.security && payload.security.passwordHash) {
      db.adminPasswordHash = payload.security.passwordHash;
    }
    saveDb(db);

    if (USE_SUPABASE) {
      await sbFetch('site_config', '?on_conflict=id', {
        method: 'POST',
        prefer: 'resolution=merge-duplicates',
        body: JSON.stringify({ id: 'main', payload, updated_at: new Date().toISOString() })
      });
    }
    res.json({ ok: true, synced: USE_SUPABASE ? 'supabase' : 'json' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------- 2. Admin Auth (/me) ---------------- */
app.post('/api/auth/login', (req, res) => {
  const { password } = req.body || {};
  if (!password) return res.status(400).json({ error: 'Password required' });
  const db = loadDb();
  const expected = db.adminPasswordHash || sha256(DEFAULT_ADMIN_PASSWORD);
  if (sha256(password) !== expected) {
    return res.status(401).json({ error: 'Invalid password' });
  }
  const token = signToken({ role: 'admin' });
  res.json({ ok: true, token });
});

app.post('/api/auth/change-password', requireAdmin, (req, res) => {
  const { currentPassword, newPassword } = req.body || {};
  if (!newPassword || String(newPassword).length < 4) {
    return res.status(400).json({ error: 'New password must be at least 4 characters' });
  }
  const db = loadDb();
  if (sha256(currentPassword || '') !== db.adminPasswordHash) {
    return res.status(401).json({ error: 'Current password incorrect' });
  }
  db.adminPasswordHash = sha256(newPassword);
  if (db.siteData && db.siteData.security) db.siteData.security.passwordHash = db.adminPasswordHash;
  saveDb(db);
  res.json({ ok: true });
});

/* ---------------- 3. Image Upload (/api/upload) ---------------- */
app.post('/api/upload', requireAdmin, (req, res) => {
  const { filename, dataUrl } = req.body || {};
  const match = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp);base64,(.+)$/i);
  if (!match) return res.status(400).json({ error: 'Invalid image dataUrl' });
  const ext = match[1].toLowerCase() === 'jpeg' ? 'jpg' : match[1].toLowerCase();
  const safe = `${Date.now()}-${String(filename || 'img').replace(/[^a-z0-9_-]/gi, '').slice(0, 24)}.${ext}`;
  fs.writeFileSync(path.join(UPLOADS_DIR, safe), Buffer.from(match[2], 'base64'));
  res.json({ ok: true, url: `/uploads/${safe}` });
});

/* ---------------- 4. Cross-Device PulsePay Expense Tracker ---------------- */
app.post('/api/expenses/auth', async (req, res) => {
  try {
    const username = String(req.body?.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
    const pin = String(req.body?.pin || '').trim();
    if (!username || pin.length < 4) return res.status(400).json({ error: 'Username and 4+ char PIN required' });

    if (USE_SUPABASE) {
      const existing = await sbFetch('pulsepay_users', `?username=eq.${encodeURIComponent(username)}`);
      if (existing && existing[0]) {
        const hash = sha256(existing[0].salt + ':' + pin);
        if (hash !== existing[0].pin_hash) return res.status(401).json({ error: 'Wrong PIN for this account' });
      } else {
        const salt = crypto.randomBytes(8).toString('hex');
        await sbFetch('pulsepay_users', '', {
          method: 'POST',
          body: JSON.stringify({ username, salt, pin_hash: sha256(salt + ':' + pin) })
        });
      }
      return res.json({ ok: true, username, token: signToken({ role: 'pulsepay', username }, 60 * 60 * 24 * 30) });
    }

    const db = loadDb();
    if (db.users[username]) {
      const u = db.users[username];
      if (sha256(u.salt + ':' + pin) !== u.pinHash) return res.status(401).json({ error: 'Wrong PIN for this account' });
    } else {
      const salt = crypto.randomBytes(8).toString('hex');
      db.users[username] = { salt, pinHash: sha256(salt + ':' + pin), createdAt: new Date().toISOString() };
      db.expenses[username] = [];
      saveDb(db);
    }
    res.json({ ok: true, username, token: signToken({ role: 'pulsepay', username }, 60 * 60 * 24 * 30) });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/expenses', requireExpenseUser, async (req, res) => {
  try {
    if (USE_SUPABASE) {
      const rows = await sbFetch('pulsepay_expenses', `?username=eq.${encodeURIComponent(req.ppUser)}&order=created_at.desc`);
      return res.json(rows || []);
    }
    const db = loadDb();
    res.json(db.expenses[req.ppUser] || []);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/expenses', requireExpenseUser, async (req, res) => {
  try {
    const entry = {
      id: req.body?.id || ('tx-' + Date.now().toString(36) + crypto.randomBytes(2).toString('hex')),
      username: req.ppUser,
      title: String(req.body?.title || '').trim().slice(0, 120),
      amount: Number(req.body?.amount || 0),
      type: req.body?.type === 'income' ? 'income' : 'expense',
      category: String(req.body?.category || 'Other').slice(0, 48),
      date: String(req.body?.date || new Date().toLocaleDateString('en-IN'))
    };
    if (!entry.title || entry.amount <= 0) return res.status(400).json({ error: 'Valid title & positive amount required' });

    if (USE_SUPABASE) {
      await sbFetch('pulsepay_expenses', '', { method: 'POST', body: JSON.stringify(entry) });
      return res.status(201).json(entry);
    }
    const db = loadDb();
    db.expenses[req.ppUser] = db.expenses[req.ppUser] || [];
    db.expenses[req.ppUser].unshift(entry);
    saveDb(db);
    res.status(201).json(entry);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.put('/api/expenses/:id', requireExpenseUser, async (req, res) => {
  try {
    const id = req.params.id;
    const patch = {
      title: String(req.body?.title || '').trim().slice(0, 120),
      amount: Number(req.body?.amount || 0),
      type: req.body?.type === 'income' ? 'income' : 'expense',
      category: String(req.body?.category || 'Other').slice(0, 48)
    };
    if (!patch.title || patch.amount <= 0) return res.status(400).json({ error: 'Valid title & amount required' });
    if (USE_SUPABASE) {
      await sbFetch('pulsepay_expenses', `?id=eq.${encodeURIComponent(id)}&username=eq.${encodeURIComponent(req.ppUser)}`, {
        method: 'PATCH', body: JSON.stringify(patch)
      });
      return res.json({ ok: true, id, ...patch });
    }
    const db = loadDb();
    const list = db.expenses[req.ppUser] || [];
    const idx = list.findIndex(x => x.id === id);
    if (idx < 0) return res.status(404).json({ error: 'Entry not found' });
    list[idx] = { ...list[idx], ...patch };
    saveDb(db);
    res.json(list[idx]);
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.delete('/api/expenses/:id', requireExpenseUser, async (req, res) => {
  try {
    const id = req.params.id;
    if (USE_SUPABASE) {
      await sbFetch('pulsepay_expenses', `?id=eq.${encodeURIComponent(id)}&username=eq.${encodeURIComponent(req.ppUser)}`, { method: 'DELETE' });
      return res.json({ ok: true });
    }
    const db = loadDb();
    db.expenses[req.ppUser] = (db.expenses[req.ppUser] || []).filter(x => x.id !== id);
    saveDb(db);
    res.json({ ok: true });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------- 5. Game High Scores ---------------- */
app.get('/api/scores/:game', async (req, res) => {
  const db = loadDb();
  res.json((db.scores[req.params.game] || []).slice(0, 15));
});

app.post('/api/scores', async (req, res) => {
  const { game, score, player } = req.body || {};
  if (!game || typeof score !== 'number') return res.status(400).json({ error: 'game and numeric score required' });
  const db = loadDb();
  db.scores[game] = db.scores[game] || [];
  db.scores[game].push({ player: String(player || 'Player').slice(0, 24), score, date: new Date().toISOString() });
  db.scores[game].sort((a, b) => b.score - a.score);
  db.scores[game] = db.scores[game].slice(0, 25);
  saveDb(db);
  res.json({ ok: true, top: db.scores[game].slice(0, 10) });
});

/* ---------------- 6. VPI AI Assistant Backend (/api/ai/chat) ---------------- */
app.post('/api/ai/chat', async (req, res) => {
  const { message, history = [], systemPrompt = '' } = req.body || {};
  if (!message) return res.status(400).json({ error: 'message required' });

  try {
    let reply = '';
    let provider = 'Built-in';

    if (process.env.GEMINI_API_KEY) {
      const model = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
      const contents = [
        ...history.slice(-10).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.text || '') }] })),
        { role: 'user', parts: [{ text: String(message) }] }
      ];
      const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${process.env.GEMINI_API_KEY}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents })
      });
      const d = await r.json();
      reply = d?.candidates?.[0]?.content?.parts?.[0]?.text || '';
      if (!reply) throw new Error(d?.error?.message || `Gemini HTTP ${r.status}`);
      provider = 'Gemini 2.5';
    } else if (process.env.GROQ_API_KEY) {
      const msgs = [
        { role: 'system', content: systemPrompt },
        ...history.slice(-10).map(m => ({ role: m.role, content: String(m.text || '') })),
        { role: 'user', content: String(message) }
      ];
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${process.env.GROQ_API_KEY}` },
        body: JSON.stringify({ model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile', messages: msgs })
      });
      const d = await r.json();
      reply = d?.choices?.[0]?.message?.content || '';
      if (!reply) throw new Error(d?.error?.message || `Groq HTTP ${r.status}`);
      provider = 'Groq Llama 3.3';
    } else {
      return res.status(503).json({ error: 'Add GEMINI_API_KEY or GROQ_API_KEY in server .env to enable live LLM replies.' });
    }

    const db = loadDb();
    db.chatLogs.unshift({ message: String(message).slice(0, 300), provider, at: new Date().toISOString() });
    db.chatLogs = db.chatLogs.slice(0, 100);
    saveDb(db);

    res.json({ ok: true, reply, provider });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

/* ---------------- 7. Contact Form + Auto-Email (/api/contact) ---------------- */
app.post('/api/contact', async (req, res) => {
  try {
    const entry = {
      id: 'msg-' + Date.now().toString(36),
      inquiryType: String(req.body?.inquiryType || 'General Inquiry'),
      timeline: String(req.body?.timeline || ''),
      scope: String(req.body?.scope || ''),
      name: String(req.body?.name || '').trim(),
      email: String(req.body?.email || '').trim(),
      subject: String(req.body?.subject || '').trim(),
      message: String(req.body?.message || '').trim(),
      date: new Date().toISOString()
    };
    if (!entry.name || !entry.email || !entry.message) {
      return res.status(400).json({ error: 'name, email, and message are required' });
    }

    const db = loadDb();
    db.messages.unshift(entry);
    saveDb(db);

    if (USE_SUPABASE) {
      await sbFetch('contact_messages', '', { method: 'POST', body: JSON.stringify(entry) }).catch(() => {});
    }

    let emailed = false;
    const transporter = getTransporter();
    const toAddr = process.env.CONTACT_TO_EMAIL || process.env.SMTP_USER;
    if (transporter && toAddr) {
      await transporter.sendMail({
        from: `"Vishnu Portfolio" <${process.env.SMTP_USER}>`,
        to: toAddr,
        replyTo: entry.email,
        subject: `[${entry.inquiryType}] ${entry.subject || 'New Portfolio Inquiry'}`,
        text: `Category: ${entry.inquiryType}\nTimeline: ${entry.timeline || 'N/A'}\nScope: ${entry.scope || 'N/A'}\nFrom: ${entry.name} (${entry.email})\n\n${entry.message}`,
        html: `<h2>New Portfolio Inquiry</h2><p><strong>Category:</strong> ${entry.inquiryType}</p><p><strong>Timeline:</strong> ${entry.timeline || 'N/A'}</p><p><strong>Scope:</strong> ${entry.scope || 'N/A'}</p><p><strong>From:</strong> ${entry.name} (&lt;${entry.email}&gt;)</p><hr/><p>${entry.message.replace(/\n/g, '<br/>')}</p>`
      });
      emailed = true;
    }

    res.status(201).json({ ok: true, id: entry.id, emailed });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/messages', requireAdmin, (req, res) => {
  res.json(loadDb().messages || []);
});

app.delete('/api/messages/:id', requireAdmin, (req, res) => {
  const db = loadDb();
  db.messages = (db.messages || []).filter(m => m.id !== req.params.id);
  saveDb(db);
  res.json({ ok: true });
});

/* ---------------- Direct /me & SPA Fallback ---------------- */
app.get(['/me', '/me/'], (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.get('*', (req, res) => {
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

app.listen(PORT, () => {
  console.log(`Vishnu P V Portfolio Server running on http://localhost:${PORT}`);
  console.log(`Admin Panel: http://localhost:${PORT}/me`);
});
