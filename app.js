/* Saves the work order app on the home server instead of inside one browser.
   Every work order, quote, client and so on is its own record, so two people can work at once. */
'use strict';
(() => {
const LISTS = ['workOrders', 'quotations', 'clients', 'employees', 'admins', 'vendors', 'priceBook', 'recurringContracts', 'mileageLogs', 'notifications', 'expenses'];
const HERE = ['role', 'currentStaffName', 'activeView', 'searchQuery', 'statusFilter', 'filterUninvoiced', 'quoteSearchQuery', 'quoteStatusFilter',
  'mileageFilterFrom', 'mileageFilterTo', 'mileageFilterType', 'mileageFilterDriver']; // what this screen is showing: not shared
const SEG = /^[A-Za-z0-9_\-.~:@+]{1,200}$/;
const base = new Map(); // record -> {s: text last known on the server, seq}
window.dvMe = {id: '', name: '', role: 'staff'};
const hosted = !!window.dvHosted; // true for the copy on GitHub: boot.js supplies the server address and sign-in
const ask = hosted ? window.dvFetch : (u, o) => fetch(u, o);
const signedOut = () => { hosted ? dvHosted.signedOut() : location.replace('/login'); return new Promise(() => {}); };
let seq = 0, chatV = 0, dead = false, busy = false, again = false, timer = 0, unsent = false, stale = false, started = false;
const wait = ms => new Promise(r => setTimeout(r, ms));
const parse = t => t === undefined ? undefined : JSON.parse(t);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const plain = v => v && typeof v === 'object' && !Array.isArray(v);
const listed = v => Array.isArray(v) && v.every(x => plain(x) && x.id);

/* ---- starting up ---- */
window.dvLoad = initial => {
  const st = JSON.parse(JSON.stringify(initial));
  try {
    let r = hosted && dvHosted.data;
    if (!r) {
      const x = new XMLHttpRequest(); x.open('GET', '/_api/all', false); x.send();
      if (x.status === 401) { signedOut(); dead = 'out'; return st; }
      if (x.status !== 200) throw new Error('status ' + x.status);
      r = JSON.parse(x.responseText);
    }
    seq = r.seq; window.dvMe = r.me;
    const lists = Object.fromEntries(LISTS.map(k => [k, []])), order = {};
    for (const d of r.docs) {
      base.set(d.p, {s: JSON.stringify(d.data), seq: d.seq});
      const [k, id] = d.p.split('/');
      if (k === 'config') { if (id.startsWith('order_')) order[id.slice(6)] = d.data.v; else st[id] = d.data.v; }
      else if (lists[k]) lists[k].push(d.data);
    }
    for (const k of LISTS) st[k] = sorted(lists[k], order[k]);
  } catch (e) { dead = true; }
  try { const v = JSON.parse(localStorage.getItem('dv_workorders_screen') || '{}'); if (v.who === dvMe.id) { delete v.who; Object.assign(st, v); } } catch { }
  st.role = dvMe.role; st.currentStaffName = dvMe.name;
  if (st.role === 'staff' && ['clients', 'employees', 'admins', 'vendors', 'pricebook', 'recurring', 'settings', 'estimate'].includes(st.activeView)) st.activeView = 'work-orders';
  return st;
};
function sorted(list, ids) { // records nobody has placed yet are new, so they go first
  if (!ids) return list; const at = new Map(ids.map((id, i) => [id, i]));
  return list.map((x, i) => [at.has(x.id) ? at.get(x.id) : i - 1e9, x]).sort((a, b) => a[0] - b[0]).map(x => x[1]);
}

/* ---- the app's data as separate records ---- */
function units() {
  const u = new Map();
  for (const [k, v] of Object.entries(state)) {
    if (HERE.includes(k) || v === undefined) continue;
    if (LISTS.includes(k)) {
      if (!Array.isArray(v)) continue;
      const seen = new Set();
      for (const x of v) {
        if (!x.id || !SEG.test(x.id) || seen.has(x.id)) x.id = k.slice(0, 2) + '-' + Date.now() + '-' + Math.random().toString(36).slice(2, 8);
        seen.add(x.id); u.set(k + '/' + x.id, JSON.stringify(x));
      }
      u.set('config/order_' + k, JSON.stringify({v: v.map(x => x.id)}));
    } else if (SEG.test(k)) u.set('config/' + k, JSON.stringify({v}));
  }
  return u;
}
function changes() {
  const u = units(), out = [];
  for (const [p, s] of u) if (!base.has(p) || base.get(p).s !== s) out.push([p, s]);
  for (const p of base.keys()) if (!u.has(p) && LISTS.includes(p.split('/')[0])) out.push([p, null]);
  return out;
}

/* ---- two people changed the same record: keep both people's work ---- */
function merge(b, l, r) {
  if (same(l, r) || same(r, b)) return l; if (same(l, b)) return r;
  if (plain(l) && plain(r)) {
    const o = {}, B = plain(b) ? b : {};
    for (const k of new Set([...Object.keys(l), ...Object.keys(r)])) { const v = merge(B[k], l[k], r[k]); if (v !== undefined) o[k] = v; }
    return o;
  }
  if (listed(l) && listed(r) && (l.length || r.length)) {
    const m = a => new Map((listed(a) ? a : []).map(x => [x.id, x])), B = m(b), R = m(r), L = m(l), out = [];
    for (const x of r) if (!L.has(x.id) && !(B.has(x.id) && same(B.get(x.id), x))) out.push(x); // added on the other device
    for (const x of l) if (R.has(x.id)) out.push(merge(B.get(x.id), x, R.get(x.id))); else if (!(B.has(x.id) && same(B.get(x.id), x))) out.push(x);
    return out;
  }
  return l;
}
function put(p, data) { // change the record in place, so anything on screen keeps working
  const [k, id] = p.split('/');
  if (k === 'config') { if (id.startsWith('order_')) { const n = id.slice(6); if (LISTS.includes(n) && Array.isArray(state[n])) state[n] = sorted(state[n], data ? data.v : null); } else if (data) state[id] = data.v; else delete state[id]; return; }
  if (!LISTS.includes(k)) return;
  const a = state[k] = Array.isArray(state[k]) ? state[k] : [], i = a.findIndex(x => x.id === id);
  if (!data) { if (i >= 0) a.splice(i, 1); }
  else if (i < 0) a.unshift(data);
  else { const x = a[i]; for (const f of Object.keys(x)) if (!(f in data)) delete x[f]; Object.assign(x, data); }
}
function local(p, u) { return u.get(p); }
function receive(docs) {
  const u = units(); let shown = false, mine = false;
  docs.sort((a, b) => a.p.startsWith('config/order_') - b.p.startsWith('config/order_')); // records first, then their order
  for (const d of docs) {
    const old = base.get(d.p); if (old && old.seq >= d.seq) continue;
    const now = d.data == null ? undefined : JSON.stringify(d.data), was = old && old.s, l = local(d.p, u);
    if (now === undefined) base.delete(d.p); else base.set(d.p, {s: now, seq: d.seq});
    if (now === l) continue;
    if (l === was) { put(d.p, parse(now)); shown = true; }
    else if (now !== undefined && l !== undefined) { put(d.p, merge(parse(was), parse(l), parse(now))); shown = mine = true; }
    else mine = true; // changed here, removed there: keep the change
  }
  if (shown) redraw(); if (mine) soon(); window.dvTripDraw?.();
}
function redraw() {
  const a = document.activeElement;
  if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) { stale = true; return; } // never pull the page away from someone typing
  if (Date.now() - moved < 700) { stale = true; return; } // nor while the page is being scrolled
  stale = false; const y = window.scrollY; render(); if (window.scrollY !== y) window.scrollTo(0, y);
}
let moved = 0; for (const e of ['scroll', 'touchmove']) addEventListener(e, () => { moved = Date.now(); }, {passive: true, capture: true});
setInterval(() => { if (stale) redraw(); }, 1000);

/* ---- photos, receipts and signatures become real files ---- */
const sent = new Map();
async function files(node) {
  for (const [k, v] of Object.entries(node)) {
    if (typeof v === 'string') {
      if (!v.startsWith('data:') || v.length < 200) continue;
      const m = /^data:[^,]*;base64,/.exec(v.slice(0, 200)); if (!m) continue;
      if (!sent.has(v)) {
        const b = atob(v.slice(m[0].length)), u8 = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u8[i] = b.charCodeAt(i);
        const r = await call('POST', '/_api/files', new Blob([u8]));
        if (r.refused) { if (v.length > 7e5) { node[k] = ''; showToast('File not saved', r.message + '. Please use a photo or a PDF.', 'amber'); } continue; }
        sent.set(v, r.url);
      }
      if (node[k] === v) node[k] = sent.get(v);
    } else if (v && typeof v === 'object') await files(v);
  }
}
async function call(method, url, body) {
  const r = await ask(url, {method, body, cache: 'no-store', headers: {'X-Home-App': '1'}}); // throws when offline
  const j = await r.json().catch(() => ({}));
  if (r.ok) return j;
  if (r.status === 401) return signedOut();
  if (r.status === 413 || r.status === 415 || r.status === 422) return {refused: true, message: j.message || 'Refused'};
  throw new Error(j.message || 'The server answered ' + r.status);
}

/* ---- anything not sent yet also waits in this browser, so a lost signal loses nothing ---- */
const box = new Promise(ok => { try { const q = indexedDB.open('dv_workorders', 1); q.onupgradeneeded = () => q.result.createObjectStore('d'); q.onsuccess = () => ok(q.result); q.onerror = () => ok(null); } catch { ok(null); } });
const keep = async list => { const v = list && {who: dvMe.id, list}; const d = await box; if (d) await new Promise(r => { const t = d.transaction('d', 'readwrite'); v ? t.objectStore('d').put(v, 'unsent') : t.objectStore('d').delete('unsent'); t.oncomplete = t.onerror = t.onabort = r; }); };
const kept = async () => { const d = await box; return d ? new Promise(r => { const q = d.transaction('d').objectStore('d').get('unsent'); q.onsuccess = () => r(q.result); q.onerror = () => r(null); }) : null; };

/* ---- sending ---- */
function say(t) { const e = document.getElementById('syncStatusText'); if (e) { e.textContent = t; e.parentElement.dataset.ok = t === 'Saved on server' ? 'yes' : 'no'; e.parentElement.setAttribute('aria-label', t); } for (const x of document.querySelectorAll('[data-saved]')) x.textContent = t === 'Saved on server' ? 'Everything is saved' : t; }
function soon() { clearTimeout(timer); timer = setTimeout(send, 350); }
async function send() {
  if (dead) return; if (busy) { again = true; return; }
  busy = true; clearTimeout(timer);
  try {
    let list = changes();
    if (!list.length) { say('Saved on server'); if (unsent) { unsent = false; await keep(null); } return; }
    unsent = true; say('Saving…');
    await keep(list.map(([p, s]) => [p, s, base.has(p) ? base.get(p).s : undefined]));
    for (const k of LISTS) if (Array.isArray(state[k])) await files(state[k]);
    list = changes();
    for (let i = 0; i < list.length; i += 6) await Promise.all(list.slice(i, i + 6).map(async ([p, s]) => {
      const r = await call(s === null ? 'DELETE' : 'PUT', '/_api/doc?p=' + encodeURIComponent(p), s === null ? undefined : s);
      const [k, id] = p.split('/'), rec = LISTS.includes(k) && Array.isArray(state[k]) ? state[k].find(x => x.id === id) : null;
      if (r.refused) {
        showToast('Not saved', r.message + '.', 'amber');
        if (rec && rec.password) { delete rec.password; if (!base.has(p)) state[k].splice(state[k].indexOf(rec), 1); if (state.activeView === k) render(); return; }
        throw new Error(r.message);
      }
      if (s === null) { base.delete(p); return; }
      const now = (k === 'employees' || k === 'admins') && r.data ? JSON.stringify(r.data) : s; // the server keeps the password and hands back the rest
      base.set(p, {s: now, seq: r.seq});
      if (now !== s && rec && JSON.stringify(rec) === s) { put(p, JSON.parse(now)); if (state.activeView === k) redraw(); }
    }));
    if (changes().length) again = true; else { unsent = false; await keep(null); say('Saved on server'); }
  } catch (e) {
    console.warn('save', e); say(navigator.onLine ? 'Not saved yet, retrying…' : 'Offline: saved on this device'); timer = setTimeout(send, 5000);
  } finally { busy = false; if (again) { again = false; soon(); } }
}
async function follow() {
  for (;;) {
    try {
      const r = await ask('/_api/wait?since=' + seq + '&chat=' + chatV, {cache: 'no-store'}); if (r.status === 401) await signedOut(); if (!r.ok) throw new Error(r.status);
      const j = await r.json(); if (j.chat && j.chat !== chatV) { chatV = j.chat; window.dvChatChanged?.(chatV); }
      if (j.all) {
        const a = await (await ask('/_api/all', {cache: 'no-store'})).json(), have = new Set(a.docs.map(d => d.p));
        receive([...a.docs, ...[...base.keys()].filter(p => !have.has(p)).map(p => ({p, seq: a.seq, data: null}))]); seq = a.seq;
      } else { while (busy) await wait(50); receive(j.docs); seq = j.seq; }
    } catch { await wait(3000); }
  }
}

window.dvNotifs = () => (state.notifications || []).filter(n => dvMe.role === 'staff' ? n.to === dvMe.name : !n.to || n.to === dvMe.name);
window.dvCall = call; window.dvAsk = ask;
window.dvFlush = async ms => { const end = Date.now() + ms; while (dvUnsent() && navigator.onLine && Date.now() < end) { await send(); if (dvUnsent()) await wait(busy ? 100 : 700); } return !dvUnsent(); }; // true: the server has everything
window.dvSignOut = async () => {
  if (window.dvUnsent && dvUnsent()) { await send(); if (dvUnsent()) { showToast('Not saved yet', 'Some changes are still waiting to be sent. Sign out once they are saved.', 'amber'); return; } }
  try { await ask('/_api/logout', {method: 'POST', headers: {'X-Home-App': '1'}}); localStorage.removeItem('dv_workorders_screen'); await keep(null); } catch { showToast('No connection', 'You are still signed in.', 'amber'); return; }
  signedOut();
};
window.dvCopy = () => ({seq, me: dvMe, docs: [...base].map(([p, b]) => ({p, seq: b.seq, data: JSON.parse(b.s)}))}); // for opening with no signal
window.dvStart = () => {
  if (started) return; started = true;
  if (dead === 'out') return;
  if (dead) {
    document.body.innerHTML = '<div style="max-width:420px;margin:15vh auto;padding:24px;text-align:center;font:18px/1.5 system-ui"><h1 style="font-size:24px">Cannot reach the server</h1><p>Your records are safe. Check that you are at home or that Tailscale is on.</p><button onclick="location.reload()" style="font:inherit;padding:10px 20px">Try again</button></div>';
    return;
  }
  window.persistState = () => {
    try { localStorage.setItem('dv_workorders_screen', JSON.stringify({who: dvMe.id, ...Object.fromEntries(HERE.map(k => [k, state[k]]))})); } catch { }
    soon();
  };
  window.triggerManualSync = async () => { await send(); showToast(unsent ? 'Not saved yet' : 'Everything is saved', unsent ? 'The server cannot be reached. Your changes are kept on this device and will be sent.' : 'All work orders and photos are on the home server.', unsent ? 'amber' : 'green'); };
  window.uploadPhotoToServerIfAvailable = async dataUrl => dataUrl; // photos are sent with their work order
  addEventListener('online', soon);
  addEventListener('beforeunload', e => { if (unsent || busy) e.preventDefault(); });
  window.dvUnsent = () => unsent || busy || changes().length > 0;
  const el = i => document.getElementById(i), admin = dvMe.role === 'admin';
  el('userAvatar').textContent = dvMe.name.split(/\s+/).map(w => w[0]).join('').slice(0, 2).toUpperCase();
  el('userNameDisplay').textContent = dvMe.name; el('userRoleDisplay').textContent = admin ? 'Administrator' : 'Staff';
  say('Saved on server');
  kept().then(got => {
    const list = got && got.who === dvMe.id ? got.list : null; // never send one person's changes as another
    if (list && list.length) {
      for (const [p, s, b] of list) {
        const cur = base.has(p) ? base.get(p).s : undefined; if (s === cur) continue;
        if (s === null) { if (cur === b) put(p, null); } else put(p, cur === undefined ? parse(s) : merge(parse(b), parse(s), parse(cur)));
      }
      render(); soon();
    }
    follow();
  });
};
})();
