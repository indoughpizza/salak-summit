// membuka game.pak menjadi folder public sebelum dipasang
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { dirname, join, normalize } from 'node:path';
const isi = JSON.parse(gunzipSync(readFileSync('game.pak')));
for (const [f, b] of Object.entries(isi)) { const t = join('public', normalize(f)); if (!t.startsWith('public')) throw Error(f); mkdirSync(dirname(t), { recursive: true }); writeFileSync(t, Buffer.from(b, 'base64')); }
console.log(Object.keys(isi).length + ' file siap');
