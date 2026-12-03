#!/usr/bin/env python3
"""Turn sliced portraits and icons into collage cutouts (transparent PNG-style WebP with a torn paper edge).

  pip install "rembg[cpu]"
  python3 tools/cutout.py              # all enemies, icons and character portraits
  python3 tools/cutout.py enemies/hep_cat icons/reed   # just these

Background removal uses rembg's BiRefNet model. If the model keeps too little of the image
(it sometimes mistakes fog or busy scenes for background) the cutout is skipped and the
framed original stays in use. Outputs go to assets/<kind>/cut/<name>.webp; then the art map
is re-applied so data/*.json points at the cutouts.
"""
import os
import sys
import subprocess

import numpy as np
from PIL import Image, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..'))
MIN_COVERAGE = 0.12      # below this share of opaque pixels we assume the model failed
PAPER = (241, 230, 207)  # cream paper edge colour
SKIP = {'enemies/speed_demon'}  # model output looked broken on review; keep framed


def sources():
    out = []
    for d in ('enemies', 'icons'):
        folder = os.path.join(ROOT, 'assets', d)
        for f in sorted(os.listdir(folder)):
            if f.endswith('.webp'):
                out.append(f'{d}/{f[:-5]}')
    for name in ('trumpet', 'sax', 'piano'):
        out.append(f'cards/motifs/{name}')
    return out


def torn_edge(alpha, radius, seed):
    """Grow the figure's silhouette into a slightly irregular paper border."""
    rng = np.random.default_rng(seed)
    solid = Image.fromarray(((alpha > 110) * 255).astype(np.uint8))
    grown = solid.filter(ImageFilter.MaxFilter(radius * 2 + 1)).filter(ImageFilter.GaussianBlur(radius * 0.6))
    h, w = alpha.shape
    noise = Image.fromarray((rng.random((max(2, h // 18), max(2, w // 18))) * 255).astype(np.uint8)).resize((w, h), Image.BICUBIC)
    edge = np.asarray(grown, dtype=float) + (np.asarray(noise, dtype=float) - 128) * 0.7
    return np.clip((edge - 100) * 4, 0, 255).astype(np.uint8)


def make_cutout(session, rel):
    from rembg import remove
    src = os.path.join(ROOT, 'assets', rel + '.webp')
    im = Image.open(src).convert('RGB')
    scale = 2 if max(im.size) <= 256 else 1          # small icons: work at 2x for smoother edges
    if scale > 1:
        im = im.resize((im.width * scale, im.height * scale), Image.LANCZOS)
    cut = remove(im, session=session, post_process_mask=True).convert('RGBA')
    alpha = np.asarray(cut)[:, :, 3]
    coverage = float((alpha > 128).mean())
    if coverage < MIN_COVERAGE:
        return None, coverage
    pad = 16 * scale
    canvas = Image.new('RGBA', (cut.width + pad * 2, cut.height + pad * 2), (0, 0, 0, 0))
    canvas.paste(cut, (pad, pad), cut)
    a = np.asarray(canvas)[:, :, 3]
    edge = torn_edge(a, radius=6 * scale, seed=abs(hash(rel)) % 2**32)
    # paper with a little grain
    grain = np.random.default_rng(1).normal(0, 6, (*a.shape, 1))
    paper = np.clip(np.array(PAPER, dtype=float) + grain, 0, 255).astype(np.uint8)
    paper_img = Image.fromarray(np.dstack([paper, edge]), 'RGBA')
    out = Image.alpha_composite(paper_img, canvas)
    out = out.crop(out.getbbox())
    if scale > 1:
        out = out.resize((out.width // scale, out.height // scale), Image.LANCZOS)
    return out, coverage


def main():
    from rembg import new_session
    targets = sys.argv[1:] or sources()
    session = new_session('birefnet-general-lite')
    for rel in targets:
        kind, name = rel.rsplit('/', 1)
        if rel in SKIP:
            print(f'skip  {rel:32s} (on the manual skip list)')
            continue
        dest_dir = os.path.join(ROOT, 'assets', kind, 'cut')
        dest = os.path.join(dest_dir, name + '.webp')
        img, cov = make_cutout(session, rel)
        if img is None:
            if os.path.exists(dest):
                os.remove(dest)
            print(f'skip  {rel:32s} (kept only {cov:.0%}; framed original stays)', flush=True)
            continue
        os.makedirs(dest_dir, exist_ok=True)
        img.save(dest, 'WEBP', quality=88, method=6)
        print(f'cut   {rel:32s} {cov:.0%}', flush=True)
    subprocess.run([sys.executable, os.path.join(ROOT, 'tools', 'slice_sheets.py'), '--map-only'], check=True)


if __name__ == '__main__':
    main()
