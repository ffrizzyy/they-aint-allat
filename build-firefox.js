// Builds dist/firefox from the Chrome sources plus manifest.firefox.json. No dependencies.
// Run: node build-firefox.js
const fs = require('fs');
const out = 'dist/firefox';
fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(`${out}/icons`, { recursive: true });
fs.mkdirSync(`${out}/fonts`, { recursive: true });
const runtime = (f) => /\.(js|html|css)$/.test(f) && !/\.test\.js$/.test(f) && !/^build/.test(f);
const files = fs.readdirSync('.').filter(runtime);
for (const f of files) fs.copyFileSync(f, `${out}/${f}`);
for (const f of fs.readdirSync('icons')) fs.copyFileSync(`icons/${f}`, `${out}/icons/${f}`);
const fonts = fs.readdirSync('fonts').filter((f) => /\.(woff2|txt)$/.test(f));
for (const f of fonts) fs.copyFileSync(`fonts/${f}`, `${out}/fonts/${f}`);
fs.copyFileSync('manifest.firefox.json', `${out}/manifest.json`);
console.log(`dist/firefox: ${files.length + 1} files, ${fs.readdirSync('icons').length} icons, ${fonts.length} fonts`);
