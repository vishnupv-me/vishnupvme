/**
 * Vishnu P V — 24/7 Always-On Portfolio Backend (Cloudflare Worker + Supabase)
 * Zero cold starts, never sleeps, 100,000 free requests/day.
 *
 * REQUIRED ENVIRONMENT VARIABLES / SECRETS IN CLOUDFLARE WORKER:
 *   SUPABASE_URL          = https://uugkqibypcrddoabezmz.supabase.co
 *   SUPABASE_SERVICE_KEY  = your sb_secret_... key from Supabase
 *   ADMIN_PASSWORD        = vishnu@2026 (or your custom fixed password)
 *   JWT_SECRET            = any long random secret string (20+ chars)
 *   GEMINI_API_KEY        = your Google AI Studio key (or GROQ_API_KEY)
 *
 * OPTIONAL AUTO-EMAIL SECRETS (pick one):
 *   RESEND_API_KEY        = re_... (free at resend.com) + CONTACT_TO_EMAIL = your@gmail.com
 *   WEB3FORMS_KEY         = your Web3Forms public access key
 */

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' }
  });
}

async function sha256Hex(str) {
  const bytes = new TextEncoder().encode(String(str));
  const buf = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function b64urlEncode(bytesOrStr) {
  const bytes = typeof bytesOrStr === 'string' ? new TextEncoder().encode(bytesOrStr) : new Uint8Array(bytesOrStr);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64urlDecodeStr(b64) {
  const pad = b64.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((b64.length + 3) % 4);
  const bin = atob(pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

async function hmacSign(secret, dataStr) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(dataStr));
  return b64urlEncode(sig);
}

async function signToken(payload, secret, ttlSec = 60 * 60 * 24 * 7) {
  const body = { ...payload, exp: Math.floor(Date.now() / 1000) + ttlSec };
  const encoded = b64urlEncode(JSON.stringify(body));
  const sig = await hmacSign(secret, encoded);
  return `${encoded}.${sig}`;
}

async function verifyToken(token, secret) {
  if (!token || !token.includes('.')) return null;
  const [encoded, sig] = token.split('.');
  const expected = await hmacSign(secret, encoded);
  if (sig !== expected) return null;
  try {
    const payload = JSON.parse(b64urlDecodeStr(encoded));
    if (payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null;
    return payload;
  } catch {
    return null;
  }
}

function getBearer(request) {
  const h = request.headers.get('Authorization') || '';
  return h.startsWith('Bearer ') ? h.slice(7).trim() : '';
}

async function sbFetch(env, table, query = '', options = {}) {
  const baseUrl = String(env.SUPABASE_URL || '').replace(/\/+$/, '');
  const key = String(env.SUPABASE_SERVICE_KEY || '').trim();
  if (!baseUrl || !key) throw new Error('SUPABASE_URL or SUPABASE_SERVICE_KEY missing in Worker Variables');

  const authHeaders = key.startsWith('sb_secret_')
    ? { apikey: key }
    : { apikey: key, Authorization: `Bearer ${key}` };

  const resp = await fetch(`${baseUrl}/rest/v1/${table}${query}`, {
    ...options,
    headers: {
      ...authHeaders,
      'Content-Type': 'application/json',
      Prefer: options.prefer || 'return=representation',
      ...(options.headers || {})
    }
  });
  const txt = await resp.text();
  if (!resp.ok) throw new Error(`Supabase ${table} (${resp.status}): ${txt}`);
  return txt ? JSON.parse(txt) : null;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);
    const pathname = url.pathname.replace(/\/+$/, '') || '/';
    const secret = env.JWT_SECRET || 'vishnu_default_jwt_secret_change_me';
    const defaultPw = env.ADMIN_PASSWORD || 'vishnu@2026';

    try {
      // 1. Health Check
      if (pathname === '/' || pathname === '/api/health') {
        return json({ ok: true, runtime: 'cloudflare-worker-24x7', database: 'supabase', time: new Date().toISOString() });
      }

      // 2. Site Config (GET / PUT /api/site)
      if (pathname === '/api/site' && request.method === 'GET') {
        const rows = await sbFetch(env, 'site_config', '?id=eq.main&select=payload');
        const payload = rows && rows[0] && rows[0].payload ? { ...rows[0].payload } : {};
        if (payload.vpi) payload.vpi = { ...payload.vpi, apiKey: '' };
        return json(payload);
      }

      if (pathname === '/api/site' && request.method === 'PUT') {
        const admin = await verifyToken(getBearer(request), secret);
        if (!admin || admin.role !== 'admin') return json({ error: 'Unauthorized' }, 401);
        const payload = await request.json();
        await sbFetch(env, 'site_config', '?on_conflict=id', {
          method: 'POST',
          prefer: 'resolution=merge-duplicates',
          body: JSON.stringify({ id: 'main', payload, updated_at: new Date().toISOString() })
        });
        return json({ ok: true, synced: 'supabase' });
      }

      // 3. Admin Auth (POST /api/auth/login)
      if (pathname === '/api/auth/login' && request.method === 'POST') {
        const { password } = await request.json();
        if (!password) return json({ error: 'Password required' }, 400);

        let expectedHash = await sha256Hex(defaultPw);
        try {
          const rows = await sbFetch(env, 'site_config', '?id=eq.main&select=payload');
          const savedHash = rows?.[0]?.payload?.security?.passwordHash;
          if (savedHash) expectedHash = savedHash;
        } catch {}

        if ((await sha256Hex(password)) !== expectedHash) {
          return json({ error: 'Invalid password' }, 401);
        }
        const token = await signToken({ role: 'admin' }, secret);
        return json({ ok: true, token });
      }

      // 4. PulsePay Auth & Expenses CRUD
      if (pathname === '/api/expenses/auth' && request.method === 'POST') {
        const body = await request.json();
        const username = String(body?.username || '').trim().toLowerCase().replace(/[^a-z0-9._-]/g, '');
        const pin = String(body?.pin || '').trim();
        if (!username || pin.length < 4) return json({ error: 'Username and 4+ char PIN required' }, 400);

        const existing = await sbFetch(env, 'pulsepay_users', `?username=eq.${encodeURIComponent(username)}`);
        if (existing && existing[0]) {
          const hash = await sha256Hex(`${existing[0].salt}:${pin}`);
          if (hash !== existing[0].pin_hash) return json({ error: 'Wrong PIN for this account' }, 401);
        } else {
          const saltBytes = crypto.getRandomValues(new Uint8Array(8));
          const salt = Array.from(saltBytes).map(b => b.toString(16).padStart(2, '0')).join('');
          const pin_hash = await sha256Hex(`${salt}:${pin}`);
          await sbFetch(env, 'pulsepay_users', '', {
            method: 'POST',
            body: JSON.stringify({ username, salt, pin_hash })
          });
        }
        const token = await signToken({ role: 'pulsepay', username }, secret, 60 * 60 * 24 * 30);
        return json({ ok: true, username, token });
      }

      if (pathname === '/api/expenses' && request.method === 'GET') {
        const u = await verifyToken(getBearer(request), secret);
        if (!u || u.role !== 'pulsepay') return json({ error: 'Sign in required' }, 401);
        const rows = await sbFetch(env, 'pulsepay_expenses', `?username=eq.${encodeURIComponent(u.username)}&order=created_at.desc`);
        return json(rows || []);
      }

      if (pathname === '/api/expenses' && request.method === 'POST') {
        const u = await verifyToken(getBearer(request), secret);
        if (!u || u.role !== 'pulsepay') return json({ error: 'Sign in required' }, 401);
        const body = await request.json();
        const entry = {
          id: body?.id || ('tx-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6)),
          username: u.username,
          title: String(body?.title || '').trim().slice(0, 120),
          amount: Number(body?.amount || 0),
          type: body?.type === 'income' ? 'income' : 'expense',
          category: String(body?.category || 'Other').slice(0, 48),
          date: String(body?.date || new Date().toLocaleDateString('en-IN'))
        };
        if (!entry.title || entry.amount <= 0) return json({ error: 'Valid title & positive amount required' }, 400);
        await sbFetch(env, 'pulsepay_expenses', '', { method: 'POST', body: JSON.stringify(entry) });
        return json(entry, 201);
      }

      if (pathname.startsWith('/api/expenses/') && request.method === 'PUT') {
        const u = await verifyToken(getBearer(request), secret);
        if (!u || u.role !== 'pulsepay') return json({ error: 'Sign in required' }, 401);
        const id = decodeURIComponent(pathname.slice('/api/expenses/'.length));
        const body = await request.json();
        const patch = {
          title: String(body?.title || '').trim().slice(0, 120),
          amount: Number(body?.amount || 0),
          type: body?.type === 'income' ? 'income' : 'expense',
          category: String(body?.category || 'Other').slice(0, 48)
        };
        if (!patch.title || patch.amount <= 0) return json({ error: 'Valid title & amount required' }, 400);
        await sbFetch(env, 'pulsepay_expenses', `?id=eq.${encodeURIComponent(id)}&username=eq.${encodeURIComponent(u.username)}`, {
          method: 'PATCH',
          body: JSON.stringify(patch)
        });
        return json({ ok: true, id, ...patch });
      }

      if (pathname.startsWith('/api/expenses/') && request.method === 'DELETE') {
        const u = await verifyToken(getBearer(request), secret);
        if (!u || u.role !== 'pulsepay') return json({ error: 'Sign in required' }, 401);
        const id = decodeURIComponent(pathname.slice('/api/expenses/'.length));
        await sbFetch(env, 'pulsepay_expenses', `?id=eq.${encodeURIComponent(id)}&username=eq.${encodeURIComponent(u.username)}`, {
          method: 'DELETE'
        });
        return json({ ok: true });
      }

      // 5. Game High Scores
      if (pathname.startsWith('/api/scores/') && request.method === 'GET') {
        const game = decodeURIComponent(pathname.slice('/api/scores/'.length));
        const rows = await sbFetch(env, 'game_scores', `?game=eq.${encodeURIComponent(game)}&order=score.desc&limit=15`);
        return json(rows || []);
      }

      if (pathname === '/api/scores' && request.method === 'POST') {
        const body = await request.json();
        if (!body?.game || typeof body?.score !== 'number') return json({ error: 'game and score required' }, 400);
        await sbFetch(env, 'game_scores', '', {
          method: 'POST',
          body: JSON.stringify({ game: String(body.game), player: String(body.player || 'Visitor').slice(0, 24), score: Math.round(body.score) })
        });
        return json({ ok: true });
      }

      // 6. VPI AI Chat (POST /api/ai/chat)
      if (pathname === '/api/ai/chat' && request.method === 'POST') {
        const { message, history = [], systemPrompt = '' } = await request.json();
        if (!message) return json({ error: 'message required' }, 400);

        if (env.GEMINI_API_KEY) {
          const model = env.GEMINI_MODEL || 'gemini-2.5-flash';
          const contents = [
            ...history.slice(-10).map(m => ({ role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.text || '') }] })),
            { role: 'user', parts: [{ text: String(message) }] }
          ];
          const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${env.GEMINI_API_KEY}`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: systemPrompt }] }, contents })
          });
          const d = await r.json();
          const reply = d?.candidates?.[0]?.content?.parts?.[0]?.text;
          if (!reply) throw new Error(d?.error?.message || `Gemini HTTP ${r.status}`);
          return json({ ok: true, reply, provider: 'Gemini 2.5 (24/7)' });
        }

        if (env.GROQ_API_KEY) {
          const messages = [
            { role: 'system', content: systemPrompt },
            ...history.slice(-10).map(m => ({ role: m.role, content: String(m.text || '') })),
            { role: 'user', content: String(message) }
          ];
          const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.GROQ_API_KEY}` },
            body: JSON.stringify({ model: env.GROQ_MODEL || 'llama-3.3-70b-versatile', messages })
          });
          const d = await r.json();
          const reply = d?.choices?.[0]?.message?.content;
          if (!reply) throw new Error(d?.error?.message || `Groq HTTP ${r.status}`);
          return json({ ok: true, reply, provider: 'Groq Llama 3.3 (24/7)' });
        }

        return json({ error: 'Add GEMINI_API_KEY or GROQ_API_KEY secret in Cloudflare Worker.' }, 503);
      }

      // 7. Contact Form + Optional Auto-Email (POST /api/contact)
      if (pathname === '/api/contact' && request.method === 'POST') {
        const body = await request.json();
        const entry = {
          id: 'msg-' + Date.now().toString(36),
          inquiry_type: String(body?.inquiryType || 'General Inquiry'),
          timeline: String(body?.timeline || ''),
          scope: String(body?.scope || ''),
          name: String(body?.name || '').trim(),
          email: String(body?.email || '').trim(),
          subject: String(body?.subject || '').trim(),
          message: String(body?.message || '').trim()
        };
        if (!entry.name || !entry.email || !entry.message) return json({ error: 'name, email, message required' }, 400);

        await sbFetch(env, 'contact_messages', '', { method: 'POST', body: JSON.stringify(entry) });

        let emailed = false;
        if (env.RESEND_API_KEY && env.CONTACT_TO_EMAIL) {
          const er = await fetch('https://api.resend.com/emails', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${env.RESEND_API_KEY}` },
            body: JSON.stringify({
              from: 'Vishnu Portfolio <onboarding@resend.dev>',
              to: [env.CONTACT_TO_EMAIL],
              reply_to: entry.email,
              subject: `[${entry.inquiry_type}] ${entry.subject || 'Portfolio Inquiry'}`,
              text: `Category: ${entry.inquiry_type}\nTimeline: ${entry.timeline}\nScope: ${entry.scope}\nFrom: ${entry.name} (${entry.email})\n\n${entry.message}`
            })
          });
          if (er.ok) emailed = true;
        } else if (env.WEB3FORMS_KEY) {
          const wr = await fetch('https://api.web3forms.com/submit', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
            body: JSON.stringify({
              access_key: env.WEB3FORMS_KEY,
              subject: `[${entry.inquiry_type}] ${entry.subject}`,
              replyto: entry.email,
              name: entry.name,
              email: entry.email,
              message: `Category: ${entry.inquiry_type}\nTimeline: ${entry.timeline}\nScope: ${entry.scope}\n\n${entry.message}`
            })
          });
          const wd = await wr.json().catch(() => ({}));
          if (wr.ok && wd.success) emailed = true;
        }

        return json({ ok: true, id: entry.id, emailed }, 201);
      }

      if (pathname === '/api/messages' && request.method === 'GET') {
        const admin = await verifyToken(getBearer(request), secret);
        if (!admin || admin.role !== 'admin') return json({ error: 'Unauthorized' }, 401);
        const rows = await sbFetch(env, 'contact_messages', '?order=date.desc&limit=100');
        return json(rows || []);
      }

      return json({ error: 'Not found' }, 404);
    } catch (err) {
      return json({ error: err.message }, 500);
    }
  }
};