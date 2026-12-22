/* What makes it behave like a phone app: installing, notifications, the Back button and pictures. */
'use strict';
(() => {
const ua = navigator.userAgent, el = dvEl;
const ios = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1), android = /Android/i.test(ua);
const device = ios ? (/iPhone|iPod/.test(ua) ? 'iPhone' : 'iPad') : android ? 'Android phone' : 'computer';
const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
let offer = null, offered = null;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); offer = e; offered?.(); });
document.documentElement.dataset.device = ios ? 'ios' : android ? 'android' : 'computer';

/* ---- put it on the home screen ---- */
const step = (n, ...t) => el('li', {}, ...t);
const b = t => el('b', {textContent: t});
function steps() {
  const share = el('span', {className: 'share', textContent: '⬆︎', title: 'Share'});
  if (ios) return el('ol', {}, step(1, 'Tap ', b('Share'), ' ', share, '. If you do not see it, tap ', b('•••'), ' first.'), step(2, 'Scroll down and tap ', b('Add to Home Screen'), '.'), step(3, 'Tap ', b('Add'), ', then open DV Facility from your home screen.'));
  if (/SamsungBrowser/i.test(ua)) return el('ol', {}, step(1, 'Tap the menu with ', b('three lines'), ' at the bottom right.'), step(2, 'Tap ', b('Add page to'), ', then ', b('Home screen'), '.'), step(3, 'Open DV Facility from your home screen.'));
  return el('ol', {}, step(1, 'Tap the menu ', b('⋮'), ' in the corner of your browser.'), step(2, 'Tap ', b('Install app'), ' or ', b('Add to Home screen'), '.'), step(3, 'Open DV Facility from your home screen.'));
}
async function install(force) {
  if (installed() || !(ios || android) && !force) return;
  const skip = +(localStorage.getItem('dv_skip_install') || 0); if (!force && Date.now() - skip < 7 * 864e5) return;
  if (android && !offer) await new Promise(r => { offered = r; setTimeout(r, 1500); }); // Chrome needs a moment to offer it
  await new Promise(done => {
    const go = el('button', {textContent: 'Continue in the browser', className: 'quiet', onclick: () => { localStorage.setItem('dv_skip_install', Date.now()); done(); }});
    const show = () => {
      const kids = [el('h1', {textContent: 'Put DV Facility on your ' + device}), el('p', {textContent: 'It opens like any other app and can tell you when a job is yours.'})];
      if (offer) kids.push(el('button', {textContent: 'Install app', onclick: async () => { const o = offer; offer = null; o.prompt(); const c = await o.userChoice; if (c.outcome !== 'accepted') show(); }}));
      else kids.push(steps());
      dvGate(...kids, go);
    };
    addEventListener('appinstalled', () => dvGate(el('h1', {textContent: 'Installed'}), el('p', {textContent: 'Open DV Facility from your home screen.'}), go), {once: true});
    offered = show; show();
  });
}

/* ---- notifications ---- */
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
async function subscribe() {
  const reg = await navigator.serviceWorker.ready, {key} = await (await dvFetch('/_api/push')).json(); if (!key) throw new Error('The server is not ready yet');
  let sub = await reg.pushManager.getSubscription();
  if (sub && sub.options.applicationServerKey && String(new Uint8Array(sub.options.applicationServerKey)) !== String(bytes(key))) { await sub.unsubscribe(); sub = null; }
  sub = sub || await reg.pushManager.subscribe({userVisibleOnly: true, applicationServerKey: bytes(key)});
  const r = await dvFetch('/_api/push', {method: 'POST', body: JSON.stringify({...sub.toJSON(), device})}); if (!r.ok) throw new Error((await r.json()).message);
}
let ready = false, trying = 0;
async function connect() { // keeps trying, so a weak signal does not leave someone without notifications
  try { await subscribe(); ready = true; trying = 0; } catch (e) { ready = false; if (trying++ < 20) setTimeout(connect, Math.min(300000, 5000 * trying)); }
  status();
}
async function turnOn() {
  try {
    if (await Notification.requestPermission() !== 'granted') { showToast('Notifications are off', 'You can allow them in your ' + device + "'s settings for DV Facility.", 'amber'); return; }
    await subscribe(); ready = true; await dvFetch('/_api/push', {method: 'POST', body: '{"test":true}'}); showToast('Notifications are on', 'A test message is on its way.', 'green');
  } catch (e) { showToast('Could not turn on notifications', e.message || 'Please try again.', 'amber'); }
  finally { sheet?.remove(); status(); }
}
let sheet = null;
function offerPush() {
  if (!canPush() || Notification.permission !== 'default' || ios && !installed() || Date.now() - (localStorage.getItem('dv_skip_push') || 0) < 3 * 864e5) return;
  sheet = el('div', {className: 'dvSheet', role: 'dialog'}, el('div', {}, el('b', {textContent: 'Know when a job is yours'}), el('p', {textContent: 'Get a notification as soon as a work order is assigned to you.'}),
    el('button', {textContent: 'Turn on notifications', onclick: turnOn}), el('button', {textContent: 'Not now', className: 'quiet', onclick: () => { localStorage.setItem('dv_skip_push', Date.now()); sheet.remove(); }})));
  document.body.append(sheet);
}
function status() {
  const list = document.getElementById('notifList'); if (!list) return;
  let row = document.getElementById('dvPushRow'); if (!row) { row = el('div', {id: 'dvPushRow'}); list.after(row); }
  const say = (t, label, fn) => row.replaceChildren(el('span', {textContent: t}), ...(label ? [el('button', {textContent: label, onclick: fn})] : []));
  if (!canPush()) return ios && !installed() ? say('Add DV Facility to your home screen to get notifications.', 'Show me how', showSteps) : say('This browser cannot show notifications.');
  if (Notification.permission === 'granted' && !ready) return say('Connecting notifications…', 'Try now', connect);
  if (Notification.permission === 'granted') return say('Notifications are on for this ' + device + '.', 'Send a test', async () => { try { await subscribe(); await dvFetch('/_api/push', {method: 'POST', body: '{"test":true}'}); showToast('Test sent', 'It should arrive in a few seconds.', 'green'); } catch (e) { showToast('Test not sent', e.message, 'amber'); } });
  if (Notification.permission === 'denied') return say('Notifications are blocked. Allow them in your ' + device + "'s settings for DV Facility.");
  if (ios && !installed()) return say('Add DV Facility to your home screen to get notifications.', 'Show me how', showSteps);
  say('Notifications are off for this ' + device + '.', 'Turn on', turnOn);
}
function showSteps() { const d = el('dialog', {className: 'dvDialog'}, el('h2', {textContent: 'Put it on your ' + device}), offer ? el('button', {textContent: 'Install app', onclick: () => { offer.prompt(); offer = null; d.close(); }}) : steps(), el('button', {textContent: 'Close', className: 'quiet', onclick: () => d.close()})); d.onclose = () => d.remove(); document.body.append(d); d.showModal(); }

/* ---- the phone's Back button closes what is open, then goes back a page ---- */
const opened = []; let ignore = 0;
const remember = item => { opened.push(item); history.pushState({dv: opened.length}, ''); };
addEventListener('popstate', () => { if (ignore) { ignore--; return; } const t = opened.pop(); if (t) t.back(); });
function backButton() {
  const go = navigate; let quiet = false;
  window.navigate = view => { const was = state.activeView; go(view); if (view !== was && !quiet) remember({back: () => { quiet = true; go(was); quiet = false; }}); };
  const isOpen = m => m.isConnected && !m.classList.contains('hidden') && !(m.id === 'sidebar' && m.classList.contains('-translate-x-full')), watch = new WeakMap();
  const look = m => {
    const now = isOpen(m); if (watch.get(m) === now) return; watch.set(m, now);
    if (now) remember({m, back: () => { const c = m.querySelector(':scope > .absolute.inset-0[onclick]'); if (m.id === 'sidebar') toggleSidebar(false); else if (c) c.click(); if (isOpen(m) && m.id !== 'sidebar') m.classList.add('hidden'); watch.set(m, false); }});
    else { const i = opened.findIndex(x => x.m === m); if (i >= 0) { const top = i === opened.length - 1; opened.splice(i, 1); if (top) { ignore++; history.back(); } } }
  };
  const modals = () => [...document.querySelectorAll('body > .fixed.inset-0[id]')];
  for (const m of modals()) watch.set(m, isOpen(m)); if (innerWidth < 1024) watch.set(document.getElementById('sidebar'), false);
  new MutationObserver(l => { for (const r of l) { if (r.type === 'attributes') { if (r.target.parentElement === document.body && r.target.id && r.target.matches('.fixed') || r.target.id === 'sidebar' && innerWidth < 1024) look(r.target); } else for (const n of [...r.addedNodes, ...r.removedNodes]) if (n.nodeType === 1 && n.id && n.matches('.fixed.inset-0')) look(n); } })
    .observe(document.body, {attributes: true, attributeFilter: ['class'], childList: true, subtree: true});
}

/* ---- photos and receipts open on screen ---- */
document.addEventListener('click', async e => {
  const a = e.target.closest?.('a[href^="/_blob/"]'); if (!a) return; e.preventDefault();
  try {
    const r = await fetch(a.getAttribute('href')); if (!r.ok) throw 0; const file = await r.blob(), u = URL.createObjectURL(file), pdf = file.type === 'application/pdf';
    const d = el('dialog', {className: 'dvDialog dvPic'}, pdf ? el('a', {href: u, target: '_blank', textContent: 'Open the PDF', className: 'go'}) : el('img', {src: u, alt: ''}));
    const f = new File([file], 'DV Facility.' + (pdf ? 'pdf' : 'jpg'), {type: file.type}); if (navigator.canShare?.({files: [f]})) d.append(el('button', {textContent: 'Share', onclick: () => navigator.share({files: [f]}).catch(() => {})}));
    d.append(el('button', {textContent: 'Close', className: 'quiet', onclick: () => d.close()})); d.onclose = () => { d.remove(); URL.revokeObjectURL(u); }; document.body.append(d); d.showModal();
  } catch { showToast('Cannot open it right now', 'The file is on the server. Try again when you have a signal.', 'amber'); }
});

/* ---- opening the job a notification is about ---- */
async function openJob(id) {
  for (let i = 0; id && i < 40; i++) { if (state.workOrders.some(w => w.id === id)) { openWODetail(id); return; } await new Promise(r => setTimeout(r, 400)); }
}
function openPage(p) { if (p === 'estimate' && dvMe.role === 'admin') { navigate(p); dvEstLoad(); } }
async function openChat(id) { await dvPeopleLoad(); if (dvPeople.chats.some(c => c.id === id)) { navigate('messages'); dvTalkOpen({chat: id}); } }
navigator.serviceWorker?.addEventListener('message', e => { if (!window.dvMe?.id) return; if (e.data?.job) openJob(e.data.job); else if (e.data?.chat) openChat(e.data.chat); else if (e.data?.page) openPage(e.data.page); });

window.dvPhone = {install, started() {
  document.querySelectorAll('[onclick="openInstallModal()"]').forEach(x => installed() ? x.remove() : x.onclick = showSteps);
  backButton(); status(); const again = renderNotifications;
  window.renderNotifications = () => { again(); const n = dvNotifs().filter(x => !x.read).length; try { n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.(); } catch { } };
  if (canPush() && Notification.permission === 'granted') connect(); else setTimeout(offerPush, 1500);
  const q = new URLSearchParams(location.search).get('job'); if (q) { history.replaceState(null, '', location.pathname); openJob(q); }
  const talk = new URLSearchParams(location.search).get('chat'); if (talk) { history.replaceState(null, '', location.pathname); openChat(talk); }
  const page = new URLSearchParams(location.search).get('page'); if (page) { history.replaceState(null, '', location.pathname); openPage(page); }
  if (window.dvOffline) showToast('No connection', 'Showing what was saved on this device. Changes will be sent when you are back online.', 'amber');
}};
})();
