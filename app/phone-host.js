// Phone host: runs one Remote Control session on its own, outside the app, so closing or
// restarting the Claude Code app never cuts off the phone. Started by main.js with
// ELECTRON_RUN_AS_NODE=1. Writes {pid, hostPid, url, sessionId, key, started} to the state file
// once claude prints its claude.ai link; deletes the state file when the session ends.
const fs = require('fs');
const path = require('path');
const cfg = JSON.parse(Buffer.from(process.argv[2], 'base64').toString('utf8'));
// cfg: { claude, args[], cwd, env{}, stateFile, busy, key, sessionId }
const errLog = (e) => { try { fs.appendFileSync(cfg.stateFile + '.err', new Date().toISOString() + ' ' + (e && e.stack || e) + String.fromCharCode(10)); } catch (_) {} };
process.on('uncaughtException', (e) => { errLog(e); process.exit(1); });
errLog('host started pid ' + process.pid);
const pty = require(path.join(__dirname, 'node_modules', 'node-pty'));

const p = pty.spawn(cfg.claude, cfg.args, { name: 'xterm-256color', cols: 140, rows: 40, cwd: cfg.cwd, env: cfg.env });
const state = { pid: p.pid, hostPid: process.pid, url: null, sessionId: cfg.sessionId || null, key: cfg.key, started: Date.now() };
let raw = '', trusted = false;
const save = () => { try { fs.writeFileSync(cfg.stateFile, JSON.stringify(state)); } catch (_) {} };
const giveUp = setTimeout(() => { if (!state.url) { try { p.kill(); } catch (_) {} } }, 90000);

p.onData((d) => {                         // keep draining output for the whole session
  if (state.url) return;
  raw = (raw + d).slice(-20000);
  const flat = raw.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').replace(/\s+/g, '');
  if (!trusted && /trustthisfolder/i.test(flat) && /Entertoconfirm/i.test(flat)) {   // "Yes, I trust this folder"
    trusted = true; setTimeout(() => p.write('\x1b[B'), 500); setTimeout(() => p.write('\r'), 1000);
  }
  const m = raw.match(/https:\/\/claude\.ai\/code\/session_[A-Za-z0-9]+/);
  if (m) {
    state.url = m[0]; clearTimeout(giveUp); save();
    if (cfg.busy) setTimeout(() => {      // Claude was mid-task in the app: carry on here
      try { p.write('Continue exactly where you left off - finish the task you were working on.'); setTimeout(() => p.write('\r'), 400); } catch (_) {}
    }, 2500);
  }
});
p.onExit(() => { try { fs.unlinkSync(cfg.stateFile); } catch (_) {} process.exit(0); });
// the app can ask this session to run a command (e.g. /rename) by dropping it in <state>.cmd
setInterval(() => {
  const f = cfg.stateFile + '.cmd';
  let cmd = null; try { cmd = fs.readFileSync(f, 'utf8'); fs.unlinkSync(f); } catch (_) {}
  if (cmd && state.url) { try { p.write(cmd.slice(0, 200)); setTimeout(() => p.write(String.fromCharCode(13)), 400); } catch (_) {} }
}, 1000);
const stop = () => { try { p.kill(); } catch (_) {} };
process.on('SIGTERM', stop); process.on('SIGINT', stop);
