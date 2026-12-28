// Content script. Runs only on origins the user granted (registered at runtime by options.js).
// Matches the user's own browsing against the user's own list, in memory. Never stores page content.
// shortcut: hidden nodes are scanned too, top frame only (spec S7 cross-origin frames deferred).
(() => {
  if (window.__taa) return;
  window.__taa = true;
  const { matcher: M, t } = TAA;

  if (M.isSafeHost(location.hostname)) return; // SAF-01

  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE']);
  const ATTRS = ['alt', 'title', 'aria-label', 'href', 'src'];
  const quiet = new Map(); // triggerId -> ms until quiet (10 min after continue)
  let m = M.build([]), seen = new WeakSet(), active = false, hostEl = null, rootEl = null, vt = 0, trigs = new Map(), snoozeUntil = 0;
  const FULL = 'all:initial;position:fixed;inset:0;z-index:2147483647';

  const send = (msg) => chrome.runtime.sendMessage(msg).catch(() => {});
  const fail = () => send({ type: 'badge', state: 'err' }); // fail open: never break the page
  const guard = (fn) => (...a) => { try { return fn(...a); } catch { fail(); } };
  const dec = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

  async function load() {
    const s = await chrome.storage.local.get(['triggers', 'settings']);
    m = M.build(s.triggers || []);
    trigs = new Map((s.triggers || []).map((x) => [x.id, x]));
    snoozeUntil = (s.settings && s.settings.snoozeUntil) || 0;
    if (s.settings && s.settings.locale) TAA.lang = s.settings.locale;
    seen = new WeakSet();
  }

  // FR-06: blur at once, before the background round trip. Fails open after 1.5 s so the page is never trapped.
  function veil() {
    const host = (hostEl = document.createElement('div'));
    host.style.cssText = FULL;
    rootEl = host.attachShadow({ mode: 'closed' });
    style(rootEl);
    rootEl.append(el('div', { className: 'wrap lv1' }));
    document.documentElement.append(host);
    vt = setTimeout(() => { unveil(); fail(); }, 1500);
  }
  function unveil() {
    clearTimeout(vt);
    if (hostEl) hostEl.remove();
    hostEl = rootEl = null;
    active = false;
  }

  // Level 3 (FR-05): replace this page with the user's own page. replace() keeps Back from looping.
  function go({ eventId, url }) {
    clearTimeout(vt);
    send({ type: 'resp', eventId, response: 'redirected' });
    location.replace(url);
    setTimeout(unveil, 3000); // if the navigation fails, never leave the page blurred
  }

  // signal: url | title | search | text | attr | link | img. Only the signal name is kept, never page content (FR-22).
  function check(id, signal) {
    if (!id || active || (quiet.get(id) || 0) > Date.now() || snoozeUntil > Date.now()) return;
    active = true;
    if ((trigs.get(id) || {}).level !== 0) veil();
    chrome.runtime.sendMessage({ type: 'hit', triggerId: id, domain: location.hostname })
      .then((r) => (r && !r.error ? (r.level === 3 ? go(r) : show(id, r, signal)) : unveil()))
      .catch(unveil);
  }

  // S1, S2: URL and title
  const scanMeta = guard(() => {
    const u = location.href;
    check(M.scanUrl(m, u) || M.scan(m, dec(u), { compact: true }), 'url');
    check(M.scan(m, document.title, { compact: true }), 'title');
  });

  // S4 to S6: text, attributes, links
  const text = guard((n) => {
    if (seen.has(n) || n.data.length < 2) return;
    seen.add(n);
    check(M.scan(m, n.data.slice(0, 20000)), n.parentNode && n.parentNode.nodeName === 'TITLE' ? 'title' : 'text');
  });
  const attrs = guard((el) => {
    if (seen.has(el)) return;
    seen.add(el);
    for (const a of ['alt', 'title', 'aria-label']) {
      const v = el.getAttribute(a);
      if (v) check(M.scan(m, v, { compact: true }), 'attr');
    }
    if (el.tagName === 'IMG' && el.getAttribute('src')) {
      try { check(M.scan(m, dec(new URL(el.src).pathname.split('/').pop()), { compact: true }), 'img'); } catch { /* bad src */ }
    }
    if (el.tagName === 'A' && el.getAttribute('href')) check(M.scanUrl(m, el.href) || M.scan(m, dec(el.href), { compact: true }), 'link');
  });

  // Idle-slice queue: <= 200 nodes per slice, remainder deferred (6.4).
  const queue = [];
  let walker = null, scheduled = false;
  const filter = { acceptNode: (n) => (n.nodeType === 1 && (SKIP.has(n.tagName) || n === hostEl) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT) };
  const idle = (f) => (window.requestIdleCallback ? requestIdleCallback(f, { timeout: 1000 }) : setTimeout(f, 50)); // timeout: busy pages never go idle
  const schedule = () => { if (!scheduled) { scheduled = true; idle(slice); } };
  // shortcut: queue capped at 5000, oldest dropped on pages that change faster than we scan. Upgrade: queue roots, not every added node.
  const enqueue = (n) => { if (n !== hostEl) { if (queue.length >= 5000) queue.shift(); queue.push(n); schedule(); } };

  const slice = guard(() => {
    scheduled = false;
    if (document.hidden) return;
    const t0 = performance.now(); // 8 ms idle budget (6.4)
    for (let n = 0; n < 200 && performance.now() - t0 < 8; ) {
      if (!walker) {
        const r = queue.shift();
        if (!r) break;
        if (!r.isConnected) continue;
        if (r.nodeType === 3) { text(r); n++; continue; }
        if (r.nodeType === 1) { attrs(r); n++; }
        walker = document.createTreeWalker(r, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, filter);
      }
      const x = walker.nextNode();
      n++;
      if (!x) { walker = null; continue; }
      if (x.nodeType === 3) text(x);
      else {
        attrs(x);
        if (x.shadowRoot) { observe(x.shadowRoot); enqueue(x.shadowRoot); } // S8: open roots only
      }
    }
    if (queue.length || walker) schedule();
  });

  const mo = new MutationObserver(guard((recs) => {
    for (const r of recs) {
      if (r.type === 'childList') r.addedNodes.forEach(enqueue);
      else { seen.delete(r.target); enqueue(r.target); }
    }
  }));
  const observe = (root) => mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ATTRS });
  const fullScan = () => { scanMeta(); enqueue(document.documentElement); };

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) mo.disconnect(); // observers paused when tab hidden
    else { observe(document); fullScan(); }
  });

  // S3: search boxes, never password, payment or one-time-code fields
  const isSearch = (el) => {
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return false;
    if (el.type === 'password' || /cc-|one-time-code|password/.test(el.autocomplete || '')) return false;
    return el.type === 'search' || el.getAttribute('role') === 'searchbox' || /^(q|query|p|text|search|search_query|k)$/.test(el.name || '') ||
      /search|cari/i.test(el.getAttribute('aria-label') || el.placeholder || '');
  };
  let deb;
  document.addEventListener('input', (e) => {
    if (!isSearch(e.target)) return;
    clearTimeout(deb);
    deb = setTimeout(guard(() => check(M.scan(m, e.target.value, { compact: true }), 'search')), 150);
  }, true);

  chrome.runtime.onMessage.addListener((msg) => { if (msg.type === 'url') scanMeta(); }); // SPA navigation
  chrome.storage.onChanged.addListener((c) => { if (c.triggers || c.settings) load().then(fullScan); });

  // Overlay: closed shadow root, constructable stylesheet (page CSP cannot block it).
  const CSS = `
  *{box-sizing:border-box}
  .wrap{--surface:#FFFFFF;--fg:#10202B;--muted:#4C6370;--line:#CFE9DD;--line-strong:#3E9480;--accent:#10202B;--accent-hover:#1E3B4A;--on:#C9F7D8;--focus:#0B7A6B;
    --grad:linear-gradient(135deg,#C9F7D8 0%,#5EE0C8 100%);--grad-ink:#10202B;
    font:16px/1.5 system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;color:var(--fg)}
  @media (prefers-color-scheme:dark){.wrap{--surface:#112530;--fg:#E9F7F2;--muted:#9FBDC2;--line:#23414F;--line-strong:#4E7D90;--accent:#5EE0C8;--accent-hover:#8BEDDC;--on:#10202B;--focus:#7FE9D2}}
  .lv1,.lv2{position:fixed;inset:0;display:grid;place-items:center;padding:16px}
  .lv1{background:rgb(11 23 32/.45);-webkit-backdrop-filter:blur(22px) saturate(1.1);backdrop-filter:blur(22px) saturate(1.1)}
  .lv2{background-color:#F2FAF6;background-image:radial-gradient(700px 380px at 50% -140px,#D2F7E7 0%,rgba(210,247,231,0) 72%)}
  @media (prefers-color-scheme:dark){.lv2{background-color:#0B1720;background-image:radial-gradient(700px 380px at 50% -140px,#123C3B 0%,rgba(18,60,59,0) 72%)}}
  .lv0{width:min(360px,calc(100vw - 32px))}
  .card{background:linear-gradient(var(--surface),var(--surface)) padding-box,var(--grad) border-box;border:2px solid transparent;border-radius:24px;padding:18px;width:min(460px,100%);
    box-shadow:0 24px 64px rgb(8 14 20/.4);animation:in 300ms cubic-bezier(.16,1,.3,1)}
  .top{display:flex;align-items:center;gap:10px;margin:-18px -18px 14px;padding:10px 18px;border-radius:22px 22px 0 0;background:var(--grad);color:#10202B;font-size:.8rem;font-weight:600;letter-spacing:.01em}
  .top svg{flex:none;display:block}
  .tile{border-radius:16px;padding:20px;margin-bottom:14px;display:grid;place-items:center;text-align:center;min-height:96px;font-size:1.125rem;line-height:1.6}
  .tile img{max-width:100%;max-height:50vh;border-radius:12px;display:block}
  .tile p{margin:0;overflow-wrap:anywhere}
  .tile small{display:block;font-size:.8rem;opacity:.8;margin-bottom:6px}
  .timer{margin:0 0 12px;color:var(--muted);font-size:.875rem;text-align:center}
  .timer:empty{display:none}
  .row{display:flex;gap:8px;flex-wrap:wrap}
  button{font:inherit;font-weight:600;min-height:46px;padding:0 16px;border-radius:14px;cursor:pointer;border:1.5px solid var(--line-strong);background:transparent;color:var(--fg);flex:1;
    transition:background-color .15s,border-color .15s,transform .12s,filter .15s}
  button:hover{background:rgba(127,127,127,.12)}
  button:active:not(:disabled){transform:translateY(1px)}
  button.primary{background:var(--grad);border-color:transparent;color:var(--grad-ink)}
  button.primary:hover{background:var(--grad);border-color:transparent;filter:brightness(.96)}
  button:disabled{opacity:.5;cursor:not-allowed}
  button:focus-visible{outline:3px solid var(--focus);outline-offset:2px}
  button.link{display:block;flex:none;margin:8px auto 0;min-height:40px;padding:0 10px;border:0;background:transparent;text-decoration:underline;text-underline-offset:3px;color:var(--muted);font-weight:500;font-size:.875rem}
  button.link:hover{color:var(--fg)}
  .why{margin:6px 0 0;color:var(--muted);font-size:.875rem;text-align:center;overflow-wrap:anywhere}
  .why:empty{display:none}
  @keyframes in{from{opacity:0;transform:scale(.94) translateY(6px)}to{opacity:1;transform:none}}
  @keyframes fade{from{opacity:0}to{opacity:1}}
  @media (prefers-reduced-motion:reduce){.card{animation:fade 120ms linear}button{transition:none}}`;
  // Firefox content scripts cannot always hand a constructed sheet to the page's shadow root, so fall back to a <style> element.
  let sheet = null;
  try { sheet = new CSSStyleSheet(); sheet.replaceSync(CSS); } catch { sheet = null; }
  function style(root) {
    try { if (!sheet) throw new Error('no sheet'); root.adoptedStyleSheets = [sheet]; } catch { root.append(el('style', { textContent: CSS })); }
  }
  const PASTEL = [['#C9F7D8', '#10202B'], ['#CDEBFF', '#0E2A3F'], ['#FFF1BD', '#2E2500'], ['#FFD7E3', '#3A0A1E'], ['#E6DDFF', '#20123F']];

  const SVG_NS = 'http://www.w3.org/2000/svg';
  let markSeq = 0;
  // Inline squircle mark (same drawing as icons/icon.svg) so the overlay never needs an image URL.
  function mark(size) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    for (const [k, v] of [['viewBox', '0 0 128 128'], ['width', size], ['height', size], ['aria-hidden', 'true']]) svg.setAttribute(k, v);
    const id = 'taa-m' + (++markSeq);
    const grad = document.createElementNS(SVG_NS, 'linearGradient');
    for (const [k, v] of [['id', id], ['x1', '0'], ['y1', '0'], ['x2', '1'], ['y2', '1']]) grad.setAttribute(k, v);
    for (const [o, c] of [['0', '#C9F7D8'], ['1', '#5EE0C8']]) {
      const s = document.createElementNS(SVG_NS, 'stop');
      s.setAttribute('stop-color', c);
      if (o === '1') s.setAttribute('offset', o);
      grad.append(s);
    }
    const defs = document.createElementNS(SVG_NS, 'defs');
    defs.append(grad);
    svg.append(defs);
    const shape = (tag, attrs) => {
      const n = document.createElementNS(SVG_NS, tag);
      for (const k in attrs) n.setAttribute(k, attrs[k]);
      svg.append(n);
    };
    shape('rect', { width: 128, height: 128, rx: 34, fill: `url(#${id})` });
    for (const d of ['M17 47Q36 42 55 48', 'M72 34Q93 12 112 31']) shape('path', { d, fill: 'none', stroke: '#10202B', 'stroke-width': 12, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    for (const cx of [36, 92]) shape('ellipse', { cx, cy: 80, rx: 22, ry: 24, fill: '#fff', stroke: '#10202B', 'stroke-width': 5 });
    for (const [cx, hx] of [[44, 48.55], [100, 104.55]]) {
      shape('circle', { cx, cy: 82, r: 13, fill: '#10202B' });
      shape('circle', { cx: hx, cy: 77.45, r: 3.9, fill: '#fff' });
    }
    return svg;
  }

  function el(tag, props, ...kids) {
    const e = Object.assign(document.createElement(tag), props);
    e.append(...kids);
    return e;
  }

  function show(id, { eventId, level, item }, signal) {
    const prev = document.activeElement;
    clearTimeout(vt);
    if (!hostEl) { // no veil (level 0, or escalated from 0): build the host now
      hostEl = document.createElement('div');
      rootEl = hostEl.attachShadow({ mode: 'closed' });
    }
    const host = hostEl, root = rootEl;
    host.style.cssText = level === 0 ? 'all:initial;position:fixed;right:16px;bottom:16px;z-index:2147483647' : FULL;
    root.replaceChildren(); // drops the veil, same host so there is no flicker
    style(root);

    const [bg, ink] = PASTEL[Math.floor(Math.random() * PASTEL.length)];
    const tile = el('div', { className: 'tile' });
    tile.style.background = bg;
    tile.style.color = ink;
    if (item.type === 'image') tile.append(el('img', { src: item.value, alt: item.altText || t('pic') }));
    else tile.append(el('p', { textContent: item.value || t('fallback') }));
    if (item.category === 'reality') tile.prepend(el('small', { textContent: t('reason_label') }));

    let tick, auto, left = 30;
    const back = el('button', { className: 'primary', textContent: level === 0 ? t('close') : t('back') });
    const cont = level === 0 ? null : el('button', { textContent: t('cont'), disabled: level === 2 });
    const timer = level === 2 ? el('p', { className: 'timer', textContent: t('wait', left) }) : null;
    timer && timer.setAttribute('aria-hidden', 'true');
    // FR-22: names the trigger and the signal, never the page content.
    const why = el('button', { className: 'link', textContent: t('why') });
    const whyText = el('p', { className: 'why' });
    why.setAttribute('aria-expanded', 'false');
    whyText.setAttribute('role', 'status');
    why.onclick = () => {
      const open = why.getAttribute('aria-expanded') === 'true';
      why.setAttribute('aria-expanded', String(!open));
      whyText.textContent = open ? '' : t('why_text', (trigs.get(id) || {}).value || '', t('sig_' + signal));
    };
    const help = el('button', { className: 'link', textContent: t('support'), onclick: () => send({ type: 'support' }) });
    const head = level > 0 ? el('div', { className: 'top' }, mark(26), el('span', { textContent: t('label') })) : null;
    if (head) head.setAttribute('aria-hidden', 'true');
    const card = el('div', { className: 'card' }, ...(head ? [head] : []), tile, ...(timer ? [timer] : []), el('div', { className: 'row' }, back, ...(cont ? [cont] : [])), ...(level > 0 ? [why, whyText, help] : []));
    const wrap = el('div', { className: 'wrap lv' + level }, card);
    wrap.setAttribute('role', level === 0 ? 'status' : 'alertdialog');
    wrap.setAttribute('aria-label', t('label'));
    if (level > 0) wrap.setAttribute('aria-modal', 'true');
    root.append(wrap);

    // No page-visible state (no `inert` on body): a site could watch it to learn which words match. Focus trap instead.
    const trap = (e) => { if (e.target !== host) back.focus(); };
    const done = (response) => {
      clearInterval(tick); clearTimeout(auto);
      removeEventListener('keydown', onKey, true);
      document.removeEventListener('focusin', trap, true);
      host.remove(); hostEl = rootEl = null; active = false;
      if (prev && prev.focus) prev.focus();
      send({ type: 'resp', eventId, response });
      if (response !== 'went_back') quiet.set(id, Date.now() + 10 * 60e3);
    };
    // SAF-02: Escape always works on levels 0 and 1. "Take me back" is live from second 0 on level 2.
    const onKey = (e) => { if (e.key === 'Escape' && level < 2) done(level === 0 ? 'dismissed' : 'continued'); };
    addEventListener('keydown', onKey, true);

    back.onclick = () => {
      if (level === 0) return done('dismissed');
      done('went_back');
      if (history.length > 1) history.back(); else location.replace('about:blank');
    };
    if (cont) cont.onclick = () => done('continued');
    if (level === 0) auto = setTimeout(() => done('dismissed'), 10000);
    if (level === 2) {
      tick = setInterval(() => {
        left--;
        timer.textContent = left > 0 ? t('wait', left) : '';
        if (left <= 0) { cont.disabled = false; clearInterval(tick); }
      }, 1000);
    }

    if (!host.isConnected) document.documentElement.append(host);
    if (level > 0) { document.addEventListener('focusin', trap, true); back.focus(); }
  }

  (async () => {
    try {
      await load();
      send({ type: 'badge', state: 'ok' });
      observe(document);
      fullScan();
    } catch { fail(); }
  })();
})();
