// TV Cursor Zoom injector for the TradingView Desktop app.
// Talks ONLY to 127.0.0.1:<port> (TradingView's local debug port) and does ONLY two things
// on TradingView pages: registers zoom.js for future reloads, and runs it now.
// It never reads cookies, logins, orders or anything else, and never sends anything elsewhere.
'use strict';
const fs = require('fs');
const path = require('path');

const PORT = parseInt(process.argv[2] || '9339', 10);
const HOST = '127.0.0.1';
const DIR = __dirname;
const LOG = path.join(DIR, 'log.txt');
const SCRIPT = fs.readFileSync(path.join(DIR, 'zoom.js'), 'utf8');
// harmless status check (reads only whether the chart parts exist) - used for the log
const CHECK = `JSON.stringify({ injected: !!window.__tvCursorZoom, api: typeof window.TradingViewApi,
  model: (() => { try { return !!window.TradingViewApi._activeChartWidgetWV.value()._chartWidget.model().model(); } catch (e) { return false; } })(),
  pane: !!document.querySelector('.chart-markup-table.pane'), timeAxis: !!document.querySelector('.chart-markup-table.time-axis'),
  gui: !!document.querySelector('.chart-gui-wrapper') })`;

function log(msg) {
  const d = new Date(), z = (n) => String(n).padStart(2, '0');
  const line = `[${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}] injector: ${msg}\n`;
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 512 * 1024) fs.renameSync(LOG, LOG + '.old');   // keep the log small
    fs.appendFileSync(LOG, line);
  } catch (_) {}
}

const sessions = new Map();   // target id -> { ws, url, ready }
let everConnected = false, misses = 0;

function isTradingViewPage(t) { return t.type === 'page' && /^https:\/\/([a-z0-9-]+\.)*tradingview\.com\//i.test(t.url || ''); }

function attach(t) {
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  const s = { ws, url: t.url, ready: false, nextId: 1, waits: new Map() };
  sessions.set(t.id, s);
  const call = (method, params = {}) => new Promise((resolve) => {
    const id = s.nextId++; s.waits.set(id, resolve);
    try { ws.send(JSON.stringify({ id, method, params })); } catch (_) { resolve(null); }
  });
  s.call = call;
  ws.onmessage = (m) => { try { const d = JSON.parse(m.data); if (d.id && s.waits.has(d.id)) { s.waits.get(d.id)(d); s.waits.delete(d.id); } } catch (_) {} };
  ws.onopen = async () => {
    await call('Page.addScriptToEvaluateOnNewDocument', { source: SCRIPT });   // reloads keep it
    const r = await call('Runtime.evaluate', { expression: SCRIPT });          // already-open page gets it now
    s.ready = true;
    const err = r && r.result && r.result.exceptionDetails;
    log(`attached to ${short(t.url)}${err ? ' - script error: ' + (err.exception && err.exception.description || err.text) : ''}`);
    setTimeout(() => status(t.id, 'after attach'), 4000);
  };
  ws.onclose = () => { sessions.delete(t.id); log(`detached from ${short(s.url)}`); };
  ws.onerror = () => {};
}

async function status(id, why) {
  const s = sessions.get(id); if (!s || !s.ready) return;
  const r = await s.call('Runtime.evaluate', { expression: CHECK, returnByValue: true });
  const v = r && r.result && r.result.result && r.result.result.value;
  if (v) log(`status ${why} ${short(s.url)}: ${v}`);
}

function short(u) { return String(u || '').replace(/\?.*$/, '').slice(0, 80); }

async function tick() {
  let list;
  try {
    const res = await fetch(`http://${HOST}:${PORT}/json/list`, { signal: AbortSignal.timeout(3000) });
    list = await res.json(); everConnected = true; misses = 0;
  } catch (_) {
    misses++;
    if (!everConnected && misses > 60) { log('TradingView debug port never answered - stopping'); process.exit(0); }
    if (everConnected && misses > 8) { log('TradingView closed - stopping'); process.exit(0); }
    return;
  }
  for (const t of list) {
    if (!isTradingViewPage(t)) continue;
    const s = sessions.get(t.id);
    if (!s) attach(t);
    else if (s.ready) {
      if (s.url !== t.url) { s.url = t.url; log(`page changed to ${short(t.url)}`); }
      s.call('Runtime.evaluate', { expression: SCRIPT });   // safety net after odd navigations; zoom.js skips itself if already there
    }
  }
}

// only one injector at a time
const LOCK = path.join(DIR, 'injector.pid');
try {
  const old = parseInt(fs.readFileSync(LOCK, 'utf8'), 10);
  if (old && old !== process.pid) { try { process.kill(old, 0); log('another injector is already running - exiting'); process.exit(0); } catch (_) {} }
} catch (_) {}
fs.writeFileSync(LOCK, String(process.pid));
process.on('exit', () => { try { if (fs.readFileSync(LOCK, 'utf8') === String(process.pid)) fs.unlinkSync(LOCK); } catch (_) {} });

log(`started (port ${HOST}:${PORT})`);
tick();
setInterval(tick, 2000);
