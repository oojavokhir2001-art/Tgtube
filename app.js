const tg = window.Telegram.WebApp;
tg.ready(); tg.expand();
const $ = id => document.getElementById(id);
let items = [], queue = [], index = -1, next = null, query = {}, queueQuery = {}, queueNext = null;
let player, ready = false, request = 0, connected = false;

async function api(path, body) {
  const r = await fetch(path, { method: body ? 'POST' : 'GET', headers: { 'x-init-data': tg.initData, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  const d = await r.json();
  if (!r.ok) throw new Error(d.error);
  return d;
}
const decode = s => new DOMParser().parseFromString(s, 'text/html').documentElement.textContent;

async function load(append) {
  const mine = ++request;
  $('msg').textContent = 'Loading…'; $('more').hidden = true;
  if (!append) { items = []; $('list').replaceChildren(); }
  try {
    const d = await api('/api/videos?' + new URLSearchParams({ ...query, ...(append && { page: next }) }));
    if (mine !== request) return;
    next = d.next;
    for (const v of d.items) {
      v.title = decode(v.title); items.push(v);
      const card = document.createElement('button');
      card.className = 'card'; card.dataset.id = v.id;
      const img = Object.assign(document.createElement('img'), { src: v.thumb, alt: '', loading: 'lazy' });
      const title = Object.assign(document.createElement('b'), { textContent: v.title });
      const meta = Object.assign(document.createElement('span'), { textContent: `${decode(v.channel)}, ${new Date(v.date).toLocaleDateString()}` });
      card.append(img, title, meta);
      card.onclick = () => { queue = [...items]; queueQuery = query; queueNext = next; play(queue.findIndex(x => x.id === v.id)); };
      $('list').append(card);
    }
    $('msg').textContent = items.length ? '' : 'No videos found. Try another search.';
    $('more').hidden = !next;
  } catch (e) { if (mine === request) $('msg').textContent = e.message; }
}

function mark() { document.querySelectorAll('.card').forEach(c => c.classList.toggle('playing', c.dataset.id === queue[index]?.id)); }
function play(i) {
  index = i; const v = queue[i];
  $('watch').hidden = false; $('title').textContent = v.title; mark();
  if (ready) return player.loadVideoById(v.id);
  if (!player && window.YT?.Player) player = new YT.Player('player', {
    videoId: v.id, playerVars: { autoplay: 1, playsinline: 1, rel: 0 },
    events: {
      onReady: () => { ready = true; player.loadVideoById(queue[index].id); },
      onStateChange: e => { if (e.data === YT.PlayerState.ENDED && $('auto').checked) advance(); },
      onError: () => { if ($('auto').checked) advance(); }
    }
  });
}
let advancing = false;
async function advance() {
  if (advancing) return;
  advancing = true;
  try {
    if (index + 1 >= queue.length && queueNext) {
      const d = await api('/api/videos?' + new URLSearchParams({ ...queueQuery, page: queueNext }));
      queueNext = d.next;
      queue.push(...d.items.map(v => ({ ...v, title: decode(v.title) })));
    }
    if (index + 1 < queue.length) play(index + 1);
  } catch (e) { $('msg').textContent = e.message; }
  advancing = false;
}

function account(state) { connected = state; $('account').textContent = state ? 'Disconnect' : 'Connect Google'; }
$('account').onclick = async () => {
  try {
    if (connected) { await api('/api/auth/logout', {}); account(false); if (query.feed) load(); return; }
    const { url } = await api('/api/auth/url', {});
    $('confirm').hidden = false; tg.openLink(url);
  } catch (e) { $('msg').textContent = e.message; }
};
$('confirm').onsubmit = async e => {
  e.preventDefault();
  try { await api('/api/auth/confirm', { code: $('code').value.trim() }); $('confirm').hidden = true; account(true); load(); }
  catch (err) { $('msg').textContent = err.message; }
};
$('search').onsubmit = e => { e.preventDefault(); const q = $('q').value.trim(); query = q ? { q } : {}; $('q').blur(); load(); };
document.querySelectorAll('nav button').forEach(b => b.onclick = () => {
  document.querySelectorAll('nav button').forEach(x => x.classList.toggle('on', x === b));
  query = b.dataset.feed === 'liked' ? { feed: 'liked' } : {}; $('q').value = ''; load();
});
$('next').onclick = advance;
$('more').onclick = () => load(true);
api('/api/auth/status').then(d => account(d.connected)).catch(() => {});
load();
