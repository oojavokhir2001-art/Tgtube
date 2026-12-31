import express from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';

const { BOT_TOKEN, PUBLIC_URL, YOUTUBE_API_KEY, GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, PORT = 3000 } = process.env;
if (!BOT_TOKEN || !PUBLIC_URL || !YOUTUBE_API_KEY) throw new Error('Set BOT_TOKEN, PUBLIC_URL and YOUTUBE_API_KEY in .env');
const BASE = PUBLIC_URL.replace(/\/$/, '');
const REDIRECT = `${BASE}/auth/google/callback`;
const hmac = (key, data) => crypto.createHmac('sha256', key).update(data).digest();
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

let tokens = {};
try { tokens = JSON.parse(fs.readFileSync('tokens.json')); } catch {}
const save = () => fs.writeFileSync('tokens.json', JSON.stringify(tokens), { mode: 0o600 });

// Verify that the request really comes from Telegram
function auth(req, res, next) {
  const p = new URLSearchParams(req.get('x-init-data') || '');
  const hash = p.get('hash') || '';
  p.delete('hash');
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const good = hmac(hmac('WebAppData', BOT_TOKEN), check).toString('hex');
  if (!safeEq(hash, good) || Date.now() / 1000 - p.get('auth_date') > 86400)
    return res.status(401).json({ error: 'Open this app from your Telegram bot.' });
  req.uid = String(JSON.parse(p.get('user')).id);
  next();
}

async function json(url, opts) {
  const r = await fetch(url, opts);
  const d = await r.json();
  if (!r.ok) throw new Error(d.error?.message || d.error_description || d.error || r.statusText);
  return d;
}

async function accessToken(uid) {
  const t = tokens[uid];
  if (!t) return null;
  if (Date.now() < t.expires) return t.access;
  try {
    const d = await json('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
      client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET, refresh_token: t.refresh, grant_type: 'refresh_token' }) });
    Object.assign(t, { access: d.access_token, expires: Date.now() + (d.expires_in - 60) * 1000 });
    save();
    return t.access;
  } catch { delete tokens[uid]; save(); return null; }
}

const cache = new Map();
async function youtube(path, params, token) {
  const q = new URLSearchParams(params);
  if (!token) q.set('key', YOUTUBE_API_KEY);
  const id = `${path}?${q}`;
  if (!token && cache.get(id)?.until > Date.now()) return cache.get(id).data;
  const data = await json(`https://www.googleapis.com/youtube/v3/${id}`, token ? { headers: { authorization: `Bearer ${token}` } } : {});
  if (!token) {
    if (cache.size > 500) cache.clear();
    cache.set(id, { data, until: Date.now() + 600000 });
  }
  return data;
}

const app = express();
app.use(express.json());
app.use(express.static('public'));

app.get('/api/videos', auth, async (req, res) => {
  try {
    const { q, feed, page } = req.query;
    const params = { part: 'snippet', maxResults: '20', ...(page && { pageToken: String(page) }) };
    let d;
    if (q) d = await youtube('search', { ...params, q: String(q).slice(0, 100), type: 'video', videoEmbeddable: 'true' });
    else if (feed === 'liked') {
      const token = await accessToken(req.uid);
      if (!token) return res.status(403).json({ error: 'Connect Google to see your liked videos.' });
      d = await youtube('videos', { ...params, myRating: 'like' }, token);
    } else d = await youtube('videos', { ...params, chart: 'mostPopular', regionCode: 'US' });
    res.json({ next: d.nextPageToken || null, items: d.items.map(v => ({
      id: v.id.videoId || v.id, title: v.snippet.title, channel: v.snippet.channelTitle,
      date: v.snippet.publishedAt, thumb: v.snippet.thumbnails.medium?.url })) });
  } catch (e) { console.error(e.message); res.status(502).json({ error: `YouTube request failed: ${e.message}` }); }
});

// Google OAuth. It runs in the phone's browser because Google blocks it inside Telegram's webview.
const states = new Map(), pending = new Map();
app.get('/api/auth/status', auth, (req, res) => res.json({ connected: !!tokens[req.uid] }));
app.post('/api/auth/url', auth, (req, res) => {
  if (!GOOGLE_CLIENT_ID) return res.status(503).json({ error: 'Google sign-in is not set up yet.' });
  const state = crypto.randomBytes(24).toString('hex');
  states.set(state, { uid: req.uid, expires: Date.now() + 600000 });
  res.json({ url: 'https://accounts.google.com/o/oauth2/v2/auth?' + new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID, redirect_uri: REDIRECT, response_type: 'code', access_type: 'offline',
    prompt: 'consent', scope: 'https://www.googleapis.com/auth/youtube.readonly', state }) });
});
app.get('/auth/google/callback', async (req, res) => {
  const s = states.get(req.query.state);
  states.delete(req.query.state);
  if (!s || s.expires < Date.now() || !req.query.code) return res.status(400).send('Sign-in expired or cancelled. Start again in Telegram.');
  try {
    const d = await json('https://oauth2.googleapis.com/token', { method: 'POST', body: new URLSearchParams({
      code: String(req.query.code), client_id: GOOGLE_CLIENT_ID, client_secret: GOOGLE_CLIENT_SECRET,
      redirect_uri: REDIRECT, grant_type: 'authorization_code' }) });
    // The code stops someone else's sign-in link from capturing your account
    const code = String(crypto.randomInt(100000, 1000000));
    pending.set(s.uid, { code, tries: 0, expires: Date.now() + 600000,
      token: { access: d.access_token, refresh: d.refresh_token, expires: Date.now() + (d.expires_in - 60) * 1000 } });
    res.send(`<meta name="viewport" content="width=device-width"><h2>Your code: ${code}</h2><p>Enter it in the TgTube app you started from. Never send it to anyone.</p>`);
  } catch (e) { console.error(e.message); res.status(502).send('Google sign-in failed. Try again.'); }
});
app.post('/api/auth/confirm', auth, (req, res) => {
  const p = pending.get(req.uid);
  if (!p || p.expires < Date.now() || ++p.tries > 5) return res.status(400).json({ error: 'Code expired. Sign in again.' });
  if (p.code !== String(req.body.code)) return res.status(400).json({ error: 'Wrong code.' });
  tokens[req.uid] = p.token; pending.delete(req.uid); save();
  res.json({ connected: true });
});
app.post('/api/auth/logout', auth, async (req, res) => {
  const t = tokens[req.uid];
  if (t) await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', body: new URLSearchParams({ token: t.refresh || t.access }) }).catch(() => {});
  delete tokens[req.uid]; save();
  res.json({ connected: false });
});

// Telegram bot (long polling)
const tg = (method, body) => json(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`,
  { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
async function bot() {
  await tg('deleteWebhook', {});
  await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Watch', web_app: { url: BASE } } });
  let offset = 0;
  for (;;) {
    try {
      const { result } = await tg('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] });
      for (const u of result) {
        offset = u.update_id + 1;
        if (u.message?.chat.type === 'private') await tg('sendMessage', { chat_id: u.message.chat.id, text: 'Tap to start watching.',
          reply_markup: { inline_keyboard: [[{ text: 'Open TgTube', web_app: { url: BASE } }]] } }).catch(e => console.error(e.message));
      }
    } catch (e) { console.error('Bot:', e.message); await new Promise(r => setTimeout(r, 3000)); }
  }
}
app.listen(PORT, () => { console.log(`Listening on ${PORT}`); bot().catch(e => console.error('Bot failed:', e.message)); });
