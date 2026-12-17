let me, page = 'home';
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(Boolean)); return n; };
async function api(url, opt) {
  const r = await fetch(url, opt);
  if (r.status === 401) { location = '/login'; throw 0; }
  const d = await r.json();
  if (!r.ok) { alert(d.error); throw 0; }
  return d;
}
function media(p, extra = {}) {
  if (!p.mime) return null;
  const src = '/media/' + p._id;
  if (/^image\/(jpeg|png|gif|webp)$/.test(p.mime)) return el('img', { src, loading: 'lazy' });
  if (/^video\/(mp4|webm)$/.test(p.mime)) return el('video', { src, controls: true, playsInline: true, preload: 'metadata', ...extra });
  return el('div', { textContent: '📄 ' + (p.filename || 'File') });
}
const name = p => el('a', { className: 'who', onclick: () => show(p.user.username) },
  el('i', { textContent: p.user.username[0].toUpperCase() }), p.user.username);
const act = async (p, path, body) => {
  await api(`/api/posts/${p._id}/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
  story.close(); const y = scrollY; await show(page); scrollTo(0, y);
};
function card(p, cls = 'card') {
  const mine = p.user._id === me.id || me.role === 'admin';
  const liked = p.likes?.includes(me.id);
  return el('article', { className: cls }, name(p), media(p, p.type === 'reel' ? { loop: true, muted: true } : {}),
    el('div', { className: 'row' },
      el('button', { textContent: (liked ? '❤️ ' : '🤍 ') + (p.likes?.length || 0), onclick: () => act(p, 'like') }),
      el('button', { textContent: '💬 ' + (p.comments?.length || 0), onclick: () => { const text = prompt('Comment likho'); if (text) act(p, 'comment', { text }); } }),
      p.mime && el('a', { textContent: '⬇️', title: 'Download', href: `/media/${p._id}?dl=1` }),
      mine && el('button', { textContent: '🗑️', title: 'Delete', onclick: async () => {
        if (!confirm('Delete karna hai?')) return;
        await api('/api/posts/' + p._id, { method: 'DELETE' }); story.close(); show(page);
      } })),
    p.text && el('div', { textContent: p.text }),
    ...(p.comments || []).slice(-3).map(m => el('div', {}, el('b', { textContent: m.name + ' ' }), m.text)));
}
function openStory(list) {
  let i = 0;
  const draw = () => story.replaceChildren(card(list[i]),
    el('button', { textContent: i < list.length - 1 ? 'Agli story' : 'Band karo', onclick: () => ++i < list.length ? draw() : story.close() }));
  draw(); story.showModal();
}
story.onclose = () => story.replaceChildren();
async function show(to) {
  page = to;
  if (to === 'reels') {
    const list = await api('/api/posts?type=reel');
    const box = el('div', { className: 'reels' }, ...list.map(p => card(p, 'reel')));
    view.replaceChildren(list.length ? box : el('p', { textContent: 'Abhi koi reel nahi. Upload dabao.' }));
    const watch = new IntersectionObserver(es => es.forEach(e => e.isIntersecting ? e.target.play().catch(() => {}) : e.target.pause()), { threshold: .6 });
    box.querySelectorAll('video').forEach(v => watch.observe(v));
    return;
  }
  const user = to === 'home' ? '' : to === 'me' ? me.username : to;
  const q = user ? '&user=' + encodeURIComponent(user) : '';
  const [stories, posts, reels] = await Promise.all(['story', 'post', 'reel'].map(t => t === 'reel' && !user ? [] : api(`/api/posts?type=${t}${q}`)));
  const groups = Object.groupBy(stories, s => s.user.username);
  const bar = el('div', { id: 'stories' }, ...Object.entries(groups).map(([u, l]) => el('button', { textContent: u, onclick: () => openStory([...l].reverse()) })));
  const out = user && user === me.username && el('button', { textContent: 'Log out', onclick: async () => { await api('/api/logout', { method: 'POST' }); location = '/login'; } });
  const all = [...posts, ...reels].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  view.replaceChildren(...[el('h1', { textContent: user ? '@' + user : 'Isho' }), out, bar,
    user && el('p', { textContent: all.length + ' posts' }),
    ...(user ? [el('div', { className: 'grid' }, ...all.map(p => { const t = el('div', { onclick: () => { story.replaceChildren(card(p), el('button', { textContent: 'Band karo', onclick: () => story.close() })); story.showModal(); } }, media(p, { controls: false }) || p.text); return t; }))] : all.map(p => card(p))), !all.length && el('p', { textContent: 'Abhi koi post nahi.' })].filter(Boolean));
}
document.querySelectorAll('[data-go]').forEach(b => b.onclick = () => show(b.dataset.go));
add.onclick = () => dlg.showModal();
up.onsubmit = async e => {
  e.preventDefault(); send.disabled = true; send.textContent = 'Upload ho raha hai…';
  try { await api('/api/posts', { method: 'POST', body: new FormData(up) }); up.reset(); dlg.close(); show(page); }
  finally { send.disabled = false; send.textContent = 'Upload karo'; }
};
find.onchange = () => { const u = find.value.trim().toLowerCase(); if (u) show(u); find.value = ''; };
api('/api/me').then(u => { me = u; show('home'); });
