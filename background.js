// Service worker: pool pick, ladder escalation, event log, badge. No network.
if (typeof importScripts === 'function') importScripts('rules.js'); // service worker (Chrome). Firefox loads rules.js from the manifest.
const DAY = 864e5;
const LEGACY_PREFIX = 'saa-', SCRIPT_PREFIX = 'taa-';
// One writer at a time: read-modify-write on `events`, ladder state and pool state must not interleave.
let chain = Promise.resolve();
const locked = (fn) => (chain = chain.catch(() => {}).then(fn));

async function get(k, d) { return (await chrome.storage.local.get(k))[k] ?? d; }

// Rename registered content scripts left over from the old brand (saa-* -> taa-*). Granted site permissions stay untouched.
async function migrateScripts() {
  if (!chrome.scripting || !chrome.scripting.getRegisteredContentScripts) return;
  const all = await chrome.scripting.getRegisteredContentScripts();
  const legacy = all.filter((x) => x.id.startsWith(LEGACY_PREFIX));
  if (!legacy.length) return;
  for (const s of legacy) {
    const id = SCRIPT_PREFIX + s.id.slice(LEGACY_PREFIX.length);
    if (all.some((x) => x.id === id)) await chrome.scripting.unregisterContentScripts({ ids: [s.id] });
    else {
      await chrome.scripting.registerContentScripts([{ id, matches: s.matches, js: s.js, runAt: s.runAt || 'document_idle', persistAcrossSessions: true }]);
      await chrome.scripting.unregisterContentScripts({ ids: [s.id] });
    }
  }
}
const safeMigrate = () => migrateScripts().catch(() => {});
if (chrome.runtime.onInstalled) chrome.runtime.onInstalled.addListener(safeMigrate);
if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(safeMigrate);
safeMigrate();

chrome.webNavigation.onHistoryStateUpdated.addListener((d) => {
  chrome.tabs.sendMessage(d.tabId, { type: 'url' }, { frameId: d.frameId }).catch(() => {}); // tab may have no content script
});

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  handle(msg, sender).then(reply, (e) => reply({ error: String(e) }));
  return true;
});

// FR-07: night pool by local hour, favorites weighted, no immediate repeat.
async function pick() {
  const { rules } = TAA;
  const pool = rules.poolFor(rules.withReasons(await get('pool', []), await get('reasons', [])), new Date().getHours());
  return locked(async () => {
    const { last } = await chrome.storage.session.get('last');
    const p = rules.choose(pool, last, Math.random);
    if (!p) return { type: 'text', value: null };
    await chrome.storage.session.set({ last: p.id });
    return p;
  });
}

const logEvent = (e) => locked(async () => {
  const events = (await get('events', [])).filter((x) => x.at > Date.now() - 365 * DAY).slice(-4999); // default retention 12 months
  events.push(e);
  await chrome.storage.local.set({ events });
});

async function handle(msg, sender) {
  if (msg.type === 'badge') {
    const tabId = sender.tab && sender.tab.id;
    if (tabId == null) return;
    const ok = msg.state === 'ok';
    await chrome.action.setBadgeText({ tabId, text: ok ? '•' : '!' });
    await chrome.action.setBadgeBackgroundColor({ tabId, color: ok ? '#5EE0C8' : '#B42318' });
    if (chrome.action.setBadgeTextColor) await chrome.action.setBadgeTextColor({ tabId, color: ok ? '#10202B' : '#FFFFFF' });
    return;
  }
  if (msg.type === 'hit') {
    const triggers = await get('triggers', []);
    const trig = triggers.find((t) => t.id === msg.triggerId);
    if (!trig) return null;
    const settings = await get('settings', {});
    const now = Date.now();
    if ((settings.snoozeUntil || 0) > now) return null; // FR-08: snoozed, the content script also checks
    const { rules } = TAA;
    // Ladder state is read-modify-write, so it runs inside the lock (concurrent tabs must count each other's fires).
    const { level, url } = await locked(async () => {
      const { fires = {} } = await chrome.storage.session.get('fires');
      let lv = rules.level(trig.level, fires[trig.id] || [], now), target;
      fires[trig.id] = [...(fires[trig.id] || []).filter((x) => x > now - rules.WINDOW), now];
      await chrome.storage.session.set({ fires });
      if (lv === 3) { // FR-05: opt-in redirect. Falls back to level 2 without a valid target, or if this tab was redirected in the last 30 s (no loops).
        const { redirected = {} } = await chrome.storage.session.get('redirected');
        const tab = sender.tab && sender.tab.id;
        const t = rules.validRedirect(settings.redirectUrl || '');
        if (!t || redirected[tab] > now - 30e3) lv = 2;
        else { target = t; redirected[tab] = now; await chrome.storage.session.set({ redirected }); }
      }
      return { level: lv, url: target };
    });
    const id = crypto.randomUUID();
    await logEvent({ id, at: now, domain: msg.domain, triggerId: trig.id, level, response: null }); // never URL, query or text
    return { eventId: id, level, url, item: level === 3 ? null : await pick() };
  }
  if (msg.type === 'resp') {
    await locked(async () => {
      const events = await get('events', []);
      const e = events.find((x) => x.id === msg.eventId);
      if (e) { e.response = msg.response; await chrome.storage.local.set({ events }); }
    });
    return;
  }
  if (msg.type === 'support') { // SAF-04: one tap from the overlay
    await chrome.tabs.create({ url: chrome.runtime.getURL('support.html') });
    return;
  }
  if (msg.type === 'manual') { // popup: urge button (FR-03); 'looked' stays valid for events logged by older builds
    await logEvent({ id: crypto.randomUUID(), at: Date.now(), domain: '', triggerId: null, level: null, response: msg.response });
    return msg.response === 'manual' ? pick() : null;
  }
}
