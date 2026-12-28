const { t } = TAA;
const { move, REASONS_CAP } = TAA.rules;
const $ = (id) => document.getElementById(id);
const apply = () => document.querySelectorAll('[data-i18n]').forEach((e) => (e.textContent = t(e.dataset.i18n)));
const get = async () => (await chrome.storage.local.get('reasons')).reasons || [];
const save = async (reasons) => { await chrome.storage.local.set({ reasons }); render(); };

async function render() {
  const list = await get();
  const rows = list.map((r, i) => {
    const left = document.createElement('div');
    left.append(Object.assign(document.createElement('p'), { textContent: r.text, className: 'item rea-text' }));

    const act = (key, icon, fn, o = {}) => {
      const b = Object.assign(document.createElement('button'), { type: 'button', className: 'ib' + (o.danger ? ' danger' : ''), onclick: fn, disabled: !!o.disabled });
      const name = t(key);
      b.title = name;
      b.setAttribute('aria-label', `${name}: ${r.text}`.slice(0, 80));
      if (o.pressed !== undefined) b.setAttribute('aria-pressed', String(!!o.pressed));
      b.append(TAA.icon(icon, 'bi'));
      return b;
    };
    const row = document.createElement('div');
    row.className = 'row acts';
    row.append(
      act('rea_show', r.inPool ? 'eye' : 'eyeoff', async () => save((await get()).map((x) => (x.id === r.id ? { ...x, inPool: !x.inPool } : x))), { pressed: !!r.inPool }),
      act('up', 'uparrow', async () => save(move(await get(), r.id, -1)), { disabled: i === 0 }),
      act('down', 'downarrow', async () => save(move(await get(), r.id, 1)), { disabled: i === list.length - 1 }),
      act('remove', 'trash', async () => save((await get()).filter((x) => x.id !== r.id)), { danger: true })
    );
    const li = document.createElement('li');
    li.append(left, row);
    return li;
  });
  $('list').replaceChildren(...(rows.length ? rows : [Object.assign(document.createElement('li'), { textContent: t('rea_empty'), className: 'empty' })]));
}

$('rf').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('text').value.trim();
  if (!text) return;
  const list = await get();
  if (list.length >= REASONS_CAP) { $('msg').textContent = t('rea_full'); return; }
  list.push({ id: crypto.randomUUID(), text, inPool: true });
  $('text').value = '';
  $('msg').textContent = '';
  save(list);
};

(async () => {
  const { settings } = await chrome.storage.local.get('settings');
  if (settings && settings.locale) TAA.lang = settings.locale;
  document.documentElement.lang = TAA.lang;
  document.title = `${t('reasons')} · ${t('title')}`;
  apply();
  render();
})();
