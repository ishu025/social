// Sirf offline message; private data cache nahi hota
self.addEventListener('fetch', e => {
  if (e.request.mode === 'navigate')
    e.respondWith(fetch(e.request).catch(() => new Response('Internet check karo', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } })));
});
