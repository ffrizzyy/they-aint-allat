const { t } = TAA;
const $ = (id) => document.getElementById(id);
const get = async (k, d) => (await chrome.storage.local.get(k))[k] ?? d;
const set = (o) => chrome.storage.local.set(o);
let sayTimer = 0;
const say = (k) => { $('msg').textContent = t(k); clearTimeout(sayTimer); sayTimer = setTimeout(() => ($('msg').textContent = ''), 5000); };
const FILES = ['matcher.js', 'i18n.js', 'content.js'];
const { clean, removalState, canRemoveNow, validRedirect, DELAY } = TAA.rules;
const M = TAA.matcher;
const PREFIX = 'taa-', LEGACY = 'saa-';
const origins = (h) => [`*://${h}/*`, `*://*.${h}/*`];
const apply = () => document.querySelectorAll('[data-i18n]').forEach((e) => (e.textContent = t(e.dataset.i18n)));

// Sites the user allowed under the old brand were registered as saa-<host>. Move them to taa-<host> once.
// Permissions are left alone, so nothing needs to be granted again.
const migrated = (async () => {
  try {
    const all = await chrome.scripting.getRegisteredContentScripts();
    for (const s of all.filter((x) => x.id.startsWith(LEGACY))) {
      const id = PREFIX + s.id.slice(LEGACY.length);
      if (all.some((x) => x.id === id)) await chrome.scripting.unregisterContentScripts({ ids: [s.id] });
      else {
        await chrome.scripting.registerContentScripts([{ id, matches: s.matches, js: s.js, runAt: s.runAt || 'document_idle', persistAcrossSessions: true }]);
        await chrome.scripting.unregisterContentScripts({ ids: [s.id] });
      }
    }
  } catch { /* scripting API unavailable (preview or first run) */ }
})();

// Row actions are icon buttons. Each action: { key, icon, onclick, danger, pressed, disabled }.
function li(content, actions, subject) {
  const row = document.createElement('div');
  row.className = 'row acts';
  for (const a of actions) {
    const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ib' + (a.danger ? ' danger' : ''), disabled: !!a.disabled });
    const name = t(a.key);
    b.title = name;
    b.setAttribute('aria-label', subject ? `${name}: ${subject}`.slice(0, 80) : name);
    if (a.pressed !== undefined) b.setAttribute('aria-pressed', String(!!a.pressed));
    b.append(TAA.icon(a.icon, 'bi'));
    if (a.onclick) b.onclick = a.onclick;
    row.append(b);
  }
  const e = document.createElement('li');
  e.append(content, row);
  return e;
}

// FR-08: stopping protection takes a 5 second wait, then the button arms for a second click.
function armWait(b, subject) {
  let n = 5;
  b.classList.add('arming');
  b.setAttribute('aria-disabled', 'true');
  const ico = b.querySelector('svg');
  const cnt = Object.assign(document.createElement('span'), { className: 'cnt', textContent: t('wait_n', n) });
  ico.hidden = true;
  b.append(cnt);
  const tick = setInterval(() => {
    n--;
    if (n > 0) { cnt.textContent = t('wait_n', n); return; }
    clearInterval(tick);
    cnt.remove();
    ico.hidden = false;
    b.classList.remove('arming');
    b.classList.add('danger');
    b.removeAttribute('aria-disabled');
    const name = t('rm_final');
    b.title = name;
    b.setAttribute('aria-label', `${name}: ${subject}`.slice(0, 80));
  }, 1000);
}
const span = (name, chips = [], note = '') => {
  const e = document.createElement('div');
  e.className = 'item';
  e.append(Object.assign(document.createElement('strong'), { textContent: name }));
  if (chips.length || note) {
    const c = document.createElement('div');
    c.className = 'chips';
    for (const x of chips) c.append(Object.assign(document.createElement('span'), { className: 'chip', textContent: x }));
    if (note) c.append(Object.assign(document.createElement('span'), { className: 'chip note', textContent: note }));
    e.append(c);
  }
  return e;
};
const fill = (ul, rows, emptyKey = 'empty') => ul.replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { className: 'empty', textContent: t(emptyKey) })]));

// Turn pasted text into a bare host name, or '' when it is not one.
function hostOf(raw) {
  const h = String(raw).trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0];
  return h.length <= 253 && /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(h) ? h : '';
}

async function render() {
  await migrated;
  const st = await get('settings', {});
  TAA.lang = st.locale || TAA.lang;
  document.querySelectorAll('.lang-switch button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.lang === TAA.lang)));
  document.documentElement.lang = TAA.lang;
  document.title = `${t('settings')} · ${t('title')}`;
  apply();
  const triggers = await get('triggers', []), pool = await get('pool', []);
  fill($('triggers'), triggers.map((x) => {
    const now = Date.now(), s = removalState(x, now);
    const note = s === 'pending' ? t('rm_pending', Math.ceil((x.removeRequestedAt + DELAY - now) / 3.6e6)) : s === 'confirm' ? t('rm_confirm') : '';
    const save = async (fn) => { await set({ triggers: fn(await get('triggers', [])) }); render(); };
    const drop = () => save((all) => all.filter((y) => y.id !== x.id));
    const schedule = () => { say('rm_note'); return save((all) => all.map((y) => (y.id === x.id ? { ...y, removeRequestedAt: Date.now() } : y))); };
    const keep = () => save((all) => all.map((y) => { if (y.id !== x.id) return y; const { removeRequestedAt, ...rest } = y; return rest; }));
    // FR-08: removal waits 24 h and is confirmed once more. A trigger added in the last 15 minutes can go at once.
    const actions = s === 'active'
      ? [{ key: 'remove', icon: 'trash', danger: canRemoveNow(x, now), onclick: canRemoveNow(x, now) ? drop : schedule }]
      : s === 'pending'
        ? [{ key: 'keep', icon: 'undo', onclick: keep }]
        : [{ key: 'rm_final', icon: 'trash', danger: true, onclick: drop }, { key: 'keep', icon: 'undo', onclick: keep }];
    return li(span(x.value, [t('k_' + x.kind), t('s_' + x.sensitivity), t('l' + x.level)], note), actions, x.value);
  }), 'empty_trig');
  fill($('pool'), pool.map((x) => {
    let c;
    if (x.type === 'image') { c = document.createElement('img'); c.src = x.value; c.alt = x.altText || t('pic'); } else c = Object.assign(document.createElement('p'), { className: 'quote', textContent: x.value });
    // FR-07: favorites show up more often, night-only items wait for the night hours.
    const patch = async (fn) => { await set({ pool: (await get('pool', [])).map((y) => (y.id === x.id ? fn(y) : y)) }); render(); };
    const subject = x.type === 'image' ? x.altText || t('pic') : x.value;
    const box = document.createElement('div');
    box.append(c);
    return li(box, [
      { key: 'fav', icon: 'star', pressed: !!x.favorite, onclick: () => patch((y) => ({ ...y, favorite: !y.favorite })) },
      { key: 'night_only', icon: 'moon', pressed: x.pool === 'night', onclick: () => patch((y) => ({ ...y, pool: y.pool === 'night' ? 'day' : 'night' })) },
      { key: 'remove', icon: 'trash', danger: true, onclick: async () => { await set({ pool: (await get('pool', [])).filter((y) => y.id !== x.id) }); render(); } }
    ], subject);
  }), 'empty_pool');
  const scripts = (await chrome.scripting.getRegisteredContentScripts()).filter((x) => x.id.startsWith(PREFIX));
  fill($('sites'), scripts.map((x) => {
    const h = x.id.slice(PREFIX.length);
    let armed = false;
    const remove = async (e) => {
      const b = e.currentTarget;
      if (b.getAttribute('aria-disabled') === 'true') return; // aria-disabled keeps keyboard focus on the button
      if (armed) {
        await chrome.scripting.unregisterContentScripts({ ids: [x.id] });
        // Only drop the origins no other watched site still relies on (a parent domain's wildcard may cover a child).
        const rest = (await chrome.scripting.getRegisteredContentScripts()).filter((r) => r.id !== x.id && r.id.startsWith(PREFIX)).map((r) => r.id.slice(PREFIX.length));
        const keep = rest.includes(h) ? origins(h) : rest.some((r) => r.endsWith('.' + h)) ? [`*://*.${h}/*`] : [];
        const unused = origins(h).filter((o) => !keep.includes(o));
        if (unused.length) await chrome.permissions.remove({ origins: unused });
        return render();
      }
      armWait(b, h);
      armed = true;
    };
    return li(span(h), [{ key: 'remove', icon: 'trash', onclick: remove }], h);
  }), 'empty_sites');
  $('redir').value = st.redirectUrl || '';
  $('tl').querySelector('option[value="3"]').disabled = !st.redirectUrl; // level 3 is opt-in: needs a page you chose
  renderLock(await get('lock', null));
  $('count').textContent = `${t('locale_note')} ${(await get('events', [])).length}`;
}

document.querySelector('.lang-switch').onclick = async (e) => {
  const b = e.target.closest('button[data-lang]');
  if (!b || b.dataset.lang === TAA.lang) return;
  const settings = { ...(await get('settings', {})), locale: b.dataset.lang };
  await set({ settings });
  render();
};

$('tf').onsubmit = async (e) => {
  e.preventDefault();
  const value = $('tv').value.trim();
  if (!value) return;
  const triggers = await get('triggers', []);
  if (triggers.length >= 500) return say('trig_full');
  const kind = $('tk').value;
  if (triggers.some((x) => x.kind === kind && x.value.trim().toLowerCase() === value.toLowerCase())) return say('trig_dup');
  triggers.push({ id: crypto.randomUUID(), kind, value, sensitivity: $('ts').value, level: +$('tl').value, createdAt: Date.now() });
  await set({ triggers });
  $('tv').value = '';
  say('trig_added');
  render();
};

// FR-20: one site at a time. request() needs the click gesture, so it runs first.
$('sf').onsubmit = async (e) => {
  e.preventDefault();
  const h = hostOf($('sv').value);
  if (!h) return say('site_bad');
  let granted = false;
  try { granted = await chrome.permissions.request({ origins: origins(h) }); } catch { granted = false; }
  if (!granted) return say('site_denied');
  const id = PREFIX + h;
  const have = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  if (!have.length) {
    await chrome.scripting.registerContentScripts([{ id, matches: origins(h), js: FILES, runAt: 'document_idle', persistAcrossSessions: true }]);
  }
  // Registering only affects pages loaded later, so start watching tabs that are already open.
  for (const tab of await chrome.tabs.query({ url: origins(h) })) {
    chrome.scripting.executeScript({ target: { tabId: tab.id }, files: FILES }).catch(() => {}); // tab may be gone or protected
  }
  $('sv').value = '';
  say('site_added');
  render();
};

async function addPool(item) {
  const pool = await get('pool', []);
  if (pool.length >= 200) return say('pool_full');
  pool.push({ id: crypto.randomUUID(), category: 'general', favorite: false, pool: 'day', ...item });
  await set({ pool });
  render();
}
$('pf').onsubmit = (e) => {
  e.preventDefault();
  const value = $('pt').value.trim();
  if (value) { addPool({ type: 'text', value }); $('pt').value = ''; }
};

// FR-02: <= 1280 px, WebP, <= 2 MB. Re-encoding through canvas strips EXIF.
async function shrink(file) {
  const bmp = await createImageBitmap(file);
  const k = Math.min(1, 1280 / Math.max(bmp.width, bmp.height));
  const c = Object.assign(document.createElement('canvas'), { width: Math.round(bmp.width * k), height: Math.round(bmp.height * k) });
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  // Firefox may not encode WebP, so fall back to JPEG. Either way the canvas re-encode strips EXIF.
  for (const [fmt, q] of [['image/webp', 0.85], ['image/webp', 0.7], ['image/webp', 0.5], ['image/jpeg', 0.8], ['image/jpeg', 0.6]]) {
    const b = await new Promise((r) => c.toBlob(r, fmt, q));
    if (b && b.type === fmt && b.size <= 2 * 1024 * 1024) {
      return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
    }
  }
  return null;
}
$('pi').onsubmit = async (e) => {
  e.preventDefault();
  try {
    const value = await shrink($('pfile').files[0]);
    if (!value) return say('too_big');
    await addPool({ type: 'image', value, altText: $('palt').value.trim() });
    $('pi').reset();
  } catch { say('bad_file'); }
};

// FR-17. shortcut: images ride inside the JSON as data URLs, no zip. Add a zip when exports get big.
$('exp').onclick = async () => {
  const { snoozeUntil, ...shared } = await get('settings', {}); // a snooze is not exported. The lock lives under its own key, so it never is.
  const data = { app: 'they-aint-allat', v: 1, triggers: await get('triggers', []), pool: await get('pool', []), events: await get('events', []), letters: await get('letters', []), reasons: await get('reasons', []), settings: shared };
  const a = Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' })), download: 'they-aint-allat-export.json' });
  a.click();
  URL.revokeObjectURL(a.href);
};

const union = (a, b) => [...new Map([...a, ...b].map((x) => [x.id, x])).values()];
$('imp').onclick = () => $('ifile').click();
$('ifile').onchange = async () => {
  try {
    // clean() accepts both the current app id and the pre-rename 'she-aint-allat' exports.
    const c = clean(JSON.parse(await $('ifile').files[0].text()));
    if (!c) throw new Error('bad');
    const cur = await get('settings', {});
    await set({
      triggers: union(await get('triggers', []), c.triggers).slice(0, 500),
      pool: union(await get('pool', []), c.pool).slice(0, 200),
      events: union(await get('events', []), c.events).slice(-5000),
      letters: union(await get('letters', []), c.letters).slice(0, 50),
      reasons: union(await get('reasons', []), c.reasons).slice(0, 30),
      settings: { ...cur, locale: c.locale, ...(c.region ? { region: c.region } : {}), ...(c.redirectUrl ? { redirectUrl: c.redirectUrl } : {}) }
    });
    say('imported');
    render();
  } catch { say('bad_file'); }
  $('ifile').value = '';
};

$('wipe').onclick = async () => {
  if (!confirm(t('del_confirm'))) return;
  await TAA.lock.wipe();
  render();
};

// FR-05: level 3 target. It must be https and must not match one of your own triggers, or it would send you in circles.
$('rdf').onsubmit = async (e) => {
  e.preventDefault();
  const u = validRedirect($('redir').value);
  if (!u) return say('redirect_bad');
  let dec = u;
  try { dec = decodeURIComponent(u); } catch { /* keep raw */ }
  const m = M.build(await get('triggers', []));
  if (M.scanUrl(m, u) || M.scan(m, dec, { compact: true })) return say('redirect_loop');
  await set({ settings: { ...(await get('settings', {})), redirectUrl: u } });
  say('redirect_saved');
  render();
};
$('redirClear').onclick = async () => {
  const { redirectUrl, ...rest } = await get('settings', {});
  await set({ settings: rest });
  say('cleared');
  render();
};

// FR-18: passphrase gate. Not encryption, see lock.js.
function renderLock(lock) {
  $('lockf').hidden = !!lock;
  $('lockoff').hidden = !lock;
  $('lockstate').textContent = t(lock ? 'lock_is_on' : 'lock_is_off');
  $('lockstate').classList.toggle('on', !!lock);
}
$('lockf').onsubmit = async (e) => {
  e.preventDefault();
  const p = $('lp').value;
  if (p.length < 8) return say('lock_short');
  const minutes = +$('lm').value;
  const lock = await TAA.lock.make(p, minutes);
  await set({ lock });
  await chrome.storage.session.set({ unlockedUntil: Date.now() + minutes * 60e3 }); // do not lock yourself out of the page you are on
  $('lp').value = '';
  render();
};
$('lockoff').onsubmit = async (e) => {
  e.preventDefault();
  const lock = await get('lock', null);
  if (!lock) return;
  if (!(await TAA.lock.verify($('lc').value, lock))) return say('lock_wrong');
  await chrome.storage.local.remove('lock');
  $('lc').value = '';
  render();
};

render();

// Highlight the settings section you are looking at.
if ('IntersectionObserver' in window) {
  const links = new Map([...document.querySelectorAll('.side a[href^="#"]')].map((a) => [a.getAttribute('href').slice(1), a]));
  const io = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) { links.forEach((a) => a.removeAttribute('aria-current')); links.get(e.target.id).setAttribute('aria-current', 'true'); }
  }, { rootMargin: '-20% 0px -70% 0px' });
  links.forEach((_, id) => io.observe($(id)));
}
