# Music

Until real tracks exist, each era plays a generated placeholder groove (js/music.js).

To use a real track, drop the file here and point the era at it in `data/eras.json`:

```json
{ "id": "dixie", ..., "music": "assets/music/dixie.mp3" }
```

The title screen uses `data/theme.json` → `title.music`. Tracks loop, so seamless loops work best.
MP3 or M4A/AAC plays everywhere; keep each loop around 1–3 MB so phones load it quickly.
If a file is missing or fails to load, the game falls back to the generated groove.
