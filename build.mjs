// Concatenates src/ into a single dependency-free file: dist/ha-nightgraph.js
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));
const files = ['util.js', 'engine.js', 'data.js', 'card.js', 'editor.js', 'index.js'];
const body = files.map((f) => `// ---- ${f} ----\n` + readFileSync(new URL(`./src/${f}`, import.meta.url), 'utf8')).join('\n');
const out = `/*! NightGraph v${pkg.version} — canvas charts for Home Assistant. MIT License. https://github.com/nattgud/ha-nightgraph */
(() => {
'use strict';
const NG_VERSION = '${pkg.version}';
${body}
})();
`;
mkdirSync(new URL('./dist/', import.meta.url), { recursive: true });
writeFileSync(new URL('./dist/ha-nightgraph.js', import.meta.url), out);
console.log(`built dist/ha-nightgraph.js (${(out.length / 1024).toFixed(1)} kB)`);
