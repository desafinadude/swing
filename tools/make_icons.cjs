// Renders the app icons from the collage art. Needs the game served on localhost:8123 and Playwright.
//   python3 -m http.server 8123 &  node tools/make_icons.cjs
const { chromium } = require('playwright');
const path = require('path');

const OUT = path.join(__dirname, '..', 'assets', 'icons', 'app');
const html = (safe) => `<!doctype html><html><head>
<link href="https://fonts.googleapis.com/css2?family=Limelight&display=block" rel="stylesheet">
<style>
  html,body{margin:0;width:512px;height:512px;overflow:hidden;background:#1b2f8f}
  .wrap{position:absolute;inset:0;transform:scale(${safe});transform-origin:50% 50%}
  .sun{position:absolute;width:300px;height:300px;border-radius:50%;background:#e8692b;right:-40px;top:-60px;
       filter:url(#rough)}
  .strip{position:absolute;left:-30px;right:-30px;top:330px;height:120px;background:#f1e6cf;transform:rotate(-6deg);filter:url(#rough)}
  .photo{position:absolute;left:62px;top:70px;width:388px;height:262px;object-fit:cover;border:12px solid #f1e6cf;
         transform:rotate(-5deg);box-shadow:0 14px 24px rgba(0,0,0,.55)}
  .word{position:absolute;left:0;right:0;top:352px;text-align:center;font-family:Limelight,Georgia,serif;font-size:104px;
        color:#1b2f8f;transform:rotate(-6deg);letter-spacing:2px}
</style></head><body>
<svg width="0" height="0"><filter id="rough"><feTurbulence baseFrequency="0.04" numOctaves="2" seed="3"/><feDisplacementMap in="SourceGraphic" scale="14"/></filter></svg>
<div class="wrap">
  <div class="sun"></div><div class="strip"></div>
  <img class="photo" src="http://localhost:8123/assets/cards/motifs/trumpet.webp">
  <div class="word">Swing</div>
</div></body></html>`;

(async () => {
  const fs = require('fs');
  fs.mkdirSync(OUT, { recursive: true });
  const b = await chromium.launch();
  const p = await b.newPage({ viewport: { width: 512, height: 512 } });
  for (const [name, safe] of [['icon', 1], ['maskable', 0.78]]) {
    await p.setContent(html(safe), { waitUntil: 'networkidle' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(300);
    const png = await p.screenshot({ type: 'png' });
    fs.writeFileSync(path.join(OUT, `${name}-512.png`), png);
  }
  // smaller sizes, rendered by the browser from the 512 master for clean downscaling
  for (const [src, size, out] of [['icon', 192, 'icon-192.png'], ['maskable', 192, 'maskable-192.png'], ['icon', 180, 'apple-touch-icon.png'], ['icon', 32, 'favicon-32.png']]) {
    const data = fs.readFileSync(path.join(OUT, `${src}-512.png`)).toString('base64');
    await p.setViewportSize({ width: size, height: size });
    await p.setContent(`<body style="margin:0"><img src="data:image/png;base64,${data}" style="width:${size}px;height:${size}px;display:block">`);
    await p.waitForTimeout(100);
    fs.writeFileSync(path.join(OUT, out), await p.screenshot({ type: 'png' }));
    await p.setViewportSize({ width: 512, height: 512 });
  }
  await b.close();
  console.log('icons written to', OUT);
})();
