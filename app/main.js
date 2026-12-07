// Claude Code (chat app) - ChatGPT-style window on top of the Claude Code CLI.
// Uses the user's Claude subscription (no API key), runs as admin (the shortcut is
// flagged "run as administrator") and in bypass permissions mode, like the launcher.
const { app, BrowserWindow, ipcMain, shell, Menu, screen, webContents } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const readline = require('readline');
const { spawn, execFileSync } = require('child_process');

const HOME = os.homedir();
const PROJECTS = path.join(HOME, '.claude', 'projects');
const SELFTEST = process.env.CLAUDECHAT_SELFTEST || '';   // path of a PNG to write; test runs off-screen
const DEFAULT_CWD = (SELFTEST && process.env.CLAUDECHAT_CWD) || path.join(process.env.WINDIR || 'C:\\Windows', 'System32');
const SUB_SETTINGS = path.join(HOME, 'ClaudeLauncher', 'subscription-settings.json');
const UUID_FILE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.jsonl$/i;

// ---------- locate claude.exe ----------
function findClaude() {
  try {
    const out = execFileSync('where.exe', ['claude'], { encoding: 'utf8', windowsHide: true });
    const hit = out.split(/\r?\n/).map(s => s.trim()).find(s => /\.exe$/i.test(s));
    if (hit) return hit;
  } catch (_) {}
  const cands = [path.join(HOME, '.local', 'bin', 'claude.exe')];
  const wg = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WinGet', 'Packages');
  try {
    for (const d of fs.readdirSync(wg)) if (/^Anthropic\.ClaudeCode/i.test(d)) cands.push(path.join(wg, d, 'claude.exe'));
  } catch (_) {}
  return cands.find(p => fs.existsSync(p)) || null;
}
const CLAUDE = findClaude();

// Subscription only: strip anything that would switch billing to an API key or another provider.
function cleanEnv() {
  const env = { ...process.env };
  for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']) delete env[k];
  return env;
}
function settingsArg() {
  return fs.existsSync(SUB_SETTINGS) ? SUB_SETTINGS : JSON.stringify({ forceLoginMethod: 'claudeai' });
}

// ---------- running chats ----------
// key = a renderer-chosen id for the chat tab; value = { proc, sessionId, cwd, model }
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const chats = new Map();
const owner = new Map();        // chat key -> webContents id of the window that shows that tab
const tabsByWin = new Map();    // webContents id -> [tab descriptors], reported by each window
const pendingTabs = new Map();  // webContents id -> tabs a new window should open with
let win = null;                 // first window (used by the self test)
// route every event of a chat to the window that currently holds its tab
const send = (ch, data) => { const id = owner.get(data.key); const wc = id && webContents.fromId(id); if (wc && !wc.isDestroyed()) wc.send(ch, data); };

function killTree(pid) {
  try { execFileSync('taskkill.exe', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); } catch (_) {}
}

const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
function startChat(key, { sessionId, cwd, model, effort, resumeAt }) {
  const args = ['-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--include-partial-messages', '--dangerously-skip-permissions', '--settings', settingsArg()];
  if (sessionId) args.push('--resume', sessionId);
  if (sessionId && resumeAt) args.push('--resume-session-at', resumeAt, '--fork-session');   // edit: continue from before the edited message, in a copy
  if (model) args.push('--model', model);
  if (EFFORTS.includes(effort) && model !== 'claude-haiku-4-5') args.push('--effort', effort);   // Haiku 4.5 has no effort setting
  const workDir = cwd && fs.existsSync(cwd) ? cwd : DEFAULT_CWD;
  const proc = spawn(CLAUDE, args, { cwd: workDir, env: cleanEnv(), windowsHide: true });
  const entry = { proc, sessionId, cwd: workDir, model, effort, stderr: '' };
  chats.set(key, entry);

  readline.createInterface({ input: proc.stdout }).on('line', line => {
    let ev; try { ev = JSON.parse(line); } catch (_) { return; }
    if (ev.session_id) entry.sessionId = ev.session_id;
    send('claude:event', { key, ev });
  });
  proc.stderr.on('data', d => { entry.stderr = (entry.stderr + d.toString()).slice(-4000); });
  proc.on('error', err => send('claude:exit', { key, code: -1, error: String(err) }));
  proc.on('exit', code => {
    const current = chats.get(key) === entry;
    if (current) chats.delete(key);
    // a process that was replaced (edit, model/effort change) must not end the new reply in the window
    if (current || !chats.has(key)) send('claude:exit', { key, code, error: code ? entry.stderr.trim() : '', sessionId: entry.sessionId });
  });
  return entry;
}

ipcMain.handle('claude:info', (e) => ({ claude: CLAUDE, cwd: DEFAULT_CWD, admin: isAdmin(), wcId: e.sender.id }));

ipcMain.handle('file:save', (_e, { name, data }) => {
  const dir = path.join(os.homedir(), 'ClaudeChat', 'attachments'); fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, Date.now() + '-' + String(name || 'file').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120));
  fs.writeFileSync(f, Buffer.from(data, 'base64')); return f;
});

ipcMain.handle('claude:send', (e, { key, text, sessionId, cwd, model, effort, resumeAt, fresh, images, files }) => {
  if (!CLAUDE) return { ok: false, error: 'Claude Code (claude.exe) was not found on this PC.' };
  owner.set(key, e.sender.id);
  let entry = chats.get(key);
  if (entry && (resumeAt || fresh)) { killTree(entry.proc.pid); chats.delete(key); entry = null; }   // editing a message: start over from that point
  if (fresh) sessionId = null;
  // a different model or effort needs a fresh process; --resume keeps the conversation
  if (entry && (entry.model !== model || entry.effort !== effort)) { sessionId = entry.sessionId || sessionId; killTree(entry.proc.pid); chats.delete(key); entry = null; }
  if (!entry) entry = startChat(key, { sessionId, cwd, model, effort, resumeAt });
  const fl = Array.isArray(files) ? files.filter(f => typeof f === 'string' && f).slice(0, 30) : [];
  if (fl.length) text = (text || 'See the attached file(s).') + '\n\n[Attached file(s) - open them with your Read tool (PDFs, images and text work directly; for other types use a script):\n' + fl.map(f => '- ' + f).join('\n') + ']';
  let content = text;
  const imgs = Array.isArray(images) ? images.filter(i => i && /^image\/(png|jpeg|gif|webp)$/.test(i.type) && typeof i.data === 'string').slice(0, 10) : [];
  if (imgs.length) {
    const dir = path.join(os.homedir(), 'ClaudeChat', 'attachments'); try { fs.mkdirSync(dir, { recursive: true }); } catch (_) {}
    const saved = imgs.map((i, n) => { const f = path.join(dir, Date.now() + '-' + n + '.' + i.type.split('/')[1].replace('jpeg', 'jpg')); try { fs.writeFileSync(f, Buffer.from(i.data, 'base64')); } catch (_) {} return f; });
    content = [...imgs.map(i => ({ type: 'image', source: { type: 'base64', media_type: i.type, data: i.data } })),
      { type: 'text', text: (text || 'See the attached image.') + '\n\n[Attached image file(s): ' + saved.join(', ') + ']' }];
  }
  entry.proc.stdin.write(JSON.stringify({ type: 'user', message: { role: 'user', content } }) + '\n');
  return { ok: true };
});

ipcMain.handle('claude:stop', (_e, { key }) => {
  const entry = chats.get(key);
  if (entry) { killTree(entry.proc.pid); chats.delete(key); }
  return { ok: true, sessionId: entry && entry.sessionId };
});

// Open the chat in a real terminal with Remote Control on (phone / claude.ai access).
ipcMain.handle('claude:terminal', (_e, { key, sessionId, cwd }) => {
  const entry = chats.get(key);
  if (entry) { killTree(entry.proc.pid); chats.delete(key); }
  let sid = (entry && entry.sessionId) || sessionId; if (sid && !UUID.test(sid)) sid = null;
  const workDir = cwd && fs.existsSync(cwd) ? cwd : DEFAULT_CWD;
  const q = s => "'" + String(s).replace(/'/g, "''") + "'";
  let cmd = "'ANTHROPIC_API_KEY','ANTHROPIC_AUTH_TOKEN','ANTHROPIC_BASE_URL','CLAUDE_CODE_USE_BEDROCK','CLAUDE_CODE_USE_VERTEX','CLAUDE_CODE_USE_FOUNDRY'|%{Remove-Item \"Env:$_\" -EA 0}; " +
    `& ${q(CLAUDE)} --settings ${q(settingsArg())} --dangerously-skip-permissions --remote-control`;
  if (sid) cmd += ` --resume ${q(sid)}`;
  // Open in the premium themed "Claude" Windows Terminal profile, continuing THIS chat.
  const wt = path.join(process.env.LOCALAPPDATA || '', 'Microsoft', 'WindowsApps', 'wt.exe');
  if (fs.existsSync(wt)) {
    spawn(wt, ['-p', 'Claude', '-d', workDir, 'powershell.exe', '-NoProfile', '-NoExit', '-Command', cmd],
      { detached: true, stdio: 'ignore', windowsHide: false }).unref();
  } else {
    spawn('cmd.exe', ['/c', 'start', '"Claude Code"', 'powershell.exe', '-NoExit', '-NoProfile', '-Command', cmd],
      { cwd: workDir, detached: true, stdio: 'ignore', windowsHide: false }).unref();
  }
  return { ok: true };
});

// ---------- "Phone": hand a chat to a Remote Control session + QR code ----------
// Claude Code 2.1.3xx no longer writes bridgeSessionId, so the claude.ai link is read from the
// session's own output. Each phone session runs in its OWN background process (phone-host.js),
// so closing or restarting this app never cuts off the phone. A small state file per chat lets
// the app find a running phone session again after it restarts.
const PHONE_DIR = path.join(HOME, '.claude', 'claudechat-phone');
const phoneFile = (id) => path.join(PHONE_DIR, String(id).replace(/[^\w-]/g, '') + '.json');
function pidAlive(pid) { try { process.kill(pid, 0); return true; } catch (_) { return false; } }
function phoneState(id) {
  if (!id) return null;
  try {
    const s = JSON.parse(fs.readFileSync(phoneFile(id), 'utf8'));
    if (s.pid && pidAlive(s.pid)) return s;
    fs.unlinkSync(phoneFile(id));          // stale: that session ended
  } catch (_) {}
  return null;
}
const phoneQr = (url) => require('qrcode').toDataURL(url, { margin: 1, width: 300 });
ipcMain.handle('phone:status', async (_e, { key, sessionId }) => {
  const s = phoneState(sessionId) || phoneState(key);
  return s && s.url ? { ok: true, url: s.url, qr: await phoneQr(s.url) } : { ok: false };
});
ipcMain.handle('phone:start', async (_e, { key, sessionId, cwd, title, busy }) => {
  if (!CLAUDE) return { ok: false, error: 'Claude Code was not found.' };
  const entry = chats.get(key);
  let sid = (entry && entry.sessionId) || sessionId; if (sid && !UUID.test(sid)) sid = null;
  const id = sid || key;
  const old = phoneState(id);
  if (old && old.url) return { ok: true, url: old.url, qr: await phoneQr(old.url) };
  if (entry) { killTree(entry.proc.pid); chats.delete(key); }
  const workDir = cwd && fs.existsSync(cwd) ? cwd : DEFAULT_CWD;
  const name = String(title || 'Chat').replace(/[^\w .,!?-]/g, '').slice(0, 50).trim() || 'Chat';
  const args = ['--settings', settingsArg(), '--dangerously-skip-permissions', '--remote-control', name];
  if (sid) args.push('--resume', sid);
  fs.mkdirSync(PHONE_DIR, { recursive: true });
  const stateFile = phoneFile(id);
  try { fs.unlinkSync(stateFile); } catch (_) {}
  const cfg = Buffer.from(JSON.stringify({ claude: CLAUDE, args, cwd: workDir, stateFile, busy: !!busy, key, sessionId: sid })).toString('base64');
  const env = cleanEnv(); for (const k of Object.keys(env)) if (/^CLAUDE_?CODE/i.test(k)) delete env[k];
  env.ELECTRON_RUN_AS_NODE = '1';
  const q = (s) => "'" + String(s).replace(/'/g, "''") + "'";
  // Start-Process makes the host an orphan, so it is not part of this app's process tree
  spawn('powershell.exe', ['-NoProfile', '-Command',
    `Start-Process ${q(process.execPath)} -WindowStyle Hidden -ArgumentList ${q(path.join(__dirname, 'phone-host.js'))},${q(cfg)}`],
    { env, windowsHide: true, stdio: 'ignore' });   // no 'detached': PowerShell quits instantly without a console
  for (let i = 0; i < 130; i++) {
    await new Promise((r) => setTimeout(r, 700));
    const s = phoneState(id);
    if (s && s.url) return { ok: true, url: s.url, qr: await phoneQr(s.url) };
  }
  return { ok: false, error: 'Remote Control did not give a link within 90 s. Check you are signed in at claude.ai, then try again.' };
});
ipcMain.handle('phone:stop', (_e, { key, sessionId }) => {
  for (const id of [sessionId, key]) {
    const s = phoneState(id);
    if (s) { try { killTree(s.hostPid); } catch (_) {} try { killTree(s.pid); } catch (_) {} try { fs.unlinkSync(phoneFile(id)); } catch (_) {} }
  }
  return { ok: true };
});

function isAdmin() {
  try { execFileSync('net.exe', ['session'], { stdio: 'ignore', windowsHide: true }); return true; } catch (_) { return false; }
}

// ---------- chat history (from Claude Code's own session files) ----------
function readSlice(file, start, len) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    return buf.slice(0, n).toString('utf8');
  } finally { fs.closeSync(fd); }
}
function textOf(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.filter(c => c && c.type === 'text').map(c => c.text).join('\n');
  return '';
}
const NOISE = /^\s*<(command-|local-command|task-notification|system-reminder|bash-|user-memory|pasted_content)/i;
function isRealPrompt(rec) {
  if (rec.type !== 'user' || rec.isMeta || rec.isSidechain || !rec.message) return false;
  const t = textOf(rec.message.content).trim();
  return t && !/^\s*<(command-|local-command|task-notification|system-reminder|bash-)/i.test(t);
}

function sessionSummary(file) {
  const st = fs.statSync(file);
  const head = readSlice(file, 0, Math.min(st.size, 256 * 1024));
  const tail = st.size > 256 * 1024 ? readSlice(file, Math.max(0, st.size - 512 * 1024), 512 * 1024) : head;
  let firstPrompt = '', cwd = '', title = '', custom = '';
  for (const line of head.split('\n')) {
    if (!line.trim()) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    if (!cwd && r.cwd) cwd = r.cwd;
    if (!firstPrompt && isRealPrompt(r)) firstPrompt = textOf(r.message.content).trim();
    if (r.type === 'custom-title' && r.customTitle) custom = r.customTitle;
    if (r.type === 'ai-title' && r.aiTitle) title = r.aiTitle;
  }
  for (const line of tail.split('\n')) {
    if (!line.includes('-title"')) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    if (r.type === 'custom-title' && r.customTitle) custom = r.customTitle;
    if (r.type === 'ai-title' && r.aiTitle) title = r.aiTitle;
  }
  if (!firstPrompt && !title && !custom) return null;
  const name = custom || title || firstPrompt.replace(/\s+/g, ' ').slice(0, 60);
  return { id: path.basename(file, '.jsonl'), file, title: name, cwd, mtime: st.mtimeMs };
}

ipcMain.handle('sessions:list', () => {
  const out = [];
  let dirs = [];
  try { dirs = fs.readdirSync(PROJECTS); } catch (_) { return out; }
  for (const d of dirs) {
    const dir = path.join(PROJECTS, d);
    let files = [];
    try { files = fs.readdirSync(dir).filter(f => UUID_FILE.test(f)); } catch (_) { continue; }
    for (const f of files) {
      try { const s = sessionSummary(path.join(dir, f)); if (s) out.push(s); } catch (_) {}
    }
  }
  return out.sort((a, b) => b.mtime - a.mtime).slice(0, 300);
});

// /rename: save a custom title the same way Claude Code does, and pass it to a live phone session
ipcMain.handle('sessions:rename', (_e, { file, sessionId, title }) => {
  title = String(title || '').split(String.fromCharCode(13)).join(' ').split(String.fromCharCode(10)).join(' ').trim().slice(0, 80);
  if (!title) return { ok: false };
  let saved = false, phone = false;
  if (file && path.resolve(file).startsWith(PROJECTS + path.sep) && fs.existsSync(file) && sessionId && UUID.test(sessionId)) {
    fs.appendFileSync(file, JSON.stringify({ type: 'custom-title', customTitle: title, sessionId }) + String.fromCharCode(10)); saved = true;
  }
  const ps = phoneState(sessionId);
  if (ps) { try { fs.writeFileSync(phoneFile(sessionId) + '.cmd', '/rename ' + title); phone = true; } catch (_) {} }
  return { ok: true, saved, phone };
});
// cheap change check for live-following a chat that moved to the phone
ipcMain.handle('sessions:stat', (_e, { file }) => {
  if (!file || !path.resolve(file).startsWith(PROJECTS + path.sep)) return null;
  try { const st = fs.statSync(file); return { size: st.size, mtime: st.mtimeMs }; } catch (_) { return null; }
});
ipcMain.handle('sessions:load', (_e, { file }) => {
  if (!file || !path.resolve(file).startsWith(PROJECTS + path.sep) || !fs.existsSync(file)) return { items: [], model: '' };
  const items = []; // {role:'user'|'assistant', text} | {role:'tool', id, name, input, result, isError}
  const tools = new Map();
  let model = '';
  const cut = (s) => (s && s.length > 6000 ? s.slice(0, 6000) + '\n… (' + (s.length - 6000) + ' more characters)' : s);
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    // only conversation records; skip the big request/blob/snapshot records without parsing them
    if (!line.startsWith('{"parentUuid"') && !line.includes('"type":"user"') && !line.includes('"type":"assistant"')) continue;
    if (line.startsWith('{"type":"api-request') || line.startsWith('{"type":"file-history')) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    if (r.isSidechain || !r.message) continue;
    const c = r.message.content;
    if (r.type === 'user') {
      if (Array.isArray(c)) for (const b of c) {
        if (b && b.type === 'tool_result' && tools.has(b.tool_use_id)) {
          const t = tools.get(b.tool_use_id);
          t.result = cut(typeof b.content === 'string' ? b.content : textOf(b.content));
          t.isError = !!b.is_error;
        }
      }
      if (isRealPrompt(r)) items.push({ role: 'user', text: textOf(c).trim() });
    } else if (r.type === 'assistant' && Array.isArray(c)) {
      if (r.message.model && r.message.model !== '<synthetic>') model = r.message.model;
      for (const b of c) {
        if (b.type === 'text' && b.text && b.text.trim()) {
          const last = items[items.length - 1];
          if (last && last.role === 'assistant' && last.msgId === r.message.id) last.text += '\n\n' + b.text;
          else items.push({ role: 'assistant', text: b.text, msgId: r.message.id });
        } else if (b.type === 'tool_use') {
          const t = { role: 'tool', id: b.id, name: b.name, input: b.input, result: null, isError: false };
          tools.set(b.id, t); items.push(t);
        }
      }
    }
  }
  // very long chats: show the most recent part so the window stays fast
  const shown = items.length > 600 ? [{ role: 'assistant', text: '_Showing the latest 600 of ' + items.length + ' messages._' }, ...items.slice(-600)] : items;
  return { items: shown, model };
});

// the real prompts of a chat, in order, with the record each one follows (used to edit a sent message)
ipcMain.handle('sessions:prompts', (_e, { id }) => {
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return [];
  let file = null;
  try { for (const d of fs.readdirSync(PROJECTS)) { const f = path.join(PROJECTS, d, id + '.jsonl'); if (fs.existsSync(f)) { file = f; break; } } } catch (_) {}
  if (!file) return [];
  const out = [];
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    if (!line.includes('"type":"user"')) continue;
    let r; try { r = JSON.parse(line); } catch (_) { continue; }
    if (isRealPrompt(r)) out.push({ uuid: r.uuid, parentUuid: r.parentUuid || null, text: textOf(r.message.content).trim() });
  }
  return out;
});

ipcMain.handle('sessions:find', (_e, { id }) => {
  if (!/^[0-9a-f-]{36}$/i.test(id || '')) return null;
  try { for (const d of fs.readdirSync(PROJECTS)) { const f = path.join(PROJECTS, d, id + '.jsonl'); if (fs.existsSync(f)) return f; } } catch (_) {}
  return null;
});

// ---------- tabs and windows ----------
ipcMain.on('tabs:report', (e, list) => { tabsByWin.set(e.sender.id, Array.isArray(list) ? list : []); });
ipcMain.handle('tabs:initial', (e) => { const t = pendingTabs.get(e.sender.id) || []; pendingTabs.delete(e.sender.id); return t; });
ipcMain.handle('window:new', () => { createWindow({}); return true; });
ipcMain.handle('tabs:focusSession', (e, { sessionId }) => {
  for (const w of BrowserWindow.getAllWindows()) {
    if (w.isDestroyed() || w.webContents.id === e.sender.id) continue;
    const t = (tabsByWin.get(w.webContents.id) || []).find(x => x.sessionId === sessionId);
    if (t) { if (w.isMinimized()) w.restore(); w.focus(); w.webContents.send('tabs:command', { cmd: 'activate', key: t.key }); return true; }
  }
  return false;
});

const insideOf = (w, p) => { const b = w.getBounds(); return p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height; };
function moveTab(tab, src, target, at) {
  if (!target || target.isDestroyed()) target = createWindow({ tabs: [tab], at });
  else target.webContents.send('tabs:add', { tabs: [tab], activate: true });
  owner.set(tab.key, target.webContents.id);
  if (src && !src.isDestroyed()) src.webContents.send('tabs:remove', { keys: [tab.key] });
  if (target.isMinimized()) target.restore();
  target.focus();
}
// A tab was dragged and let go: over another window -> move it there; outside every window -> new window.
ipcMain.handle('tab:dragend', (e, { tab }) => {
  const src = BrowserWindow.fromWebContents(e.sender); const p = screen.getCursorScreenPoint();
  if (!tab || insideOf(src, p)) return { moved: false };
  const target = BrowserWindow.getAllWindows().find(w => w !== src && !w.isDestroyed() && insideOf(w, p));
  moveTab(tab, src, target || null, p);
  return { moved: true };
});
ipcMain.handle('tab:detach', (e, { tab }) => { moveTab(tab, BrowserWindow.fromWebContents(e.sender), null, screen.getCursorScreenPoint()); return true; });

function mergeInto(target) {
  const moved = [];
  for (const w of BrowserWindow.getAllWindows()) {
    if (w === target || w.isDestroyed()) continue;
    for (const t of tabsByWin.get(w.webContents.id) || []) { owner.set(t.key, target.webContents.id); moved.push(t); }
    tabsByWin.delete(w.webContents.id);
    w.close();
  }
  if (moved.length) target.webContents.send('tabs:add', { tabs: moved, activate: false });
  target.focus();
  return moved.length;
}
ipcMain.handle('tabs:merge', (e) => mergeInto(BrowserWindow.fromWebContents(e.sender)));

// right-click menu on a tab (or on the empty part of the tab bar)
ipcMain.handle('tabs:menu', (e, { key }) => {
  const w = BrowserWindow.fromWebContents(e.sender);
  const others = BrowserWindow.getAllWindows().filter(x => x !== w && !x.isDestroyed()).length;
  const cmd = (c) => () => e.sender.send('tabs:command', { cmd: c, key });
  const items = [
    { label: 'New tab', accelerator: 'Ctrl+T', click: cmd('new') },
    { label: 'New window', accelerator: 'Ctrl+Shift+N', click: () => createWindow({}) },
    { type: 'separator' },
  ];
  if (key) items.push({ label: 'Move tab to new window', click: cmd('detach') });
  items.push({ label: others ? 'Merge all windows into this window (' + (others + 1) + ' windows)' : 'Merge all windows into this window', enabled: others > 0, click: () => mergeInto(w) });
  if (key) items.push({ type: 'separator' }, { label: 'Close other tabs', click: cmd('closeOthers') }, { label: 'Close tab', accelerator: 'Ctrl+W', click: cmd('close') });
  Menu.buildFromTemplate(items).popup({ window: w });
  return true;
});

ipcMain.handle('shell:open', (_e, url) => { if (/^https?:\/\//i.test(url)) shell.openExternal(url); });

// ---------- window ----------
function createWindow({ tabs, at } = {}) {
  const w = new BrowserWindow({
    width: 1280, height: 860, minWidth: 720, minHeight: 500,
    ...(at ? { x: Math.max(0, at.x - 200), y: Math.max(0, at.y - 20) } : {}),
    ...(SELFTEST ? { x: -3000, y: -3000, show: false } : {}),
    backgroundColor: '#212121',
    title: 'Claude Code',
    icon: path.join(__dirname, 'assets', 'clawd.ico'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#0f0f0f', symbolColor: '#ececec', height: 41 },
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  const wcId = w.webContents.id;
  if (tabs && tabs.length) pendingTabs.set(wcId, tabs);
  w.webContents.setWindowOpenHandler(({ url }) => { if (/^https?:/i.test(url)) shell.openExternal(url); return { action: 'deny' }; });
  w.webContents.on('will-navigate', (e, url) => { e.preventDefault(); if (/^https?:/i.test(url)) shell.openExternal(url); });
  // closing a window stops the chats whose tabs are still in it (tabs moved elsewhere keep running)
  w.on('closed', () => {
    for (const [key, id] of owner) if (id === wcId) { const c = chats.get(key); if (c) { killTree(c.proc.pid); chats.delete(key); } owner.delete(key); }
    tabsByWin.delete(wcId); pendingTabs.delete(wcId);
  });
  w.loadFile(path.join(__dirname, 'renderer', 'index.html'));   // chat view (term.html = embedded terminal, optional)
  if (SELFTEST) { w.setPosition(-3000, -3000); w.showInactive(); }
  if (!win) { win = w; if (SELFTEST) runSelfTest(); }
  return w;
}

// Off-screen self test: send one message, wait for the reply, save a screenshot, quit.
function runSelfTest() {
  win.setPosition(-3000, -3000); win.showInactive();
  win.webContents.once('did-finish-load', async () => {
    const wait = (ms) => new Promise(r => setTimeout(r, ms));
    await wait(1500);
    if (process.env.CLAUDECHAT_EDITTEST) {
      const js = (code) => win.webContents.executeJavaScript(code);
      const r = {};
      const typeIn = (v) => js(`(() => { const i = document.querySelector('#input'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input')); return true; })()`);
      const enter = () => js("document.querySelector('#input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true");
      const busy = () => js('cur.busy');
      const waitIdle = async (max) => { for (let i = 0; i < max; i++) { await wait(1000); if (!(await busy()) && i > 2) { await wait(2000); if (!(await busy())) return true; } } return false; };
      const ask = async (t) => { await typeIn(t); await enter(); return waitIdle(90); };
      const lastReply = () => js("(() => { const a = [...document.querySelectorAll('.pane:not(.hidden) .msg.assistant')]; return a.length ? a[a.length - 1].innerText.trim().slice(0, 80) : ''; })()");
      const editNth = async (n, text) => {
        await js(`(() => { const u = [...document.querySelectorAll('.pane:not(.hidden) .msg.user')][${n}]; u.querySelector('.msg-tool').click(); return true; })()`); await wait(300);
        await js(`(() => { const ta = document.querySelector('.edit-input'); ta.value = ${JSON.stringify(text)}; ta.dispatchEvent(new Event('input')); document.querySelector('.edit-box .qbtn.primary').click(); return true; })()`);
        return waitIdle(90);
      };
      await wait(2500);
      await js("document.querySelector('#model').value = 'claude-haiku-5-5'; document.querySelector('#effort').value = 'low'; true");
      await ask('Remember the secret word APPLE. Reply ok.');
      r.sessionA = await js('cur.sessionId');
      await ask('The secret word is now BANANA. Reply ok.');
      await ask('What is the secret word right now? Answer with one word.');
      r.before = await lastReply();
      r.editButtons = await js("document.querySelectorAll('.pane:not(.hidden) .msg.user .msg-tool').length");
      // edit the 2nd message
      await editNth(1, 'The secret word is now CHERRY. Reply ok.');
      r.userBubblesAfterEdit = await js("document.querySelectorAll('.pane:not(.hidden) .msg.user').length");
      r.bananaGone = !(await js("document.querySelector('.pane:not(.hidden)').innerText")).includes('BANANA');
      r.sessionB = await js('cur.sessionId');
      await ask('What is the secret word right now? Answer with one word.');
      r.afterEdit = await lastReply();
      // edit the very first message (chat starts over)
      await editNth(0, 'Remember the secret word DATE. Reply ok.');
      r.sessionC = await js('cur.sessionId');
      await ask('What is the secret word right now? Answer with one word.');
      r.afterFirstEdit = await lastReply();
      r.userBubblesEnd = await js("document.querySelectorAll('.pane:not(.hidden) .msg.user').length");
      r.originalStillSaved = !!(await js(`window.claude.findSession(${JSON.stringify('')} + ${'cur.sessionId'} ) && true`));
      r.errors = await js("[...document.querySelectorAll('.error')].map(e => e.textContent)");
      for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { await wait(1000); } }
      fs.writeFileSync(SELFTEST + '.json', JSON.stringify(r));
      return app.quit();
    }
    if (process.env.CLAUDECHAT_QUEUETEST) {
      const js = (code) => win.webContents.executeJavaScript(code);
      const r = {};
      const typeIn = (v) => js(`(() => { const i = document.querySelector('#input'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input')); return true; })()`);
      const enter = () => js("document.querySelector('#input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); true");
      const busy = () => js('cur.busy');
      const waitIdle = async (max) => { for (let i = 0; i < max; i++) { await wait(1000); if (!(await busy()) && i > 3) { await wait(2500); if (!(await busy())) return true; } } return false; };
      await wait(2500);
      // 1) highlight-to-quote in an old chat
      await js("document.querySelectorAll('.item')[0].click(); true"); await wait(3000);
      await js(`(() => { const md = document.querySelector('.pane:not(.hidden) .md p') || document.querySelector('.pane:not(.hidden) .md'); const rg = document.createRange(); rg.selectNodeContents(md); const s = getSelection(); s.removeAllRanges(); s.addRange(rg); document.querySelector('#messages').dispatchEvent(new MouseEvent('mouseup', { bubbles: true })); return true; })()`);
      await wait(300);
      r.notAutoQuoted = await js("document.querySelector('#quoteBar').classList.contains('hidden')");
      r.quoteBtnShown = await js("!document.querySelector('.quote-pop').classList.contains('hidden')");
      r.selectionKept = await js("getSelection().toString().length > 1");
      await js("document.querySelector('.qp-quote').click(); true"); await wait(300);
      r.copyChatText = await js("chatAsText(cur).slice(0, 200)");
      r.quoteShown = await js("!document.querySelector('#quoteBar').classList.contains('hidden')");
      r.quotePreview = await js("(document.querySelector('.quote-text') || {}).textContent.slice(0, 60)");
      r.inputFocused = await js("document.activeElement === document.querySelector('#input')");
      if (process.env.CLAUDECHAT_QUOTEONLY) {
        r.copyBtn = await js("!!document.querySelector('#copyChatBtn')");
        await js("document.querySelector('#soundBtn').click(); true"); await wait(400);
        r.soundPanel = await js("!document.querySelector('.sound-panel').classList.contains('hidden')");
        await js("document.querySelector('.sound-panel').classList.add('hidden'); true");
        r.fileChip = await js("addImages([new File(['hello from the test'], 'notes.txt', { type: 'text/plain' })]).then(() => document.querySelectorAll('.attach-file').length)");
        r.filePath = await js('pendingFiles.length ? pendingFiles[0].path : ""');
        r.plusBtn = await js("!!document.querySelector('.composer-bar > #attachBtn')");
        r.asstCopy = await js("document.querySelectorAll('.pane:not(.hidden) .asst-tools .msg-copy').length");
        r.phoneCard = await js("(async () => { const qr = await new Promise(r => { const c = document.createElement('canvas'); r(''); }); cur.phoneUrl = 'https://claude.ai/code/session_01EXAMPLEdemoLink'; cur.phoneQr = 'data:image/svg+xml;utf8,' + encodeURIComponent(\"<svg xmlns='http://www.w3.org/2000/svg' width='200' height='200'><rect width='200' height='200' fill='white'/><rect x='20' y='20' width='50' height='50'/><rect x='130' y='20' width='50' height='50'/><rect x='20' y='130' width='50' height='50'/></svg>\"); document.querySelector('.phone-overlay').style.animation = 'none'; phoneCard(cur, 'ready'); return !document.querySelector('.phone-overlay').classList.contains('hidden'); })()");
        r.userCopy = await js("document.querySelectorAll('.pane:not(.hidden) .msg.user .msg-copy').length");
        r.copyText = await js("(() => { const m = [...document.querySelectorAll('.pane:not(.hidden) .msg.assistant')].pop(); m.classList.add('force-hover'); return [...m.querySelectorAll('.body > .md')].map(x => x.dataset.raw || '').join(' ').slice(0, 80); })()");
        r.phoneEnd = await js("(() => { const o = document.querySelector('.phone-overlay'); const c = getComputedStyle(o); const r = o.getBoundingClientRect(); return [o.className, c.display, c.zIndex, Math.round(r.width), Math.round(r.height), o.childElementCount].join('|'); })()");
        for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { await wait(1000); } }
        fs.writeFileSync(SELFTEST + '.json', JSON.stringify(r));
        return app.quit();
      }
      // 2) new tab, slow task, then queue a message with Enter
      await js("document.querySelector('#newTabBtn').click(); true"); await wait(400);
      await js("document.querySelector('#model').value = 'claude-haiku-5-5'; document.querySelector('#effort').value = 'low'; true");
      await typeIn('Reply to the quote with one short sentence, then run this exact PowerShell command: Start-Sleep -Seconds 10 ; then reply with one short sentence.');
      await enter(); await wait(500);
      r.firstBubbleHasQuote = await js("!!document.querySelector('.pane:not(.hidden) .bubble-quote')");
      r.quoteClearedAfterSend = await js("document.querySelector('#quoteBar').classList.contains('hidden')");
      await wait(4000);
      r.busyNow = await busy();
      r.stopShownSendHidden = await js("!document.querySelector('#stopBtn').classList.contains('hidden') && document.querySelector('#sendBtn').classList.contains('hidden')");
      await typeIn('Reply with exactly: QUEUED-OK'); await enter(); await wait(500);
      r.queuedWaiting = await js("!!document.querySelector('.queue-bar .qbtn.primary')");
      r.queueLabel = await js("(document.querySelector('.queue-bar .queued') || {}).textContent");
      r.finishedFirst = await waitIdle(90);
      // the queued one should have gone out by itself; wait for its reply
      await wait(1500); r.autoSentBusyOrDone = true; r.finishedQueued = await waitIdle(60);
      r.sawQueuedOk = /QUEUED-OK/.test(await js("document.querySelector('.pane:not(.hidden)').innerText"));
      // 3) Send now during a task
      await typeIn('Run this exact PowerShell command: Start-Sleep -Seconds 10 ; then reply with one short sentence.'); await enter(); await wait(5000);
      await typeIn('Also put the word NOW-OK at the end of your final reply.'); await enter(); await wait(500);
      await js("document.querySelector('.queue-bar .qbtn.primary').click(); true"); await wait(500);
      r.sentNowLabel = await js("(document.querySelector('.queued.sent') || {}).textContent");
      r.finishedNow = await waitIdle(90);
      const txt = await js("document.querySelector('.pane:not(.hidden)').innerText");
      r.sawNowOk = /NOW-OK/.test(txt); r.tail = txt.slice(-300);
      r.errors = await js("[...document.querySelectorAll('.error')].map(e => e.textContent)");
      r.sessionId = await js('cur.sessionId');
      for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { await wait(1000); } }
      fs.writeFileSync(SELFTEST + '.json', JSON.stringify(r));
      return app.quit();
    }
    if (process.env.CLAUDECHAT_SLASHTEST) {
      const js = (code) => win.webContents.executeJavaScript(code);
      const r = {};
      await wait(2500);
      const typeIn = (v) => js(`(() => { const i = document.querySelector('#input'); i.value = ${JSON.stringify(v)}; i.dispatchEvent(new Event('input')); return true; })()`);
      await typeIn('/'); await wait(200);
      r.slashOpen = await js("!document.querySelector('#slashPop').classList.contains('hidden')");
      r.slashCount = await js("document.querySelectorAll('.pop-item').length");
      await typeIn('/comp'); await wait(200);
      r.compFirst = await js("(document.querySelector('.pop-item .pop-cmd') || {}).textContent");
      await typeIn('/remote'); await wait(200);
      r.remoteFirst = await js("(document.querySelector('.pop-item .pop-cmd') || {}).textContent");
      r.remoteDesc = await js("(document.querySelector('.pop-item .pop-desc') || {}).textContent");
      await js("document.querySelector('#input').dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); true"); await wait(100);
      r.closedOnEsc = await js("document.querySelector('#slashPop').classList.contains('hidden')");
      // send while busy (cheap model)
      await js("document.querySelector('#model').value = 'claude-haiku-5-5'; document.querySelector('#effort').value = 'low'; true");
      await typeIn('Run this exact PowerShell command: Start-Sleep -Seconds 12 ; after it finishes, reply with one short sentence.');
      await js("document.querySelector('#sendBtn').click(); true");
      await wait(6000);
      r.busyBeforeSecond = await js('cur.busy');
      await typeIn('Also: end your final reply with the word BANANA.');
      r.sendEnabledWhileBusy = await js("!document.querySelector('#sendBtn').disabled && !document.querySelector('#sendBtn').classList.contains('hidden')");
      await js("document.querySelector('#sendBtn').click(); true");
      for (let i = 0; i < 120; i++) { await wait(1000); if (!(await js('cur.busy')) && i > 5) { await wait(3000); if (!(await js('cur.busy'))) break; } }
      r.userBubbles = await js("document.querySelectorAll('.pane:not(.hidden) .msg.user').length");
      r.queuedLabel = await js("!!document.querySelector('.pane:not(.hidden) .queued')");
      r.text = await js("document.querySelector('.pane:not(.hidden)').innerText.slice(-500)");
      r.sawBanana = /banana/i.test(r.text);
      r.sessionId = await js('cur.sessionId');
      r.errors = await js("[...document.querySelectorAll('.error')].map(e => e.textContent)");
      for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { await wait(1000); } }
      fs.writeFileSync(SELFTEST + '.json', JSON.stringify(r));
      return app.quit();
    }
    if (process.env.CLAUDECHAT_TABTEST) {
      const js = (w, code) => w.webContents.executeJavaScript(code);
      const report = {};
      await wait(2500);
      await js(win, "document.querySelectorAll('.item')[0].click(); true"); await wait(2500);
      await js(win, "document.querySelector('#newTabBtn').click(); true"); await wait(500);
      await js(win, "document.querySelectorAll('.item')[1].click(); true"); await wait(3000);
      report.step1_tabsInWindow = await js(win, 'tabs.length');
      report.step1_titles = await js(win, 'tabs.map(t => t.title)');
      await js(win, 'window.claude.detachTab(desc(tabs[1])); true'); await wait(4000);
      const all = () => BrowserWindow.getAllWindows().filter(w => !w.isDestroyed());
      report.step2_windows = all().length;
      report.step2_tabsPerWindow = await Promise.all(all().map(w => js(w, 'tabs.length')));
      const other = all().find(w => w !== win);
      if (other) report.step2_movedTabHasMessages = await js(other, 'tabs[0].pane.childElementCount > 0');
      await js(win, 'window.claude.mergeWindows(); true'); await wait(3000);
      report.step3_windows = all().length;
      report.step3_tabsInWindow = await js(win, 'tabs.length');
      report.step3_titles = await js(win, 'tabs.map(t => t.title)');
      await js(win, "document.querySelector('#newTabBtn').click(); true"); await wait(300);
      report.step4_afterNewTab = await js(win, 'tabs.length');
      await js(win, "document.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', ctrlKey: true })); true"); await wait(300);
      report.step4_afterCtrlW = await js(win, 'tabs.length');
      await js(win, 'activate(tabs[0]); true'); await wait(800);
      for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { await wait(1000); } }
      fs.writeFileSync(SELFTEST + '.json', JSON.stringify(report));
      return app.quit();
    }
    if (process.env.CLAUDECHAT_OPENFIRST) {
      await wait(1500);
      await win.webContents.executeJavaScript(`(() => { const all = [...document.querySelectorAll('.item')]; (all.find(i => i.textContent.includes(${JSON.stringify(process.env.CLAUDECHAT_OPENFIRST)})) || all[0]).click(); return true; })()`);
      await wait(5000);
      for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { win.setPosition(0, 0); win.showInactive(); await wait(1000); } }
      fs.writeFileSync(SELFTEST + '.json', await win.webContents.executeJavaScript(`JSON.stringify({ users: document.querySelectorAll('.msg.user').length, tools: document.querySelectorAll('.tool').length, blocks: document.querySelectorAll('.md').length })`));
      return app.quit();
    }
    await win.webContents.executeJavaScript(`document.querySelector('#model').value = ${JSON.stringify(process.env.CLAUDECHAT_MODEL || '')}; document.querySelector('#effort').value = ${JSON.stringify(process.env.CLAUDECHAT_EFFORT || '')}; true`);
    await win.webContents.executeJavaScript(`document.querySelector('#input').value = ${JSON.stringify(process.env.CLAUDECHAT_PROMPT || 'Run the shell command `echo hello from claude chat` and then reply with a short markdown list of 2 fun facts.')}; document.querySelector('#input').dispatchEvent(new Event('input')); document.querySelector('#sendBtn').click(); true`);
    for (let i = 0; i < 180; i++) {
      await wait(1000);
      const busy = await win.webContents.executeJavaScript(`!document.querySelector('#stopBtn').classList.contains('hidden')`);
      if (!busy && i > 3) break;
    }
    await wait(800);
    for (let i = 0; i < 5; i++) { try { fs.writeFileSync(SELFTEST, (await win.webContents.capturePage()).toPNG()); break; } catch (_) { win.setPosition(0, 0); win.showInactive(); await wait(1000); } }
    const summary = await win.webContents.executeJavaScript(`JSON.stringify({ users: document.querySelectorAll('.msg.user').length, assistants: document.querySelectorAll('.msg.assistant').length, tools: document.querySelectorAll('.tool.done').length, errors: [...document.querySelectorAll('.error')].map(e => e.textContent), sidebarItems: document.querySelectorAll('.item').length, liveModel: document.querySelector('#liveModel').textContent, effort: document.querySelector('#effort').value, status: document.querySelector('#status').textContent, text: document.querySelector('#messages').innerText.slice(0, 600) })`);
    fs.writeFileSync(SELFTEST + '.json', summary);
    app.quit();
  });
}

if (SELFTEST) app.setPath('userData', path.join(os.tmpdir(), 'claude-code-app-selftest'));   // keep test data apart from the real window
if (!SELFTEST && !app.requestSingleInstanceLock()) app.quit();   // the off-screen test may run next to an open window
else {
  app.on('second-instance', () => createWindow({}));   // opening the app again = a new window
  app.whenReady().then(() => { Menu.setApplicationMenu(null); createWindow(); });
  app.on('window-all-closed', () => { for (const e of chats.values()) killTree(e.proc.pid); app.quit(); });
}

// ---------- embedded real terminal: xterm <-> node-pty running the real claude CLI ----------
let _pty = null;
function ptyMod() { if (_pty === null) { try { _pty = require('node-pty'); } catch (e) { _pty = false; console.error('node-pty load failed', e); } } return _pty; }
const terms = new Map();   // id -> pty process
ipcMain.handle('term:start', (e, { cwd, resume, cols, rows } = {}) => {
  const pm = ptyMod();
  if (!pm) return { ok: false, error: 'terminal engine missing' };
  if (!CLAUDE) return { ok: false, error: 'Claude Code not found' };
  const workDir = cwd && fs.existsSync(cwd) ? cwd : HOME;
  const args = ['--settings', settingsArg(), '--dangerously-skip-permissions'];
  if (resume && UUID.test(resume)) args.push('--resume', resume);
  const env = cleanEnv();   // fresh top-level session: drop any inherited child-session markers
  for (const k of Object.keys(env)) if (/^CLAUDE_CODE_.*(SESSION|CHILD|PARENT|BRIDGE|SSE|ENTRYPOINT)/i.test(k)) delete env[k];
  let p;
  try { p = pm.spawn(CLAUDE, args, { name: 'xterm-256color', cols: cols || 120, rows: rows || 30, cwd: workDir, env }); }
  catch (err) { return { ok: false, error: String(err.message || err) }; }
  const id = String(p.pid);
  terms.set(id, p);
  const wc = e.sender;
  p.onData(d => { if (!wc.isDestroyed()) wc.send('term:data', { id, data: d }); });
  p.onExit(({ exitCode }) => { terms.delete(id); if (!wc.isDestroyed()) wc.send('term:exit', { id, code: exitCode }); });
  return { ok: true, id };
});
ipcMain.on('term:write', (_e, { id, data }) => { const p = terms.get(id); if (p) try { p.write(data); } catch (_) {} });
ipcMain.on('term:resize', (_e, { id, cols, rows }) => { const p = terms.get(id); if (p) try { p.resize(cols, rows); } catch (_) {} });
ipcMain.handle('term:kill', (_e, { id }) => { const p = terms.get(id); if (p) { try { p.kill(); } catch (_) {} terms.delete(id); } return { ok: true }; });

// ---------- live voice typing: voice/voice_server.py (faster-whisper on GPU, streams words) ----------
let voiceProc = null, voiceOwner = null, voiceReady = false, voiceWantStart = false;
function pythonExe() {
  try {
    const list = execFileSync('where.exe', ['python'], { encoding: 'utf8', windowsHide: true })
      .split(/\r?\n/).map(s => s.trim()).filter(s => s && !/WindowsApps/i.test(s));
    if (list[0]) return list[0];
  } catch (_) {}
  return 'python';
}
const voiceSend = (o) => { try { if (voiceProc && voiceProc.stdin.writable) voiceProc.stdin.write(JSON.stringify(o) + '\n'); } catch (_) {} };
const voiceEmit = (o) => { if (voiceOwner && !voiceOwner.isDestroyed()) voiceOwner.send('voice:event', o); };
ipcMain.handle('voice:start', (e) => {
  voiceOwner = e.sender; voiceWantStart = true;
  if (voiceProc) { if (voiceReady) { voiceWantStart = false; voiceSend({ cmd: 'start' }); } return { ok: true }; }
  const script = path.join(__dirname, 'voice', 'voice_server.py');
  if (!fs.existsSync(script)) return { ok: false, error: 'voice engine missing' };
  voiceReady = false;
  try { voiceProc = spawn(pythonExe(), ['-u', script, ...(process.env.VOICE_TEST_FILE ? ['--file', process.env.VOICE_TEST_FILE] : [])], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); }
  catch (err) { voiceProc = null; return { ok: false, error: 'Python not found (' + err.message + ')' }; }
  voiceProc.stderr.on('data', () => {});
  readline.createInterface({ input: voiceProc.stdout }).on('line', (l) => {
    let o; try { o = JSON.parse(l); } catch (_) { return; }
    if (o.type === 'ready') { voiceReady = true; if (voiceWantStart) { voiceWantStart = false; voiceSend({ cmd: 'start' }); } }
    voiceEmit(o);
  });
  voiceProc.on('exit', (code) => { voiceProc = null; voiceReady = false; voiceEmit({ type: 'exit', code }); });
  voiceProc.on('error', (err) => { voiceProc = null; voiceEmit({ type: 'error', msg: 'Python not found: ' + err.message }); });
  return { ok: true, loading: true };
});
ipcMain.handle('voice:stop', () => {
  if (voiceWantStart && !voiceReady) { voiceWantStart = false; voiceEmit({ type: 'stopped' }); return { ok: true }; }
  voiceSend({ cmd: 'stop' }); return { ok: true };
});
app.on('before-quit', () => { if (voiceProc) { voiceSend({ cmd: 'quit' }); try { voiceProc.kill(); } catch (_) {} } });
