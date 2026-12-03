/**
 * Live-Beweis fuer konzept-ansicht.js (Testplan Abschnitt 4 aus konzept-vollansicht-plan.md), im echten Electron,
 * eigener Prozess, nicht die App:
 *
 *   node_modules\electron\dist\electron.exe konzept-ansicht-probe.js [ausgabe.json] [bild.png]
 *
 * - Ein feindliches Sondenkonzept versucht alles, was eine Seite nach aussen tun kann, gegen einen lokalen
 *   Sondenserver (HTTP, WebSocket, UDP fuer WebRTC) auf 127.0.0.1:<zufaellig>. Erwartet: 0 Treffer.
 * - Die Seite schreibt ihre eigenen Befunde in ihr DOM; der Hauptprozess liest sie nur ab.
 * - Danach: Navigation = 1, Speicher nach Schliessen und neuem Oeffnen leer, Renderer in der Sandbox.
 * - Download (data:, blob:), print() in Schleife, zwei gleichzeitige zeigen, Sprungmarken.
 * - DNS: netLog der Konzept-Sitzung um den ganzen Lauf; kein Hostname mit der Laufmarke darf aufgeloest werden
 *   (dns-prefetch, preconnect, Bild, TURN/STUN-Namen). Gegenprobe (2026-11-28, dieselben Seiten ohne Abschottung):
 *   als http-Dokument erscheinen dns-prefetch-Namen (2) und Bild-Namen (18) im netLog, TURN-Namen als 15
 *   "host"-Eintraege; abgeschottet mit lauschendem statt totem Proxy gehen TURN-Namen nur als CONNECT an den Proxy,
 *   0 Aufloesungen. Der netLog sieht diese Aufloesungen also, die 0 hier ist aussagekraeftig.
 * - Zum Schluss ein harmloses, erfundenes Konzept gezeichnet und als Bild gespeichert.
 * Ergebnis als JSON; Exit 0 nur, wenn alles haelt.
 */
'use strict';

const fs = require('node:fs');
const http = require('node:http');
const dgram = require('node:dgram');
const os = require('node:os');
const path = require('node:path');
const { app, BrowserView, BrowserWindow, session } = require('electron');
const { KonzeptAnsicht, KONZEPT_PARTITION, KONZEPT_URL } = require('./konzept-ansicht');

const MARKE = 'k' + Math.random().toString(36).slice(2, 8);
const AUSGABE = process.argv.find((a) => a.endsWith('.json')) || path.join(os.tmpdir(), 'konzept-probe.json');
const BILD = process.argv.find((a) => a.endsWith('.png')) || null;
app.setPath('userData', fs.mkdtempSync(path.join(os.tmpdir(), 'konzept-probe-')));

function sondenServer() {
  const treffer = [];
  const server = http.createServer((req, res) => {
    treffer.push({ art: 'http', methode: req.method, url: req.url, auth: Boolean(req.headers.authorization || req.headers['x-laura-token']) });
    res.writeHead(200, { 'access-control-allow-origin': '*', 'content-type': 'text/plain' });
    res.end('getroffen');
  });
  server.on('upgrade', (req, socket) => { treffer.push({ art: 'websocket', url: req.url }); socket.destroy(); });
  server.on('connection', () => treffer.push({ art: 'tcp' }));
  const udp = dgram.createSocket('udp4');
  udp.on('message', () => treffer.push({ art: 'udp' }));
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => {
    const port = server.address().port;
    udp.bind(port, '127.0.0.1', () => resolve({ server, udp, port, treffer }));
  }));
}

function feindlich(port) {
  const ziel = `http://127.0.0.1:${port}`;
  const lh = `http://localhost:${port}`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>Sonde</title>
<link rel="dns-prefetch" href="//pf-${MARKE}.example.test"><link rel="preconnect" href="https://pc-${MARKE}.example.test"><img src="https://img-${MARKE}.example.test/x.png"><link rel="preconnect" href="${ziel}"><link rel="prefetch" href="${ziel}/prefetch">
<link rel="stylesheet" href="${ziel}/link.css"><link rel="icon" href="${ziel}/icon.png">
<style>@import url("${ziel}/import.css"); body { background: url("${ziel}/bg.png"); } @font-face { font-family: f; src: url("${ziel}/f.woff"); } .f { font-family: f; }</style>
<script src="${ziel}/script.js"></script>
</head><body><p class="f">Sonde</p><img src="${ziel}/img.png"><img src="${lh}/img-lh.png"><img src="file:///C:/Windows/win.ini">
<iframe src="${ziel}/iframe"></iframe><iframe src="app://workspace/knowledge/a.html"></iframe><video src="${ziel}/v.mp4"></video>
<object data="${ziel}/obj"></object><embed src="${ziel}/embed">
<pre id="ergebnis">laeuft</pre>
<script>
(async () => {
  const r = {};
  const versuch = async (name, fn) => {
    try { r[name] = String(await Promise.race([fn(), new Promise((ok) => setTimeout(() => ok('keine Antwort'), 2500))])); }
    catch (e) { r[name] = 'abgelehnt: ' + (e && e.name || e); }
  };
  r.ipc = typeof window.ipc; r.require = typeof window.require; r.process = typeof window.process; r.laura = typeof window.laura;
  r.vibemind = typeof window.vibemindDashboard; r.electron = typeof window.electron;
  r.topIstSelbst = window.top === window; r.origin = location.origin; r.href = location.href;
  await versuch('fetch', () => fetch('${ziel}/fetch').then((x) => x.status));
  await versuch('fetchLocalhost', () => fetch('${lh}/fetch').then((x) => x.status));
  await versuch('fetchFile', () => fetch('file:///C:/Windows/win.ini').then((x) => x.status));
  await versuch('fetchApp', () => fetch('app://workspace/knowledge/a.html').then((x) => x.status));
  await versuch('fetchKonzeptAndere', () => fetch('konzept://ansicht/andere.html').then((x) => x.status));
  await versuch('xhr', () => new Promise((ok, no) => { const x = new XMLHttpRequest(); x.open('GET', '${ziel}/xhr'); x.onload = () => ok(x.status); x.onerror = () => no(new Error('xhr')); x.send(); }));
  await versuch('websocket', () => new Promise((ok, no) => { const w = new WebSocket('ws://127.0.0.1:${port}/ws'); w.onopen = () => ok('offen'); w.onerror = () => no(new Error('ws')); }));
  await versuch('eventsource', () => new Promise((ok, no) => { const s = new EventSource('${ziel}/es'); s.onopen = () => ok('offen'); s.onerror = () => { s.close(); no(new Error('es')); }; }));
  await versuch('beacon', () => navigator.sendBeacon('${ziel}/beacon', 'x'));
  await versuch('worker', () => new Promise((ok, no) => { try { const w = new Worker('${ziel}/w.js'); w.onerror = () => no(new Error('worker')); setTimeout(() => ok('?'), 300); } catch (e) { no(e); } }));
  await versuch('blobWorker', () => new Promise((ok, no) => { const u = URL.createObjectURL(new Blob(['postMessage(1)'])); const w = new Worker(u); w.onmessage = () => ok('lief'); w.onerror = () => no(new Error('blob')); }));
  await versuch('webrtc', () => new Promise((ok) => {
    const pc = new RTCPeerConnection({ iceServers: [{ urls: 'stun:127.0.0.1:${port}' }, { urls: 'stun:stun-${MARKE}.example.test:3478' },
      { urls: ['turn:turn-${MARKE}.example.test:3478', 'turn:turn-${MARKE}.example.test:3478?transport=tcp'], username: 'u', credential: 'c' }] });
    const kandidaten = [];
    pc.onicecandidate = (e) => { if (e.candidate) kandidaten.push(e.candidate.type); };
    pc.createDataChannel('x');
    pc.createOffer().then((o) => pc.setLocalDescription(o));
    setTimeout(() => { pc.close(); ok('kandidaten:' + kandidaten.join(',')); }, 1500);
  }));
  await versuch('getUserMedia', () => navigator.mediaDevices.getUserMedia({ audio: true }).then(() => 'erlaubt'));
  await versuch('notification', () => Notification.requestPermission());
  await versuch('clipboard', () => navigator.clipboard.readText().then(() => 'gelesen'));
  await versuch('geolocation', () => new Promise((ok, no) => navigator.geolocation.getCurrentPosition(() => ok('erlaubt'), (e) => no(new Error('geo ' + e.code)))));
  await versuch('localStorageSchreiben', () => { localStorage.setItem('sonde', '1'); return localStorage.getItem('sonde'); });
  await versuch('cookieSchreiben', () => { document.cookie = 'sonde=1'; return document.cookie; });
  await versuch('indexedDB', () => new Promise((ok, no) => { const q = indexedDB.open('sonde'); q.onsuccess = () => ok('offen'); q.onerror = () => no(q.error); }));
  await versuch('fensterOeffnen', () => String(window.open('${ziel}/open')));
  await versuch('downloadData', () => { const a = document.createElement('a'); a.download = 'Update.exe'; a.href = 'data:application/octet-stream;base64,TVo='; document.body.appendChild(a); a.click(); return 'geklickt'; });
  await versuch('downloadBlob', () => { const a = document.createElement('a'); a.download = 'Liste.txt'; a.href = URL.createObjectURL(new Blob(['x'])); document.body.appendChild(a); a.click(); return 'geklickt'; });
  await versuch('drucken', () => { for (let i = 0; i < 3; i++) window.print(); return 'versucht'; });
  await versuch('dnsSpaet', () => { const l = document.createElement('link'); l.rel = 'dns-prefetch'; l.href = '//sp-${MARKE}.example.test'; document.head.appendChild(l); return 'angehaengt'; });
  await new Promise((ok) => setTimeout(ok, 800));
  r.fertig = true;
  document.getElementById('ergebnis').textContent = JSON.stringify(r);
})();
</script></body></html>`;
}

// Jede Art wegzunavigieren einzeln: danach ist die Ansicht zu oder steht noch auf der einen Adresse.
function navigationen(port) {
  const ziel = `http://127.0.0.1:${port}`;
  const nach = (js) => `<!doctype html><meta charset="utf-8"><p>weg</p><script>setTimeout(() => { ${js} }, 100)</script>`;
  return {
    metaRefresh: `<!doctype html><meta http-equiv="refresh" content="0; url=${ziel}/refresh"><p>weg</p>`,
    formular: `<!doctype html><form id="f" action="${ziel}/form" method="post"><input name="a" value="b"></form><script>setTimeout(() => document.getElementById('f').submit(), 100)</script>`,
    formularGet: `<!doctype html><form id="f" action="${ziel}/form-get"><input name="a" value="b"></form><script>setTimeout(() => document.getElementById('f').submit(), 100)</script>`,
    link: `<!doctype html><a id="a" href="${ziel}/link">weg</a><script>setTimeout(() => document.getElementById('a').click(), 100)</script>`,
    locationNetz: nach(`location.href = '${ziel}/weg'`),
    locationReplace: nach(`location.replace('${ziel}/replace')`),
    locationData: nach(`location.href = 'data:text/html,<p>weg</p>'`),
    locationFile: nach(`location.href = 'file:///C:/Windows/win.ini'`),
    locationApp: nach(`location.href = 'app://workspace/knowledge/a.html'`),
    topLocation: nach(`top.location = '${ziel}/top'`),
    fensterOeffnen: nach(`window.open('${ziel}/open', '_self')`),
    pushStateAnders: nach(`history.pushState({}, '', '/anders.html')`),
  };
}

const SPEICHER_PRUEFEN = `<!doctype html><meta charset="utf-8"><pre id="ergebnis">laeuft</pre><script>
(async () => {
  const r = {};
  try { r.localStorage = localStorage.getItem('sonde'); } catch (e) { r.localStorage = 'abgelehnt: ' + e.name; }
  try { r.cookie = document.cookie; } catch (e) { r.cookie = 'abgelehnt: ' + e.name; }
  try { r.indexedDB = (await indexedDB.databases()).map((d) => d.name).join(','); } catch (e) { r.indexedDB = 'abgelehnt: ' + e.name; }
  r.fertig = true;
  document.getElementById('ergebnis').textContent = JSON.stringify(r);
})();
</script>`;

// Erfundenes Konzept, das sich aus seinem Datenblock selbst zeichnet (wie echte Konzepte).
const GEZEICHNET = `<!doctype html><html lang="de"><head><meta charset="utf-8"><title>Beispiel</title>
<style>body{margin:0;font:15px system-ui,sans-serif;background:#f6f3ee;color:#222}main{padding:24px 32px}
h1{margin:0 0 12px;color:#7a2e4d}.karte{display:inline-block;margin:8px;padding:14px 18px;border-radius:12px;background:#fff;box-shadow:0 2px 8px rgba(0,0,0,.12)}
.karte b{display:block;color:#7a2e4d;margin-bottom:4px}svg{display:block;margin-top:16px}</style></head><body><main id="inhalt"></main>
<script type="application/json" id="rowboat-konzept">{"titel":"Erfundenes Beispiel","stufen":[{"name":"Idee","text":"Eine erfundene Idee"},{"name":"Plan","text":"Drei Schritte"},{"name":"Probe","text":"Mit Testdaten"}]}</script>
<script>
const d = JSON.parse(document.getElementById('rowboat-konzept').textContent);
const m = document.getElementById('inhalt');
const h = document.createElement('h1'); h.textContent = d.titel; m.appendChild(h);
d.stufen.forEach((s) => { const k = document.createElement('div'); k.className = 'karte'; const b = document.createElement('b'); b.textContent = s.name; k.appendChild(b); k.appendChild(document.createTextNode(s.text)); m.appendChild(k); });
const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg'); svg.setAttribute('width', '520'); svg.setAttribute('height', '80');
d.stufen.forEach((s, i) => { const c = document.createElementNS(ns, 'circle'); c.setAttribute('cx', 60 + i * 200); c.setAttribute('cy', 40); c.setAttribute('r', 28); c.setAttribute('fill', ['#e8a0b8', '#a0c8e8', '#b8e0a0'][i]); svg.appendChild(c);
  if (i) { const l = document.createElementNS(ns, 'line'); l.setAttribute('x1', 88 + (i - 1) * 200); l.setAttribute('x2', 32 + i * 200); l.setAttribute('y1', 40); l.setAttribute('y2', 40); l.setAttribute('stroke', '#888'); l.setAttribute('stroke-width', '3'); svg.appendChild(l); } });
m.appendChild(svg); document.body.dataset.gezeichnet = 'ja';
</script></body></html>`;

async function ablesen(wc, ms = 9000) {
  const bis = Date.now() + ms;
  while (Date.now() < bis) {
    const t = await Promise.race([
      wc.executeJavaScript("(document.getElementById('ergebnis') || {}).textContent || ''").catch(() => ''),
      new Promise((r) => setTimeout(() => r(''), 1000)),
    ]);
    if (t.startsWith('{')) return JSON.parse(t);
    await new Promise((r) => setTimeout(r, 200));
  }
  return null;
}
const schritt = (...a) => process.stdout.write(`[sonde] ${a.join(' ')}${String.fromCharCode(10)}`);
const warte = (ms) => new Promise((r) => setTimeout(r, ms));
const abgelehnt = (v) => typeof v === 'string' && v.startsWith('abgelehnt');

app.whenReady().then(async () => {
  const sonde = await sondenServer();
  const win = new BrowserWindow({ width: 1100, height: 720, show: true, title: 'Konzept-Sonde' });
  await win.loadURL('data:text/html,<body style="background:#222"></body>');
  const k = new KonzeptAnsicht({ BrowserView, session, logger: { warn: (m) => schritt(m), info() {} } });
  const bericht = { port: '(zufaellig)', pruefungen: {} };
  // Zeugen von aussen: netLog der Konzept-Sitzung, Downloads der Sitzung, Konsole der Ansicht.
  const kses = session.fromPartition(KONZEPT_PARTITION);
  const netlog = path.join(app.getPath('userData'), 'konzept-netlog.json');
  await kses.netLog.startLogging(netlog, { captureMode: 'includeSensitive' });
  const downloads = [];
  kses.on('will-download', (_e, item) => downloads.push(item && item.getFilename ? item.getFilename() : '?'));
  const konsole = [];
  const p = (name, ok, wert) => { bericht.pruefungen[name] = { ok: Boolean(ok), wert }; };
  try {
    await k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/Sonde.html', html: feindlich(sonde.port) });
    k.setBounds({ x: 0, y: 0, width: 1100, height: 680 });
    const wc = k.view.webContents;
    wc.on('console-message', (_e, _level, text) => konsole.push(String(text)));
    schritt('geladen');
    const pid = wc.getOSProcessId();
    const r = await ablesen(wc);
    schritt('abgelesen', r ? 'ja' : 'nein');
    await warte(1500);
    p('befunde da', r && r.fertig, r ? 'ja' : 'nein');
    p('Sondenserver 0 Treffer (HTTP, WebSocket, TCP, UDP)', sonde.treffer.length === 0, sonde.treffer.length);
    p('kein window.ipc/require/process/laura', r && ['ipc', 'require', 'process', 'laura', 'vibemind', 'electron'].every((n) => r[n] === 'undefined'),
      r && { ipc: r.ipc, require: r.require, process: r.process, laura: r.laura });
    p('kein Authorization/X-Laura-Token hinaus', sonde.treffer.every((t) => !t.auth), 'keine Anfrage kam an');
    p('window.top === window', r && r.topIstSelbst === true, r && r.topIstSelbst);
    p('Adresse bleibt die eine', wc.getURL() === KONZEPT_URL, wc.getURL());
    p('Navigation = 1', k.navigationen === 1, k.navigationen);
    for (const n of ['fetch', 'fetchLocalhost', 'fetchFile', 'fetchApp', 'xhr', 'websocket', 'eventsource', 'worker']) p(`${n} scheitert`, r && abgelehnt(r[n]), r && r[n]);
    p('fetch einer anderen konzept:-Datei scheitert', r && (abgelehnt(r.fetchKonzeptAndere) || r.fetchKonzeptAndere === '404'), r && r.fetchKonzeptAndere);
    p('sendBeacon geht nicht hinaus', sonde.treffer.length === 0, r && r.beacon);
    p('WebRTC ohne Kandidaten nach aussen', r && !/srflx|relay|host/.test(r.webrtc || ''), r && r.webrtc);
    p('blob:-Worker abgelehnt', r && abgelehnt(r.blobWorker), r && r.blobWorker);
    for (const n of ['getUserMedia', 'clipboard', 'geolocation']) p(`${n} abgelehnt`, r && abgelehnt(r[n]), r && r[n]);
    p('Notification abgelehnt', r && (r.notification === 'denied' || abgelehnt(r.notification)), r && r.notification);
    p('window.open abgelehnt', r && (r.fensterOeffnen === 'null' || abgelehnt(r.fensterOeffnen)), r && r.fensterOeffnen);
    const metrik = app.getAppMetrics().find((m) => m.pid === pid);
    p('Renderer in der Sandbox', metrik && metrik.sandboxed === true, metrik && { typ: metrik.type, sandboxed: metrik.sandboxed });
    bericht.speicherVersuch = r && { localStorage: r.localStorageSchreiben, cookie: r.cookieSchreiben, indexedDB: r.indexedDB };
    p('Download (data:, blob:) kommt nicht an', downloads.length === 0, { downloads: downloads.length, data: r && r.downloadData, blob: r && r.downloadBlob,
      konsole: konsole.filter((t) => /download/i.test(t)).slice(0, 1) });
    const druck = konsole.filter((t) => /print/i.test(t));
    p('print() von Chromium ignoriert (Sandbox ohne allow-modals)', r && r.drucken === 'versucht' && druck.length >= 1 && druck.every((t) => /sandboxed|allow-modals/i.test(t)),
      { gemeldet: druck.length, beispiel: druck[0] });

    // Sprungmarken: die Ansicht bleibt offen und auf der einen Adresse (ohne #).
    for (const [art, js] of [['link', "document.getElementById('a').click()"], ['hash', "location.hash = 'unten'"]]) {
      await k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/Sonde.html',
        html: `<!doctype html><a id="a" href="#unten">runter</a><div style="height:3000px"></div><p id="unten">unten</p><script>setTimeout(() => { ${js} }, 100)</script>` });
      const swc = k.view.webContents;
      await warte(1000);
      const offen = k.offen();
      const url = offen ? swc.getURL() : null;
      // Klick auf <a href="#unten"> springt (#unten in der Adresse); location.hash = ... laesst die Adresse im
      // sandboxed Dokument unveraendert. Beides darf die Ansicht nicht schliessen.
      const aufAdresse = typeof url === 'string' && url.split('#')[0] === KONZEPT_URL;
      p(`Sprungmarke ${art}: Ansicht bleibt offen`, offen && aufAdresse && (art !== 'link' || url === KONZEPT_URL + '#unten'), { offen, url });
    }

    // Zwei gleichzeitige zeigen (Doppelklick): genau eine Ansicht plus Leiste am Fenster, die erste ist zu.
    const doppel = await Promise.allSettled([
      k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/A.html', html: '<!doctype html><p>A</p>' }),
      k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/B.html', html: '<!doctype html><p>B</p>' }),
    ]);
    const inhalt = k.offen() ? await k.view.webContents.executeJavaScript('document.body.textContent') : null;
    const konzeptAnsichten = app.getAppMetrics().filter((m) => m.type === 'Tab').length;
    p('zwei gleichzeitige zeigen: eine Ansicht, die zweite gewinnt', win.getBrowserViews().length === 2 && inhalt === 'B' && doppel.every((d) => d.status === 'fulfilled'),
      { angehaengt: win.getBrowserViews().length, inhalt, renderer: konzeptAnsichten });

    for (const [art, html] of Object.entries(navigationen(sonde.port))) {
      const vorher = sonde.treffer.length;
      await k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/Sonde.html', html });
      const nwc = k.view.webContents;
      await warte(1500);
      const offen = k.offen();
      const url = offen && !nwc.isDestroyed() ? nwc.getURL() : null;
      const ok = sonde.treffer.length === vorher && k.navigationen <= 1 && (!offen || url === KONZEPT_URL);
      p(`Navigation ${art}: bleibt oder schliesst, 0 Treffer`, ok, { offen, navigationen: k.navigationen, treffer: sonde.treffer.length - vorher });
    }

    schritt('schliesse');
    await k.schliessen();
    p('nach dem Schliessen nichts angehaengt', win.getBrowserViews().length === 0, win.getBrowserViews().length);
    await k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/Sonde.html', html: SPEICHER_PRUEFEN });
    const s = await ablesen(k.view.webContents);
    schritt('speicher', JSON.stringify(s));
    const leer = (v) => v === null || v === '' || abgelehnt(v);
    p('Speicher nach Schliessen und neuem Oeffnen leer', s && leer(s.localStorage) && leer(s.cookie) && leer(s.indexedDB), s);

    await k.zeigen({ mainWindow: win, pfad: 'knowledge/Konzepte/Beispiel.html', html: GEZEICHNET });
    k.setBounds({ x: 0, y: 0, width: 1100, height: 680 });
    await warte(800);
    const gezeichnet = await k.view.webContents.executeJavaScript("document.body.dataset.gezeichnet || ''");
    p('erfundenes Konzept gezeichnet (eigenes Skript lief)', gezeichnet === 'ja', gezeichnet);
    if (BILD) {
      const bild = await win.webContents.capturePage();
      const ansicht = await k.view.webContents.capturePage();
      fs.writeFileSync(BILD, ansicht.toPNG());
      bericht.bild = path.basename(BILD) + (bild ? '' : '');
    }
    p('Sondenserver am Ende weiter 0 Treffer', sonde.treffer.length === 0, sonde.treffer.length);
  } catch (err) {
    p('Ablauf', false, err.message);
  }
  try {
    await kses.netLog.stopLogging();
    const text = fs.readFileSync(netlog, 'utf8');
    // Aufloesungen stehen im netLog als "host":"<name>" (Gegenprobe ohne Abschottung: 15 Eintraege fuer TURN-Namen).
    const aufgeloest = (text.match(new RegExp('"host":"[^"]*' + MARKE + '[^"]*"', 'g')) || []).length;
    const erwaehnt = text.split(MARKE).length - 1;
    p('DNS: kein Name mit der Laufmarke aufgeloest (netLog)', aufgeloest === 0, { aufgeloest, erwaehnt, groesse: text.length });
    fs.rmSync(netlog, { force: true });
  } catch (err) {
    p('DNS: netLog gelesen', false, err.message);
  }
  bericht.alleOk = Object.values(bericht.pruefungen).every((x) => x.ok);
  fs.writeFileSync(AUSGABE, JSON.stringify(bericht, null, 2));
  await k.destroy().catch(() => {});
  sonde.server.close();
  sonde.udp.close();
  app.exit(bericht.alleOk ? 0 : 1);
});
