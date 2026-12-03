import { init } from './ui.js';

const FILES = ['cards', 'enemies', 'relics', 'drinks', 'events', 'eras', 'characters', 'statuses', 'theme', 'banter'];

async function boot() {
  try {
    const entries = await Promise.all(FILES.map(async f => {
      const res = await fetch(`data/${f}.json`);
      if (!res.ok) throw new Error(`Could not load data/${f}.json (${res.status})`);
      return [f, await res.json()];
    }));
    init(Object.fromEntries(entries));
  } catch (err) {
    document.getElementById('app').innerHTML = `<div class="screen"><h1>Couldn't start the band</h1>
      <p>${err.message}</p>
      <p class="muted">The game loads its JSON data with fetch(), so it must be served over HTTP rather than opened as a file.<br>
      Run <code>python3 -m http.server 8000</code> in the project folder and open <code>http://localhost:8000</code>.</p></div>`;
    console.error(err);
  }
}
boot();

// Installable app + offline play
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(err => console.warn('SW registration failed', err)));
}
