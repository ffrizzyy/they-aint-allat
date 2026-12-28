// Run: node i18n.test.js
// EN and ID must stay in lockstep, and user text must never be read as a replacement pattern.
const assert = require('node:assert');
const vm = require('node:vm');
const fs = require('node:fs');
const ctx = { navigator: { language: 'en-US' } };
ctx.globalThis = ctx;
vm.createContext(ctx);
vm.runInContext(fs.readFileSync('i18n.js', 'utf8'), ctx);
const { D, t } = ctx.TAA;

const en = Object.keys(D.en).sort();
const id = Object.keys(D.id).sort();
for (const k of en) assert(k in D.id, `missing ID string: ${k}`);
for (const k of id) assert(k in D.en, `missing EN string: ${k}`);
assert.deepEqual(id, en);
for (const k of en) {
  assert(typeof D.en[k] === 'string' && D.en[k].trim(), `empty EN string: ${k}`);
  assert(typeof D.id[k] === 'string' && D.id[k].trim(), `empty ID string: ${k}`);
  const holes = (s) => (s.match(/\{[nsw]\}/g) || []).sort().join();
  assert.equal(holes(D.id[k]), holes(D.en[k]), `placeholders differ in: ${k}`);
}
assert.equal(D.en.title, 'they aint allat');
assert.equal(D.id.title, 'they aint allat');

ctx.TAA.lang = 'en';
assert.equal(t('wait', '5$&6'), 'You can continue in 5$&6s', '$ patterns stay literal');
assert.equal(t('why_text', '$&', "$'"), 'Matched "$&" in $\'.');
assert.equal(t('missing_key'), 'missing_key');
ctx.TAA.lang = 'id';
assert.equal(t('title'), 'they aint allat');
console.log('i18n ok');
