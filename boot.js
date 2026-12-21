/* Starts the copy of the app that GitHub hosts. GitHub only supplies these empty screens:
   every record, photo and password goes straight between this device and the DV Facility server. */
'use strict';
(() => {
const SERVER = 'https://dvfacility.tail6db2a3.ts.net:8448';
const box = new Promise((ok, no) => { const q = indexedDB.open('dv_app', 1); q.onupgradeneeded = () => q.result.createObjectStore('d'); q.onsuccess = () => ok(q.result); q.onerror = () => no(q.error); });
const get = async k => { const d = await box; return new Promise(r => { const q = d.transaction('d').objectStore('d').get(k); q.onsuccess = () => r(q.result); q.onerror = () => r(undefined); }); };
const put = async (k, v) => { const d = await box; return new Promise(r => { const t = d.transaction('d', 'readwrite'); v === undefined ? t.objectStore('d').delete(k) : t.objectStore('d').put(v, k); t.oncomplete = t.onerror = t.onabort = () => r(); }); };
let token = null, saved = 0;
window.dvFetch = (path, o = {}) => fetch(SERVER + path, {...o, mode: 'cors', credentials: 'omit', cache: 'no-store', headers: {...(o.headers || {}), 'X-Home-App': '1', ...(token ? {Authorization: 'Bearer ' + token} : {})}});
window.dvHosted = {data: null, get, put, signedOut: async () => {
  try { const r = await navigator.serviceWorker?.getRegistration(); const s = await r?.pushManager?.getSubscription(); await s?.unsubscribe(); } catch { }
  token = null; for (const k of ['token', 'copy']) await put(k); try { await caches.delete('dv-photos'); navigator.clearAppBadge?.(); } catch { }
  location.replace(location.pathname);
}};

/* ---- small screens shown before the app ---- */
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
window.dvEl = el;
function gate(...kids) {
  let g = document.getElementById('dvGate'); if (!g) { g = el('main', {id: 'dvGate'}); document.body.append(g); }
  g.replaceChildren(el('div', {className: 'dvBox'}, el('img', {src: 'icon-192.png', alt: '', width: 88, height: 88}), ...kids)); return g;
}
window.dvGate = gate;
const limit = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('slow')), ms))]);
function noServer(again) {
  gate(el('h1', {textContent: 'Cannot reach the server'}), el('p', {textContent: 'Your work is safe. Check these, then try again:'}),
    el('ol', {}, el('li', {textContent: 'You have a signal or Wi-Fi.'}), el('li', {textContent: 'The Tailscale app is on.'}), el('li', {textContent: 'If your phone asks to allow devices on your local network, choose Allow.'})),
    el('button', {textContent: 'Try again', onclick: again}));
}
function signIn(message = '', name = '') {
  const n = el('input', {name: 'name', value: name, autocomplete: 'username', autocapitalize: 'none', spellcheck: false, required: true, inputMode: 'email'}), p = el('input', {name: 'password', type: 'password', autocomplete: 'current-password', required: true});
  const b = el('button', {textContent: 'Sign in'}), f = el('form', {}, ...(message ? [el('p', {className: 'bad', role: 'alert', textContent: message})] : []), el('label', {}, 'Email', n), el('label', {}, 'Password', p), b);
  const hint = el('p', {className: 'hint', role: 'status', hidden: true, textContent: 'If your browser asks to use devices on your local network, tap Allow. That is how it reaches the DV Facility server.'}); f.append(hint);
  f.onsubmit = async e => {
    e.preventDefault(); b.disabled = true; b.textContent = 'Signing in…'; const slow = setTimeout(() => { hint.hidden = false; }, 1500);
    try {
      const r = await limit(dvFetch('/_api/login', {method: 'POST', body: JSON.stringify({name: n.value, password: p.value})}), 90000), j = await r.json();
      if (!r.ok) return signIn(j.message || 'Something went wrong. Please try again.', n.value);
      token = j.token; await put('token', token); await put('copy'); open();
    } catch { noServer(() => signIn('', n.value)); } finally { clearTimeout(slow); }
  };
  gate(el('h1', {textContent: 'DV Facility'}), f); (name ? p : n).focus();
}

/* ---- opening the app ---- */
async function open() {
  gate(el('p', {textContent: 'Loading…', className: 'mid'})); await Promise.race([background, new Promise(r => setTimeout(r, 15000))]);
  let data = null;
  try {
    const r = await limit(dvFetch('/_api/all'), 12000);
    if (r.status === 401) { await dvHosted.put('token'); token = null; return signIn(); }
    if (!r.ok) throw new Error(r.status); data = await r.json();
  } catch { data = await get('copy'); if (!data) return noServer(open); window.dvOffline = true; }
  dvHosted.data = data;
  const s = el('script', {textContent: document.getElementById('dvMain').textContent}); document.body.append(s); // the app itself
  document.getElementById('dvGate').remove(); document.body.classList.remove('dvWait');
  dvStart(); render(); dvPhone.started();
  const keep = () => { const c = dvCopy(), mark = c.seq + ':' + c.docs.length + ':' + c.docs.reduce((a, d) => Math.max(a, d.seq), 0); if (mark !== saved) { saved = mark; put('copy', c); } };
  keep(); setInterval(keep, 15000); document.addEventListener('visibilitychange', () => { if (document.hidden) keep(); });
}
const background = (async () => { // photos come through the service worker, so it has to be running before the app opens
  try {
    const reg = await navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'}); await navigator.serviceWorker.ready;
    if (!navigator.serviceWorker.controller) await limit(new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, {once: true})), 4000);
    setInterval(() => reg.update().catch(() => {}), 3600000);
  } catch { }
})();
navigator.serviceWorker?.addEventListener('message', async e => {
  const path = e.data?.photo; if (!path || !e.ports[0]) return;
  try { const r = await dvFetch(path); e.ports[0].postMessage(r.ok ? {blob: await r.blob()} : {status: r.status}); } catch { e.ports[0].postMessage({status: 504}); }
});
addEventListener('DOMContentLoaded', async () => {
  try { token = await get('token'); } catch { }
  if (!token) await dvPhone.install();
  token ? open() : signIn();
});
})();
