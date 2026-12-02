// Art pipeline helper.
//
//   node tools/art.mjs manifest   -> writes assets/art-manifest.json: every entity that can have art,
//                                    its target file path and a generation prompt.
//   node tools/art.mjs apply      -> for every entity whose image exists on disk at its target path
//                                    (any of .png .webp .jpg), sets "art" in the data JSON.
//
// Images are looked up at assets/<kind>/<id>.<ext>, e.g. assets/enemies/drunk_heckler.png
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const STYLE = 'painterly vintage jazz poster illustration, rich warm colors, bold shapes, no text';
const KINDS = {
  cards: { file: 'cards', dir: 'cards', prompt: (id, c) => `${c.name}: jazz-themed card illustration${c.flavor ? ' — ' + c.flavor : ''}` },
  enemies: { file: 'enemies', dir: 'enemies' },
  relics: { file: 'relics', dir: 'relics', prompt: (id, r) => `${r.name}, a single object on a dark background, ${r.desc}` },
  drinks: { file: 'drinks', dir: 'drinks', prompt: (id, d) => `${d.name}, a vintage glass or cup on a bar top` },
  events: { file: 'events', dir: 'events', prompt: (id, e) => `${e.name}: ${e.text}` },
  characters: { file: 'characters', dir: 'characters' },
  eras: { file: 'eras', dir: 'eras' },
};
const EXTS = ['png', 'webp', 'jpg', 'jpeg'];

const readJSON = f => JSON.parse(fs.readFileSync(path.join(root, 'data', f + '.json'), 'utf8'));
const writeJSON = (f, d) => fs.writeFileSync(path.join(root, 'data', f + '.json'), JSON.stringify(d, null, 2) + '\n');

function entries(kind, data) {
  if (Array.isArray(data)) return data.map(e => [e.id, e]);
  return Object.entries(data);
}

const cmd = process.argv[2] || 'manifest';
if (cmd === 'manifest') {
  const out = [];
  for (const [kind, cfg] of Object.entries(KINDS)) {
    const data = readJSON(cfg.file);
    for (const [id, e] of entries(kind, data)) {
      if (kind === 'cards' && (e.rarity === 'special' || e.rarity === 'curse') && !e.flavor) { /* still list them */ }
      const prompt = e.artPrompt || (cfg.prompt ? cfg.prompt(id, e) : e.name);
      out.push({ kind, id, name: e.name, target: `assets/${cfg.dir}/${id}.png`, current: e.art || null, prompt: `${prompt}. ${STYLE}` });
    }
  }
  fs.writeFileSync(path.join(root, 'assets', 'art-manifest.json'), JSON.stringify(out, null, 2) + '\n');
  console.log(`Wrote assets/art-manifest.json with ${out.length} entries (${out.filter(o => o.current).length} already have art).`);
} else if (cmd === 'apply') {
  let n = 0;
  for (const [kind, cfg] of Object.entries(KINDS)) {
    const data = readJSON(cfg.file);
    let changed = false;
    for (const [id, e] of entries(kind, data)) {
      const ext = EXTS.find(x => fs.existsSync(path.join(root, 'assets', cfg.dir, `${id}.${x}`)));
      if (!ext) continue;
      const rel = `assets/${cfg.dir}/${id}.${ext}`;
      if (e.art !== rel) { e.art = rel; changed = true; n++; }
    }
    if (changed) writeJSON(cfg.file, data);
  }
  console.log(`Linked ${n} image(s) into the data files.`);
} else {
  console.log('Usage: node tools/art.mjs [manifest|apply]');
}
