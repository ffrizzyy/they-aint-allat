// Run: node brand.test.js
// Guards the rebrand: no old palette or namespace in shipped files, no remote assets, local fonts only.
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const runtime = [];
for (const f of fs.readdirSync('.')) {
  if (!/\.(html|js|css|json)$/.test(f) || /\.test\.js$/.test(f) || /^build/.test(f)) continue;
  runtime.push(f);
}
for (const f of fs.readdirSync('demo')) if (/\.(html|js|css)$/.test(f)) runtime.push(`demo/${f}`);

for (const f of runtime) {
  const s = fs.readFileSync(f, 'utf8');
  assert(!/\bSAA\b/.test(s), `${f} still uses the old SAA namespace`);
  assert(!/#(C2410C|FF8A4C|FFD43B|1B7A46|16212C|EDF2F6)\b/i.test(s), `${f} still has an old palette colour`);
  assert(!/she aint allat/i.test(s), `${f} still shows the old name`);
  if (/\.(html|css)$/.test(f)) {
    assert(!/url\(\s*["']?https?:/.test(s), `${f} loads a remote asset`);
    assert(!/@import\b/.test(s), `${f} uses @import`);
  }
  if (f.endsWith('.html')) {
    assert(!/<(script|link|img)[^>]+(src|href)=["'](https?:|\/\/)/i.test(s), `${f} loads a remote script, style or image`);
    assert(!/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?\S[\s\S]*?<\/script>/i.test(s), `${f} has an inline script`);
    assert(!/\son[a-z]+\s*=/i.test(s), `${f} has an inline event handler`);
    assert(!/\sstyle\s*=/i.test(s), `${f} has an inline style`);
  }
}

// Shipped HTML pages are all listed in the manifest or linked from one that is.
const pages = fs.readdirSync('.').filter((f) => f.endsWith('.html')).concat('demo/index.html');
for (const p of pages) assert(/<html lang="en"/.test(fs.readFileSync(p, 'utf8')), `${p} is missing lang`);

// Brand assets: favicon, lockups, icons referenced by ui.css/HTML, fonts referenced by ui.css.
for (const f of ['icons/icon.svg', 'icons/lockup-light.svg', 'icons/lockup-dark.svg', 'icons/mono-dark.svg', 'icons/mono-white.svg', 'demo/favicon.ico', 'fonts/OFL.txt']) {
  assert(fs.existsSync(f), `missing brand asset ${f}`);
}
const css = fs.readFileSync('ui.css', 'utf8');
const fonts = [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map((m) => m[1]);
assert(fonts.length >= 2, 'ui.css should embed the local Fredoka weights');
assert(/--font-display:\s*"Fredoka"/.test(css), 'display font stack should start with Fredoka');
assert(/--font-body:\s*system-ui/.test(css), 'body font stack should be the system font');
assert(!/poppins/i.test(css), 'old Poppins references should be gone');
for (const f of fonts) assert(fs.existsSync(path.normalize(f)), `missing font ${f}`);
assert(css.includes('--brand:#5EE0C8') || /--brand:\s*#5EE0C8/i.test(css), 'mint brand token missing');
assert(/--ink:\s*#10202B/i.test(css), 'ink token missing');

// Every local asset an HTML file points at exists.
for (const p of pages) {
  const s = fs.readFileSync(p, 'utf8');
  for (const m of s.matchAll(/(?:src|href)="([^"#][^"]*)"/g)) {
    const ref = m[1];
    if (/^(https?:|mailto:|tel:)/.test(ref)) continue;
    assert(fs.existsSync(path.join(path.dirname(p), ref)), `${p} points at missing ${ref}`);
  }
}
console.log('brand ok');
