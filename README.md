# Swing 🎺

A jazz roguelite deckbuilder. Start as a young musician in 1920s New Orleans and play your way through five eras of jazz: **Dixieland → Swing → Bebop → Hard Bop → Cool**. Each era is a branching map of gigs, cutting contests, jam sessions, record shops and strange encounters, ending in a headliner boss.

No build step, no dependencies. Plain HTML/CSS/JS modules, and every bit of content lives in JSON.

## Play

The game loads its JSON with `fetch()`, so it has to be served over HTTP rather than opened as a file:

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000, or play the live build at https://desafinadude.github.io/swing/. On a phone, use **Add to Home Screen** (Safari) or **Install app** (Chrome) to install it like an app; it then runs full-screen and plays offline. Runs autosave each time you return to the map, so **Continue** picks up where you left off.

## How it plays

- **Breath** ⚡ (energy): 3 per turn. **Soul** ❤️ is your health. **Groove** 🛡️ blocks damage.
- **Swing** boosts attacks, **Cool** boosts Groove. **Flat**, **Off-Beat** and **Shaky** are the weak/vulnerable/frail debuffs.
- **Tension & Release:** some cards build Tension. Release cards spend all of it for big damage.
- **The ii–V–I:** chord cards are tagged `ii`, `V` or `I`. Play them in that order (other cards in between are fine) to trigger a **Turnaround**: damage all enemies for 5 + 3 per Tension, plus 1 Breath and a card. Chord cards play real ii–V–I voicings, transposed into each era's key.
- Three instruments, each with a different starter deck and relic:
  - **Trumpet** (The Hot Horn): Swing stacking and Off-Beat aggression.
  - **Tenor Sax** (The Honker): Tension build-up and huge Releases.
  - **Piano** (The Comper): chord progressions and Turnarounds.
- Each era adds its own cards to the reward pool, so your deck evolves through jazz history.

Keys: `1`–`9` select cards, `E` ends your turn, `Esc` or right-click cancels targeting.

## Project layout

```
index.html          shell
css/style.css       all styling (era themes use CSS variables)
js/main.js          loads data/*.json and boots the UI
js/ui.js            screens, combat interaction, animations, tooltips
js/combat.js        combat engine (pure logic, no DOM)
js/run.js           map generation, rewards, shop, events, save/load (no DOM)
js/cards.js         card helpers + rules text generated from effect data
js/audio.js         tiny WebAudio synth (chords, hits, stingers)
js/music.js         background music: per-era MP3s if set, otherwise a generated placeholder groove
js/rng.js           seeded RNG
data/*.json         ALL content: cards, enemies, relics, drinks, events, eras, characters, statuses
tools/sim.mjs       headless simulator: plays full runs with a bot (crash testing + balance)
tools/art.mjs       art pipeline helper (see below)
tools/make_icons.cjs renders the app icons from the trumpet collage (needs Playwright)
manifest.webmanifest, sw.js   installable app + offline cache (network-first, so deploys show up right away)
```

## Content is data

Card text is generated from the effects, so editing numbers in `data/cards.json` updates the card face too. A card:

```json
"syncopate": {
  "name": "Syncopate", "type": "attack", "rarity": "common", "cost": 1, "pool": "shared", "icon": "🥁",
  "effects": [{ "type": "damage", "value": 5 }, { "type": "apply", "status": "offbeat", "value": 1, "target": "enemy" }],
  "upgrade": { "effects": [{ "type": "damage", "value": 7 }, { "type": "apply", "status": "offbeat", "value": 2, "target": "enemy" }] }
}
```

- `pool`: `shared`, or an instrument id (`trumpet`, `sax`, `piano`) for signature cards.
- `era`: optional. The card only shows up in rewards from that era onward.
- `chord`: `"ii"`, `"V"`, `"I"`, or an array like `["ii","V"]`.
- Flags: `fade` (exhaust), `sustain` (retain), `fleeting` (ethereal), `unplayable`.
- Effect types: `damage` (with `times`, `target: enemy|all|random`, `bonusPer`, `timesPer`, `swingMult`, `onKill`), `block`, `draw`, `energy`, `nextEnergy`, `apply`, `tension`, `doubleTension`, `release`, `heal`, `loseHp`, `addCard`, `copyLast`, `cond`.

Enemies (`data/enemies.json`) define `moves` and a `pattern` (`cycle` with an optional `opening`, or weighted `random`). Eras (`data/eras.json`) list encounter pools, the boss, colours and the audio key. Events (`data/events.json`) are choice trees built from run-level effects (`gold`, `heal`, `maxHp`, `addCard`, `relic`, `removeCard`, `upgradeCard`, `chance`, `fight`, ...).

## Replacing the placeholder art

Everything renders with emoji right now. Any card, enemy, relic, drink, event, character or era can take an image through an `"art"` field. If the image is missing or fails to load, the game falls back to the emoji.

1. `node tools/art.mjs manifest` writes `assets/art-manifest.json`: every entity with its target path (e.g. `assets/enemies/drunk_heckler.png`) and a generation prompt. Enemies, characters and eras carry hand-written `artPrompt`s; the rest are built from names and flavour text.
2. Generate images and save them at the target paths (`.png`, `.webp` or `.jpg`).
3. `node tools/art.mjs apply` fills in the `"art"` fields for every image it finds.

Suggested sizes: cards ~400×200 (wide crop), enemies/characters ~512×512 with transparent background, relics/drinks ~256×256, events ~800×500, eras ~1920×1080 (used as the page backdrop).

### From contact sheets

The current art came from two contact sheets (16 card motifs and 24 icons) plus era backgrounds, generated from the prompts in `docs/art-prompts.md`. `tools/slice_sheets.py` cuts the sheets along their gutters and `assets/art-map.json` decides which card, character, event, relic or drink uses which slice:

```bash
python3 tools/slice_sheets.py --cards card_sheet.webp --icons icon_sheet.webp --bg bebop=bebop.webp
python3 tools/slice_sheets.py --map-only   # after editing assets/art-map.json
```

Characters, enemies, relics and drinks are then turned into collage cutouts (transparent background, torn paper edge) with `tools/cutout.py` (needs `pip install "rembg[cpu]"`). It skips any image where background removal clearly failed, so those keep their framed version.

Era backgrounds are matched by era id (`dixie`, `swing`, `bebop`, `hardbop`, `cool`). Anything without an image keeps its emoji.

## Look and feel

The design system is Blue Note / Swiss modernism: one condensed grotesque (Archivo), flat colour blocks, hard edges, and every image shown as a duotone (greyscale photo tinted with one flat colour), which keeps mixed art consistent. Each era sets five colours in `data/eras.json` → `palette` (`bg`, `fg`, `c1`, `c2`, `c3`, plus `light` for pale backgrounds); the title screen's palette lives in `data/theme.json`.

Speech-bubble banter (status reactions, taunts, death lines, boss intros) lives in `data/banter.json`: edit or add lines freely.

## Music

Each era plays a generated placeholder groove (two-beat Dixieland, four-on-the-floor swing, fast bebop, minor-blues hard bop, brushed modal cool). To use real tracks, see `assets/music/README.md`: drop in MP3s and set `"music"` on each era in `data/eras.json`.

## Dev tools

- `node tools/sim.mjs 300` checks all data references, then plays 300 bot runs per instrument and reports how far they get and what killed them. The bot is deliberately naive, so a human should do much better than it does.
- Open the game with `?debug` to get `swingDebug` in the console: `swingDebug.fight(['drunk_heckler'])`, `.boss(2)`, `.screen('shop')`, `.event('crossroads')`, `.win()`, `.gold(500)`, `.card('encore')`, `.relic('real_book')`, `.era(3)`.
