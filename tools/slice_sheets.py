#!/usr/bin/env python3
"""Slice image-generator contact sheets into game assets and wire them into data/*.json.

Usage:
  python3 tools/slice_sheets.py --cards cards_sheet.webp --icons icon_sheet.webp --enemies enemy_sheet.webp \
      --bg bebop=bebop.webp --bg hardbop=hardbop.webp --bg cool=cool.webp
  python3 tools/slice_sheets.py --map-only      # just re-apply assets/art-map.json

Gutters are detected automatically (dark lines across the whole sheet); if none are found the
sheet is split evenly. Outputs go to assets/cards/motifs, assets/icons and assets/eras as .webp.
Use --bg title=path for the title screen. Requires Pillow and numpy.
"""
import argparse
import json
import os
import sys

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
MAP = os.path.join(ROOT, 'assets', 'art-map.json')


def runs(idx):
    out, start, prev = [], None, None
    for x in idx:
        if start is None:
            start = prev = x
        elif x == prev + 1:
            prev = x
        else:
            out.append((start, prev))
            start = prev = x
    if start is not None:
        out.append((start, prev))
    return out


def cell_bounds(profile, n, length):
    """Find n cells along one axis using dark gutter runs, falling back to an even split."""
    dark = [i for i, v in enumerate(profile) if v < 45]
    gutters = runs(dark)
    edges = [(s, e) for s, e in gutters]
    if edges and edges[0][0] > 2:
        edges.insert(0, (-1, -1))
    if not edges or edges[-1][1] < length - 3:
        edges.append((length, length))
    if len(edges) == n + 1:
        return [(edges[i][1] + 1, edges[i + 1][0]) for i in range(n)]
    step = length / n
    return [(round(i * step), round((i + 1) * step)) for i in range(n)]


def slice_sheet(path, cols, rows, names, outdir, inset, size=None):
    from PIL import Image
    import numpy as np
    im = Image.open(path).convert('RGB')
    lum = np.asarray(im).astype(float).mean(axis=2)
    xs = cell_bounds(lum.mean(axis=0), cols, im.width)
    ys = cell_bounds(lum.mean(axis=1), rows, im.height)
    if len(names) != cols * rows:
        sys.exit(f'{path}: expected {cols * rows} names, got {len(names)}')
    os.makedirs(outdir, exist_ok=True)
    for r, (y0, y1) in enumerate(ys):
        for c, (x0, x1) in enumerate(xs):
            cell = im.crop((x0 + inset, y0 + inset, x1 - inset, y1 - inset))
            if size:
                cell.thumbnail(size)
            name = names[r * cols + c]
            cell.save(os.path.join(outdir, f'{name}.webp'), 'WEBP', quality=84, method=6)
    print(f'{os.path.basename(path)}: {cols}x{rows} cells -> {os.path.relpath(outdir, ROOT)}')


def load(name):
    with open(os.path.join(ROOT, 'data', name + '.json')) as f:
        return json.load(f)


def save(name, data):
    with open(os.path.join(ROOT, 'data', name + '.json'), 'w') as f:
        json.dump(data, f, indent=2, ensure_ascii=False)
        f.write('\n')


def apply_map(m):
    motif = lambda n: f'assets/cards/motifs/{n}.webp'
    icon = lambda n: f'assets/icons/{n}.webp'

    def exists(rel):
        return os.path.exists(os.path.join(ROOT, rel))

    def prefer_cut(rel):
        # assets/x/name.webp -> assets/x/cut/name.webp when tools/cutout.py produced one
        d, f = rel.rsplit('/', 1)
        cut = f'{d}/cut/{f}'
        return cut if m.get('useCutouts', True) and exists(cut) else rel

    cards = load('cards')
    seen = set()
    for name, ids in m['cards'].items():
        for cid in ids:
            if cid not in cards:
                sys.exit(f'art-map: unknown card {cid}')
            if exists(motif(name)):
                cards[cid]['art'] = motif(name)
            seen.add(cid)
    missing = sorted(set(cards) - seen)
    if missing:
        print('note: cards without a motif (keep emoji):', ', '.join(missing))
    save('cards', cards)

    for kind, path_fn in (('characters', motif), ('events', motif), ('relics', icon), ('drinks', icon)):
        data = load(kind)
        for eid, name in m.get(kind, {}).items():
            if eid not in data:
                sys.exit(f'art-map: unknown {kind} entry {eid}')
            rel = f'assets/{name}.webp' if '/' in name else path_fn(name)
            if exists(rel):
                data[eid]['art'] = prefer_cut(rel) if kind != 'events' else rel
        save(kind, data)

    enemies = load('enemies')
    for eid in m.get('enemySheet', {}).get('cells', []) + m.get('enemySheet2', {}).get('cells', []):
        if eid == 'crossroads_stranger':
            continue  # used by an event, not an enemy
        if eid not in enemies:
            sys.exit(f'art-map: unknown enemy {eid}')
        if exists(f'assets/enemies/{eid}.webp'):
            enemies[eid]['art'] = prefer_cut(f'assets/enemies/{eid}.webp')
    save('enemies', enemies)

    theme = load('theme')
    if exists('assets/eras/title.webp'):
        theme['title']['art'] = 'assets/eras/title.webp'
    save('theme', theme)

    eras = load('eras')
    for era in eras:
        name = m.get('eras', {}).get(era['id'])
        if name and exists(f'assets/eras/{name}.webp'):
            era['art'] = f'assets/eras/{name}.webp'
    save('eras', eras)
    print('Updated art fields in data/*.json')


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--cards')
    ap.add_argument('--icons')
    ap.add_argument('--enemies')
    ap.add_argument('--enemies2')
    ap.add_argument('--bg', action='append', default=[], help='era_id=path (era backgrounds), or title=path')
    ap.add_argument('--map-only', action='store_true')
    a = ap.parse_args()
    with open(MAP) as f:
        m = json.load(f)
    if not a.map_only:
        from PIL import Image
        if a.cards:
            cols, rows = m['cardSheet']['grid']
            slice_sheet(a.cards, cols, rows, m['cardSheet']['cells'], os.path.join(ROOT, 'assets', 'cards', 'motifs'), inset=2)
        if a.icons:
            cols, rows = m['iconSheet']['grid']
            slice_sheet(a.icons, cols, rows, m['iconSheet']['cells'], os.path.join(ROOT, 'assets', 'icons'), inset=2, size=(192, 192))
        if a.enemies:
            cols, rows = m['enemySheet']['grid']
            slice_sheet(a.enemies, cols, rows, m['enemySheet']['cells'], os.path.join(ROOT, 'assets', 'enemies'), inset=2, size=(256, 256))
        if a.enemies2:
            cols, rows = m['enemySheet2']['grid']
            slice_sheet(a.enemies2, cols, rows, m['enemySheet2']['cells'], os.path.join(ROOT, 'assets', 'enemies'), inset=2, size=(256, 256))
        for spec in a.bg:
            name, path = spec.split('=', 1)
            os.makedirs(os.path.join(ROOT, 'assets', 'eras'), exist_ok=True)
            im = Image.open(path).convert('RGB')
            im.save(os.path.join(ROOT, 'assets', 'eras', f'{name}.webp'), 'WEBP', quality=80, method=6)
            print(f'background {name} <- {os.path.basename(path)}')
    apply_map(m)


if __name__ == '__main__':
    main()
