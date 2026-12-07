'use strict';
const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

const ui = {
  history: $('#history'), messages: $('#messages'), scroller: $('#scroller'), empty: $('#empty'),
  input: $('#input'), send: $('#sendBtn'), stop: $('#stopBtn'), model: $('#model'), effort: $('#effort'),
  search: $('#search'), status: $('#status'), terminal: $('#terminalBtn'), liveModel: $('#liveModel'),
};

// "claude-opus-5-5" -> "Opus 5.5", "claude-haiku-4-5-20251001" -> "Haiku 4.5"
function prettyModel(id) {
  if (!id) return '';
  const parts = String(id).replace(/^claude-/, '').split('-').filter(p => !/^\d{8}$/.test(p));
  const name = parts.shift() || '';
  return (name.charAt(0).toUpperCase() + name.slice(1) + ' ' + parts.join('.')).trim();
}
function showLiveModel(id) {
  ui.liveModel.innerHTML = '';
  if (!id) return;
  ui.liveModel.append(document.createTextNode('Answering: '));
  const b = document.createElement('b'); b.textContent = prettyModel(id); ui.liveModel.append(b);
}

// remember the chosen model + effort between launches
const store = { get(k) { try { return localStorage.getItem(k) || ''; } catch (_) { return ''; } }, set(k, v) { try { localStorage.setItem(k, v); } catch (_) {} } };
// Each model's own default effort (Claude Opus 5.5 and Haiku 5.5 default to Medium, the rest to High).
const DEFAULT_EFFORT = { '': 'Medium', 'claude-opus-5-5': 'Medium', 'claude-haiku-5-5': 'Medium' };
const NO_EFFORT = new Set(['claude-haiku-4-5']);
function syncEffort() {
  const m = ui.model.value;
  const noEffort = NO_EFFORT.has(m);
  ui.effort.disabled = noEffort;
  if (noEffort) ui.effort.value = '';
  $('#effortDefault').textContent = noEffort ? 'Not available for this model' : `Default (${DEFAULT_EFFORT[m] || 'High'} for this model)`;
}
// carry over older saved picks ("opus", "sonnet"...) to the full model IDs
const ALIAS = { opus: 'claude-opus-5-5', sonnet: 'claude-sonnet-5-5', haiku: 'claude-haiku-5-5', fable: 'claude-fable-5-2' };
const savedModel = ALIAS[store.get('model')] || store.get('model');
ui.model.value = [...ui.model.options].some(o => o.value === savedModel) ? savedModel : '';
ui.effort.value = store.get('effort');
syncEffort();
ui.model.onchange = () => { store.set('model', ui.model.value); syncEffort(); store.set('effort', ui.effort.value); };
ui.effort.onchange = () => store.set('effort', ui.effort.value);

marked.setOptions({ gfm: true, breaks: false });
const md = (text) => {
  const html = DOMPurify.sanitize(marked.parse(text || ''), { ADD_ATTR: ['target'] });
  const box = el('div', 'md'); box.innerHTML = html; box.dataset.raw = text || '';
  box.querySelectorAll('a').forEach(a => {
    a.rel = 'noreferrer';
    a.addEventListener('click', (e) => { e.preventDefault(); const h = a.getAttribute('href') || ''; if (/^https?:\/\//i.test(h)) window.claude.openExternal(h); });
  });
  box.querySelectorAll('pre').forEach(pre => {
    const code = pre.querySelector('code'); if (!code) return;
    const lang = (code.className.match(/language-([\w-]+)/) || [])[1] || 'code';
    const bar = el('div', 'bar'); bar.append(el('span', null, lang));
    const btn = el('button', null, 'Copy');
    btn.onclick = () => { navigator.clipboard.writeText(code.textContent); btn.textContent = 'Copied'; setTimeout(() => btn.textContent = 'Copy', 1200); };
    bar.append(btn); pre.prepend(bar);
  });
  return box;
};

// ---------- tabs: every tab is its own Claude Code chat; tabs can move between windows ----------
let sessions = [];
let myWc = null;
const tabs = [];
let cur = null;
const TAB_MIME = 'application/x-claude-code-tab';
const tabBar = $('#tabs');

function makeTab(d = {}) {
  const T = {
    key: d.key || ('new-' + Date.now() + '-' + Math.random().toString(36).slice(2, 7)),
    sessionId: d.sessionId || null, file: d.file || null, cwd: d.cwd || null,
    title: d.title || '', busy: !!d.busy, liveModel: d.liveModel || '',
    pane: el('div', 'pane hidden'), view: null, scroll: null,
  };
  ui.messages.append(T.pane);
  tabs.push(T);
  return T;
}
const desc = (T) => ({ key: T.key, sessionId: T.sessionId, file: T.file, cwd: T.cwd, title: T.title, busy: T.busy, liveModel: T.liveModel });
const findTab = (key) => tabs.find(t => t.key === key);
const isEmpty = (T) => !T.pane.childElementCount;
function changed() { window.claude.reportTabs(tabs.map(desc)); renderTabs(); renderSidebar(); }

function activate(T) {
  if (!T) return;
  if (cur && cur !== T) { cur.scroll = ui.scroller.scrollTop; cur.pane.classList.add('hidden'); }
  cur = T;
  T.pane.classList.remove('hidden');
  setFresh(isEmpty(T));
  showLiveModel(T.liveModel);
  syncBusyUI();
  document.title = (T.title || 'New chat') + ' - Claude Code';
  changed();
  requestAnimationFrame(() => { ui.scroller.scrollTop = T.scroll == null ? ui.scroller.scrollHeight : T.scroll; });
  ui.input.focus();
}

function removeTab(T, { stop } = {}) {
  if (stop && T.busy) window.claude.stop({ key: T.key });
  else if (stop) window.claude.stop({ key: T.key });
  const i = tabs.indexOf(T); if (i < 0) return;
  tabs.splice(i, 1); T.pane.remove();
  if (cur === T) { cur = null; activate(tabs[Math.min(i, tabs.length - 1)] || makeTab()); }
  else changed();
}
function newTab() { const T = makeTab(); activate(T); return T; }

// ---------- tab bar ----------
let dragKey = null, droppedHere = false;
function renderTabs() {
  tabBar.innerHTML = '';
  for (const T of tabs) {
    const t = el('div', 'tab' + (T === cur ? ' active' : '') + (T.onPhone ? ' on-phone' : ''));
    t.draggable = true; t.dataset.key = T.key;
    t.title = (T.title || 'New chat') + (T.busy ? '\n(working...)' : '');
    if (T.busy) t.append(el('span', 'busy'));
    t.append(el('span', 't', T.title || 'New chat'));
    const x = el('button', 'x', '×'); x.title = 'Close tab (Ctrl+W)';
    x.onclick = (e) => { e.stopPropagation(); closeTab(T); };
    t.append(x);
    t.onclick = () => activate(T);
    t.onauxclick = (e) => { if (e.button === 1) { e.preventDefault(); closeTab(T); } };
    t.oncontextmenu = (e) => { e.preventDefault(); window.claude.tabMenu(T.key); };
    t.addEventListener('dragstart', (e) => {
      dragKey = T.key; droppedHere = false; t.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData(TAB_MIME, T.key); e.dataTransfer.setData('text/plain', T.title || 'Claude Code');
    });
    t.addEventListener('dragend', async () => {
      t.classList.remove('dragging');
      const key = dragKey; dragKey = null;
      if (droppedHere || !key) return;
      const D = findTab(key); if (!D) return;
      await window.claude.tabDragEnd(desc(D));   // over another window -> move there; outside -> new window
    });
    tabBar.append(t);
  }
}
const isTabDrag = (e) => [...(e.dataTransfer && e.dataTransfer.types || [])].includes(TAB_MIME);
function clearDropMarks() { tabBar.querySelectorAll('.drop-before,.drop-after').forEach(n => n.classList.remove('drop-before', 'drop-after')); }
tabBar.addEventListener('dragover', (e) => {
  if (!isTabDrag(e)) return;
  e.preventDefault(); e.dataTransfer.dropEffect = 'move';
  clearDropMarks();
  const over = e.target.closest('.tab'); if (!over || !dragKey) return;
  const r = over.getBoundingClientRect();
  over.classList.add(e.clientX < r.left + r.width / 2 ? 'drop-before' : 'drop-after');
});
tabBar.addEventListener('dragleave', clearDropMarks);
tabBar.addEventListener('drop', (e) => {
  clearDropMarks();
  if (!isTabDrag(e) || !dragKey) return;     // a tab from another window: its own window hands it over
  e.preventDefault(); droppedHere = true;
  const D = findTab(dragKey); const over = e.target.closest('.tab');
  if (!D || !over || over.dataset.key === D.key) return;
  const r = over.getBoundingClientRect(); const after = e.clientX >= r.left + r.width / 2;
  tabs.splice(tabs.indexOf(D), 1);
  let i = tabs.findIndex(x => x.key === over.dataset.key); if (after) i++;
  tabs.splice(i, 0, D);
  changed();
});
tabBar.addEventListener('contextmenu', (e) => { if (!e.target.closest('.tab')) { e.preventDefault(); window.claude.tabMenu(null); } });
$('.drag-space').addEventListener('dblclick', () => newTab());
$('#newTabBtn').onclick = () => newTab();

function closeTab(T) { removeTab(T, { stop: true }); }

window.claude.onTabsCommand(({ cmd, key }) => {
  const T = key && findTab(key);
  if (cmd === 'new') newTab();
  else if (cmd === 'close' && T) closeTab(T);
  else if (cmd === 'closeOthers' && T) { for (const o of tabs.slice()) if (o !== T) removeTab(o, { stop: true }); activate(T); }
  else if (cmd === 'detach' && T) { if (tabs.length === 1 && isEmpty(T)) return; window.claude.detachTab(desc(T)); }
  else if (cmd === 'activate' && T) activate(T);
});
// tabs handed to this window (dragged in, merged, or a new window opened with them)
async function adoptTabs(list, activateLast) {
  let last = null;
  for (const d of list) {
    if (findTab(d.key)) continue;
    const T = makeTab(d); last = T;
    if (T.sessionId) { await loadHistory(T); reattachPhone(T); }
    if (T.busy) { T.view = newTurnView(T); }
  }
  // a window that only had an empty starter tab gives it up for the incoming ones
  const blank = tabs.find(t => t !== last && isEmpty(t) && !t.busy && !t.sessionId);
  if (blank && last && tabs.length > 1) { tabs.splice(tabs.indexOf(blank), 1); blank.pane.remove(); if (cur === blank) cur = null; }
  if (last && (activateLast || !cur)) activate(last); else changed();
}
window.claude.onTabsAdd(({ tabs: list, activate: act }) => adoptTabs(list || [], act));
window.claude.onTabsRemove(({ keys }) => { for (const k of keys || []) { const T = findTab(k); if (T) removeTab(T, { stop: false }); } });

// ---------- sidebar ----------
async function refreshSessions() { sessions = await window.claude.listSessions(); renderSidebar(); }
function bucket(ms) {
  const d = new Date(ms), now = new Date(); const day = 864e5;
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  if (ms >= start) return 'Today';
  if (ms >= start - day) return 'Yesterday';
  if (ms >= start - 7 * day) return 'Previous 7 days';
  if (ms >= start - 30 * day) return 'Previous 30 days';
  return d.toLocaleString(undefined, { month: 'long', year: 'numeric' });
}
function renderSidebar() {
  const q = ui.search.value.trim().toLowerCase();
  ui.history.innerHTML = '';
  let last = '';
  const busyIds = new Set(tabs.filter(t => t.busy && t.sessionId).map(t => t.sessionId));
  const openIds = new Set(tabs.filter(t => t.sessionId).map(t => t.sessionId));
  for (const s of sessions) {
    if (q && !s.title.toLowerCase().includes(q)) continue;
    const b = bucket(s.mtime);
    if (b !== last) { ui.history.append(el('div', 'group', b)); last = b; }
    const item = el('button', 'item' + (cur && s.id === cur.sessionId ? ' active' : ''));
    if (busyIds.has(s.id)) item.append(el('span', 'dot'));
    item.append(document.createTextNode(s.title));
    item.title = s.title + (s.cwd ? '\n' + s.cwd : '') + (openIds.has(s.id) ? '\n(open in a tab)' : '');
    item.onclick = () => openSession(s);
    ui.history.append(item);
  }
}
ui.search.oninput = renderSidebar;

// ---------- message rendering (always into the tab's own pane) ----------
function setFresh(on) { document.body.classList.toggle('fresh', on); ui.empty.classList.toggle('hidden', !on); }
const nearBottom = () => ui.scroller.scrollHeight - ui.scroller.scrollTop - ui.scroller.clientHeight < 160;
const toBottom = (T, force) => { if (T === cur && (force || nearBottom())) ui.scroller.scrollTop = ui.scroller.scrollHeight; };

// small "Copy" button used under every message
function copyTool(getText) {
  const b = el('button', 'msg-tool msg-copy', 'Copy'); b.title = 'Copy this message';
  b.onclick = async (e) => { e.stopPropagation(); try { await navigator.clipboard.writeText(getText() || ''); b.textContent = 'Copied'; } catch (_) { b.textContent = 'Copy failed'; } setTimeout(() => b.textContent = 'Copy', 1200); };
  return b;
}
function userBubble(T, text, quote, full) {
  const m = el('div', 'msg user'); const b = el('div', 'bubble');
  if (quote) b.append(el('div', 'bubble-quote', quote));
  b.append(document.createTextNode(text)); m.append(b);
  m.dataset.full = full || (quote ? quote.split('\n').map(l => '> ' + l).join('\n') + '\n\n' + text : text);
  m.dataset.text = text; if (quote) m.dataset.quote = quote;
  const tools = el('div', 'msg-tools'); const ed = el('button', 'msg-tool', 'Edit'); ed.title = 'Edit this message and resend it';
  ed.onclick = () => startEdit(T, m); tools.append(copyTool(() => m.dataset.full || m.dataset.text), ed); m.append(tools);
  T.pane.append(m); return m;
}
function assistantShell(T) {
  const m = el('div', 'msg assistant');
  const av = el('div', 'avatar'); const img = el('img'); img.src = '../assets/clawd.png'; av.append(img);
  const body = el('div', 'body'); m.append(av, body); T.pane.append(m);
  const tools = el('div', 'msg-tools asst-tools');
  tools.append(copyTool(() => [...body.querySelectorAll(':scope > .md')].map(x => (x.dataset.raw || x.innerText).trim()).filter(Boolean).join('\n\n')));
  m.append(tools);
  return body;
}
function toolLabel(name, input) {
  input = input || {};
  const pick = input.command || input.file_path || input.path || input.pattern || input.url || input.query || input.description || input.prompt || '';
  const verb = { Bash: 'Ran', PowerShell: 'Ran', Read: 'Read', Edit: 'Edited', Write: 'Wrote', Grep: 'Searched', Glob: 'Found files',
    WebFetch: 'Opened', WebSearch: 'Searched the web', Agent: 'Agent', Task: 'Agent' }[name] || name;
  const short = String(pick).replace(/\s+/g, ' ').slice(0, 110);
  return short ? `${verb} · ${short}` : verb;
}
function toolCard(parent, name, input) {
  const d = el('details', 'tool');
  const sum = el('summary'); const chev = el('span', 'chev', '›'); const st = el('span', 'state'); const lab = el('span', 'label', toolLabel(name, input));
  sum.append(chev, st, lab); d.append(sum);
  const det = el('div', 'detail'); d.append(det);
  parent.append(d);
  const card = {
    el: d, name, input,
    setInput(inp) { card.input = inp; lab.textContent = toolLabel(name, inp); },
    setResult(text, isError) {
      d.classList.add(isError ? 'err' : 'done');
      det.innerHTML = '';
      det.append(el('div', 'cap', 'Input'), el('pre', null, typeof card.input === 'string' ? card.input : JSON.stringify(card.input, null, 2)));
      const t = String(text == null ? '' : text);
      det.append(el('div', 'cap', isError ? 'Error' : 'Output'), el('pre', null, t.length > 6000 ? t.slice(0, 6000) + '\n… (' + (t.length - 6000) + ' more characters)' : (t || '(no output)')));
    },
  };
  det.append(el('div', 'cap', 'Running…'));
  return card;
}
function thinkingRow() { const t = el('div', 'thinking'); const dots = el('span', 'dots'); dots.innerHTML = '<span></span><span></span><span></span>'; t.append(dots, el('span', null, 'Thinking')); return t; }

function newTurnView(T, inherit) {
  const body = assistantShell(T);
  const v = { T, body, textBuf: '', textEl: null, tools: inherit ? inherit.tools : new Map(), inputBufs: new Map(), blockKind: new Map(), pending: false, think: thinkingRow() };
  body.append(v.think);
  return v;
}
function flushText(v) { if (!v.textEl) return; const fresh = md(v.textBuf); v.textEl.replaceWith(fresh); v.textEl = fresh; v.pending = false; }
function scheduleText(v) { if (v.pending) return; v.pending = true; requestAnimationFrame(() => { flushText(v); toBottom(v.T); }); }
function showThinking(v, on) { if (on) v.body.append(v.think); else v.think.remove(); }

function handleEvent(v, ev) {
  if (ev.parent_tool_use_id) return;
  if (ev.type === 'stream_event') {
    const e = ev.event;
    if (e.type === 'content_block_start') {
      const b = e.content_block; v.blockKind.set(e.index, b.type);
      if (b.type === 'text') { showThinking(v, false); v.textBuf = ''; v.textEl = el('div', 'md'); v.body.append(v.textEl); }
      else if (b.type === 'tool_use') { showThinking(v, false); const c = toolCard(v.body, b.name, b.input); v.tools.set(b.id, c); v.inputBufs.set(e.index, { id: b.id, buf: '' }); }
      else if (b.type === 'thinking') { showThinking(v, true); }
    } else if (e.type === 'content_block_delta') {
      const d = e.delta;
      if (d.type === 'text_delta') { v.textBuf += d.text; scheduleText(v); }
      else if (d.type === 'input_json_delta') { const ib = v.inputBufs.get(e.index); if (ib) ib.buf += d.partial_json; }
    } else if (e.type === 'content_block_stop') {
      const ib = v.inputBufs.get(e.index);
      if (ib) { try { v.tools.get(ib.id).setInput(JSON.parse(ib.buf || '{}')); } catch (_) {} v.inputBufs.delete(e.index); showThinking(v, true); }
      if (v.blockKind.get(e.index) === 'text') { flushText(v); v.textEl = null; }
    }
  } else if (ev.type === 'assistant') {
    for (const b of ev.message.content || []) {
      if (b.type === 'tool_use') {
        if (!v.tools.has(b.id)) { showThinking(v, false); v.tools.set(b.id, toolCard(v.body, b.name, b.input)); }
        else v.tools.get(b.id).setInput(b.input);
      }
    }
  } else if (ev.type === 'user') {
    for (const b of (ev.message && ev.message.content) || []) {
      if (b.type === 'tool_result' && v.tools.has(b.tool_use_id)) {
        const txt = typeof b.content === 'string' ? b.content : (b.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n');
        v.tools.get(b.tool_use_id).setResult(txt, b.is_error);
      }
    }
  } else if (ev.type === 'result') {
    showThinking(v, false); flushText(v);
    if (ev.is_error || (ev.subtype && ev.subtype !== 'success')) v.body.append(el('div', 'error', ev.result || ('Claude stopped: ' + ev.subtype)));
    return 'done';
  }
  toBottom(v.T);
}

// ---------- chat actions ----------
function syncBusyUI() {
  const busy = !!(cur && cur.busy);
  ui.stop.classList.toggle('hidden', !busy);
  ui.send.classList.toggle('hidden', busy);
  ui.send.disabled = !ui.input.value.trim() && !pendingImages.length && !pendingFiles.length;
  ui.input.placeholder = busy ? 'Claude is working - press Enter to queue a message (it sends when Claude finishes)' : 'Message Claude Code  ( / for commands )';
}
function setTabBusy(T, on) { if (on && !T.busy) T.turnStart = Date.now(); T.busy = on; if (T === cur) syncBusyUI(); changed(); }

async function sendMessage() {
  const T = cur; let text = ui.input.value.trim();
  if (!T || (!text && !pendingImages.length && !pendingFiles.length)) return;
  const rn = /^\/rename\s+(.+)$/i.exec(text);
  if (rn) { ui.input.value = ''; autosize(); hidePop(); return renameChat(T, rn[1]); }
  if (T.onPhone) await takeBackFromPhone(T);
  hidePop();
  const cm = /^\/([\w:.-]+)\s*$/.exec(text);
  if (cm && APP_CMDS[cm[1]]) { ui.input.value = ''; autosize(); return APP_CMDS[cm[1]].run(); }
  if (cm && TERMINAL_ONLY.has(cm[1])) {
    ui.input.value = ''; autosize(); setFresh(false);
    T.pane.append(el('div', 'note', '/' + cm[1] + ' only works in the terminal version. Use "Open in terminal + phone" at the top to continue this chat in a terminal.'));
    return toBottom(T, true);
  }
  ui.input.value = ''; autosize();
  setFresh(false);
  const q = takeQuote(); const imgs = takeImages();
  if (!text) text = imgs.files.length ? 'See the attached file(s).' : 'See the attached image.';
  const full = q ? q.split('\n').map(l => '> ' + l).join('\n') + '\n\n' + text : text;
  if (T.busy) return enqueue(T, full, q, text, imgs);
  return sendNow(T, full, addThumbs(userBubble(T, text, q, full), imgs), imgs);
}

// a normal send: starts a new reply from Claude
async function sendNow(T, full, bubble, imgs) {
  T.view = newTurnView(T);
  if (!T.title) { T.title = full.replace(/^(> .*\n)+\n?/, '').replace(/\s+/g, ' ').slice(0, 60); if (T === cur) document.title = T.title + ' - Claude Code'; }
  setTabBusy(T, true); toBottom(T, true);
  const r = await window.claude.send({ key: T.key, text: full, sessionId: T.sessionId, cwd: T.cwd, model: ui.model.value, effort: ui.effort.value, images: imgs || [], files: (imgs && imgs.files) || [] });
  if (!r.ok) { showThinking(T.view, false); T.view.body.append(el('div', 'error', r.error)); setTabBusy(T, false); }
}

// while Claude works: the message waits, with "Send now" (deliver mid-task) and "Cancel" right under it
function enqueue(T, full, quote, text, imgs) {
  T.queue = T.queue || [];
  const b = addThumbs(userBubble(T, text, quote, full), imgs); b.classList.add('waiting');
  const bar = el('div', 'queue-bar');
  const label = el('span', 'queued', 'Waiting - sends when Claude finishes');
  const now = el('button', 'qbtn primary', 'Send now'); now.title = 'Give it to Claude right away - it reads it at its next step';
  const cancel = el('button', 'qbtn', 'Cancel');
  bar.append(label, now, cancel); b.append(bar);
  const item = { full, bubble: b, bar, imgs };
  T.queue.push(item);
  now.onclick = async () => {
    T.queue = T.queue.filter(x => x !== item);
    b.classList.remove('waiting');
    if (!T.busy) { bar.remove(); return sendNow(T, full, b, imgs); }
    bar.replaceWith(el('span', 'queued sent', 'Sent while Claude was working'));
    T.splitNext = true;
    const r = await window.claude.send({ key: T.key, text: full, sessionId: T.sessionId, cwd: T.cwd, model: ui.model.value, effort: ui.effort.value, images: imgs || [], files: (imgs && imgs.files) || [] });
    if (!r.ok) T.pane.append(el('div', 'error', r.error));
  };
  cancel.onclick = () => { T.queue = T.queue.filter(x => x !== item); b.remove(); };
  toBottom(T, true);
}
// when Claude finishes a reply, the next waiting message goes out by itself
function sendNextQueued(T) {
  if (!T.queue || !T.queue.length || T.busy) return;
  const item = T.queue.shift();
  item.bar.remove(); item.bubble.classList.remove('waiting');
  T.pane.append(item.bubble);          // keep it right above the new reply
  sendNow(T, item.full, item.bubble, item.imgs);
}

window.claude.onEvent(({ key, ev }) => {
  const T = findTab(key); if (!T) return;
  const m = (ev.type === 'system' && ev.subtype === 'init' && ev.model) ||
    (ev.type === 'stream_event' && !ev.parent_tool_use_id && ev.event.type === 'message_start' && ev.event.message && ev.event.message.model);
  if (m && m !== T.liveModel) { T.liveModel = m; if (T === cur) showLiveModel(m); }
  if (ev.type === 'system' && ev.subtype === 'init' && ev.session_id && T.sessionId !== ev.session_id) {
    const wasNew = !T.sessionId; T.sessionId = ev.session_id; changed(); if (wasNew) refreshSessions();
  }
  if (ev.type === 'system' && ev.subtype === 'init') { rememberSlash(ev.slash_commands, ev.terminal_slash_commands); }
  const output = ev.type === 'stream_event' || ev.type === 'assistant';
  if (output && !ev.parent_tool_use_id) {
    if (!T.busy) { setTabBusy(T, true); T.view = newTurnView(T, T.view); T.splitNext = false; }
    else if (T.splitNext && ev.type === 'stream_event' && ev.event.type === 'message_start') { if (T.view) { showThinking(T.view, false); flushText(T.view); } T.view = newTurnView(T, T.view); T.splitNext = false; }
  }
  if (!T.view) T.view = newTurnView(T);
  if (handleEvent(T.view, ev) === 'done') {
    setTabBusy(T, false);
    const more = T.queue && T.queue.length;
    if (!more) maybeDoneChime(T);
    setTimeout(() => sendNextQueued(T), 250);
  }
});

// ---------- soft "all done" chime (like a washer's finish tune, but calm and quiet) ----------
let audioCtx = null;
const TONES = {
  chime: { name: 'Chime', notes: [[523.25, 0, 0.55], [659.25, 0.16, 0.55], [783.99, 0.32, 0.6], [1046.5, 0.5, 1.1]] },
  low: { name: 'Soft & low', notes: [[392.0, 0, 0.7], [493.88, 0.2, 0.7], [587.33, 0.4, 1.2]] },
  ding: { name: 'Ding-dong', notes: [[783.99, 0, 0.7], [659.25, 0.28, 1.1]] },
};
function soundOn() { return store.get('doneSound') !== 'off'; }
function soundVolume() { const v = parseInt(store.get('doneVolume'), 10); return isNaN(v) ? 35 : Math.max(0, Math.min(100, v)); } // 0-100
function soundTone() { const t = store.get('doneTone'); return TONES[t] ? t : 'chime'; }
function playDoneChime() {
  try {
    const vol = soundVolume(); if (vol <= 0) return;
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const ctx = audioCtx; if (ctx.state === 'suspended') ctx.resume();
    const master = ctx.createGain(); master.gain.value = 0.32 * Math.pow(vol / 100, 1.6); // 35% ~= the old quiet level
    const soft = ctx.createBiquadFilter(); soft.type = 'lowpass'; soft.frequency.value = 2600; // no harsh highs
    master.connect(soft); soft.connect(ctx.destination);
    const t0 = ctx.currentTime + 0.03;
    for (const [f, at, len] of TONES[soundTone()].notes) {
      for (const [mult, amp] of [[1, 1], [2, 0.18], [3.01, 0.05]]) {   // marimba-ish: fundamental + soft overtones
        const o = ctx.createOscillator(); o.type = 'sine'; o.frequency.value = f * mult;
        const g = ctx.createGain(); const s = t0 + at;
        g.gain.setValueAtTime(0.0001, s);
        g.gain.exponentialRampToValueAtTime(amp, s + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, s + len / (mult > 1 ? 2 : 1));
        o.connect(g); g.connect(master); o.start(s); o.stop(s + len + 0.05);
      }
    }
  } catch (_) {}
}
function maybeDoneChime(T) {
  if (!soundOn()) return;
  const took = T.turnStart ? (Date.now() - T.turnStart) : 0;
  // always chime when you're not looking; when you are, skip very quick replies so it isn't constant
  if (!document.hasFocus() || T !== cur || took >= 5000) playDoneChime();
}
// sound button + small settings panel (on/off, volume slider, tone)
const soundBtn = $('#soundBtn');
function paintSoundBtn() {
  soundBtn.textContent = soundOn() ? soundVolume() + '%' : 'Muted'; soundBtn.classList.toggle('muted', !soundOn());
  soundBtn.title = 'Done-sound settings (scroll to change volume)';
}
const soundPanel = el('div', 'sound-panel hidden');
document.body.append(soundPanel);
function buildSoundPanel() {
  soundPanel.innerHTML = '';
  soundPanel.append(el('div', 'sp-title', 'Sound when Claude finishes'));
  const row = el('label', 'sp-row'); const chk = el('input'); chk.type = 'checkbox'; chk.checked = soundOn();
  chk.onchange = () => { store.set('doneSound', chk.checked ? 'on' : 'off'); paintSoundBtn(); if (chk.checked) playDoneChime(); };
  row.append(chk, el('span', null, 'Play a sound'));
  const volRow = el('div', 'sp-vol');
  const lab = el('span', 'sp-vol-num', soundVolume() + '%');
  const slider = el('input'); slider.type = 'range'; slider.min = '0'; slider.max = '100'; slider.step = '5'; slider.value = String(soundVolume());
  slider.oninput = () => { store.set('doneVolume', slider.value); lab.textContent = slider.value + '%'; paintSoundBtn(); };
  slider.onchange = () => { if (soundOn()) playDoneChime(); };   // preview when you let go
  volRow.append(el('span', 'sp-ico', ''), slider, lab);
  const tones = el('div', 'sp-tones');
  for (const [id, t] of Object.entries(TONES)) {
    const b = el('button', 'sp-tone' + (id === soundTone() ? ' on' : ''), t.name);
    b.onclick = () => { store.set('doneTone', id); buildSoundPanel(); playDoneChime(); };
    tones.append(b);
  }
  const test = el('button', 'sp-test', 'Test'); test.onclick = () => playDoneChime();
  soundPanel.append(row, volRow, tones, test);
}
soundBtn.onclick = (e) => {
  e.stopPropagation();
  if (!soundPanel.classList.contains('hidden')) { soundPanel.classList.add('hidden'); return; }
  buildSoundPanel();
  const r = soundBtn.getBoundingClientRect();
  soundPanel.style.top = (r.bottom + 6) + 'px';
  soundPanel.style.right = Math.max(8, window.innerWidth - r.right) + 'px';
  soundPanel.classList.remove('hidden');
};
// scroll wheel over the sound button or the panel: volume up/down in 5% steps, preview once you stop scrolling
let wheelPreview = null;
function onVolumeWheel(e) {
  e.preventDefault();
  const step = e.deltaY < 0 ? 5 : -5;
  const v = Math.max(0, Math.min(100, soundVolume() + step));
  store.set('doneVolume', String(v));
  if (v > 0 && !soundOn()) store.set('doneSound', 'on');   // scrolling up from mute turns it back on
  paintSoundBtn();
  const slider = soundPanel.querySelector('input[type=range]'); const num = soundPanel.querySelector('.sp-vol-num');
  if (slider) slider.value = String(v); if (num) num.textContent = v + '%';
  const chk = soundPanel.querySelector('.sp-row input'); if (chk) chk.checked = soundOn();
  clearTimeout(wheelPreview); wheelPreview = setTimeout(() => { if (soundOn()) playDoneChime(); }, 450);
}
soundBtn.addEventListener('wheel', onVolumeWheel, { passive: false });
soundPanel.addEventListener('wheel', onVolumeWheel, { passive: false });
document.addEventListener('mousedown', (e) => { if (!soundPanel.contains(e.target) && e.target !== soundBtn) soundPanel.classList.add('hidden'); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') soundPanel.classList.add('hidden'); });
paintSoundBtn();

window.claude.onExit(({ key, code, error }) => {
  const T = findTab(key); if (!T) return;
  if (T.handingOff) return;   // ended on purpose: the chat is moving to the phone session
  if (T.busy && T.view) { showThinking(T.view, false); flushText(T.view); if (code && error) T.view.body.append(el('div', 'error', error)); }
  if (T.busy) setTabBusy(T, false);
  refreshSessions();
});

ui.stop.onclick = async () => {
  const T = cur; if (!T) return;
  await window.claude.stop({ key: T.key });
  if (T.view) { showThinking(T.view, false); flushText(T.view); T.view.body.append(el('div', 'thinking', 'Stopped. Send a message to continue.')); }
  setTabBusy(T, false);
  // waiting messages stay waiting after Stop - use their "Send now" buttons, or press Enter on a new one
};

async function loadHistory(T) {
  if (!T.file && T.sessionId) T.file = await window.claude.findSession(T.sessionId);
  if (!T.file) return;
  const loaded = await window.claude.loadSession(T.file);
  const items = loaded.items || [];
  if (loaded.model && !T.liveModel) T.liveModel = loaded.model;
  T.pane.innerHTML = '';
  let body = null;
  for (const it of items) {
    if (it.role === 'user') { userBubble(T, it.text, null, it.text); body = null; }
    else {
      if (!body) body = assistantShell(T);
      if (it.role === 'assistant') body.append(md(it.text));
      else { const c = toolCard(body, it.name, it.input); if (it.result != null) c.setResult(it.result, it.isError); else c.el.classList.add('done'); }
    }
  }
  if (!items.length) T.pane.append(el('div', 'thinking', 'This chat has no messages to show yet.'));
}
// after the app restarts, a chat may still be live on the phone (its session runs on its own):
// pick that back up so the mirror and "Take it back" keep working
async function reattachPhone(T) {
  if (T.onPhone || T.phoneChecked || !T.sessionId || !window.claude.phoneStatus) return;
  T.phoneChecked = true;
  const r = await window.claude.phoneStatus({ key: T.key, sessionId: T.sessionId });
  if (!r || !r.ok) return;
  T.onPhone = true; T.phoneUrl = r.url; T.phoneQr = r.qr; changed();
  T.pane.append(el('div', 'thinking', 'This chat is live on your phone • updates as you chat there'));
  startPhoneFollow(T);
}

async function openSession(s) {
  const here = tabs.find(t => t.sessionId === s.id);
  if (here) return activate(here);
  if (await window.claude.focusSessionElsewhere(s.id)) return;      // already open in another window
  let T = cur;
  if (!T || !isEmpty(T) || T.busy || T.sessionId) T = makeTab();
  Object.assign(T, { key: s.id, sessionId: s.id, file: s.file, cwd: s.cwd, title: s.title, liveModel: '' });
  activate(T);
  await loadHistory(T);
  if (T === cur) { setFresh(false); showLiveModel(T.liveModel); toBottom(T, true); }
  reattachPhone(T);
  changed();
}

ui.terminal.onclick = async () => {
  const T = cur; if (!T) return;
  if (!T.sessionId && !T.busy && !confirm('Start a new chat in a terminal with Remote Control?')) return;
  await window.claude.openTerminal({ key: T.key, sessionId: T.sessionId, cwd: T.cwd });
  if (T.busy) setTabBusy(T, false);
};

// ---------- slash commands ----------
// Commands the app handles itself (the rest are passed to Claude Code, like in the terminal).
const APP_CMDS = {
  'remote-control': { desc: 'Get a claude.ai link + QR to continue this chat on your phone', run: () => phoneBtn.onclick() },
  'phone': { desc: 'Get a claude.ai link + QR to continue this chat on your phone', run: () => phoneBtn.onclick() },
  'rename': { desc: 'Rename this chat, here and on your phone:  /rename new name', run: () => { ui.input.value = '/rename '; autosize(); ui.input.focus(); } },
  'new': { desc: 'New tab', run: () => newTab() },
  'window': { desc: 'New window', run: () => window.claude.newWindow() },
  'merge': { desc: 'Merge all windows into this one', run: () => window.claude.mergeWindows() },
};
let TERMINAL_ONLY = new Set(['doctor', 'color', 'focus', 'reload-plugins']);
const DESCS = { compact: 'Shrink the conversation to free up context', clear: 'Clear the conversation', context: 'Show how full the context is', usage: 'Show your plan usage',
  model: 'Change the model', effort: 'Change the effort level', init: 'Create a CLAUDE.md for this folder', 'code-review': 'Review code changes', 'security-review': 'Security review of changes',
  simplify: 'Clean up changed code', recap: 'Recap this session', rename: 'Rename this chat', schedule: 'Scheduled cloud tasks', loop: 'Repeat a task on an interval', mcp: 'MCP servers',
  agents: 'Manage agents', config: 'Settings', fast: 'Toggle fast mode', goal: 'Set a goal', insights: 'Usage insights', 'update-config': 'Change Claude Code settings' };
let slashCmds = (() => { try { return JSON.parse(localStorage.getItem('slashCmds') || '[]'); } catch (_) { return []; } })();
if (!slashCmds.length) slashCmds = Object.keys(DESCS);
function rememberSlash(list, termOnly) {
  if (Array.isArray(list) && list.length) { slashCmds = list; try { localStorage.setItem('slashCmds', JSON.stringify(list)); } catch (_) {} }
  if (Array.isArray(termOnly) && termOnly.length) TERMINAL_ONLY = new Set(termOnly);
}
const pop = $('#slashPop'); let popItems = [], popSel = 0;
function hidePop() { pop.classList.add('hidden'); popItems = []; popSel = 0; }
function updatePop() {
  const m = /^\/([\w:.-]*)$/.exec(ui.input.value);
  if (!m) return hidePop();
  const q = m[1].toLowerCase();
  const all = [...new Set([...Object.keys(APP_CMDS), ...slashCmds.filter(c => !c.startsWith('__') && !c.startsWith('mcp__'))])];
  popItems = all.filter(c => c.toLowerCase().includes(q))
    .sort((a, b) => ((a.toLowerCase().startsWith(q) ? 0 : 1) - (b.toLowerCase().startsWith(q) ? 0 : 1)) || (a.includes(':') - b.includes(':')) || a.localeCompare(b))
    .slice(0, 50);
  if (!popItems.length) return hidePop();
  popSel = Math.min(popSel, popItems.length - 1);
  pop.innerHTML = '';
  pop.append(el('div', 'pop-head', 'Commands  \u00b7  \u2191\u2193 move  \u00b7  Tab fill in  \u00b7  Enter run  \u00b7  Esc close'));
  popItems.forEach((c, i) => {
    const r = el('div', 'pop-item' + (i === popSel ? ' sel' : ''));
    const d = (APP_CMDS[c] && APP_CMDS[c].desc) || (TERMINAL_ONLY.has(c) ? 'terminal only' : DESCS[c] || (c.includes(':') ? 'skill' : ''));
    r.append(el('span', 'pop-cmd', '/' + c), el('span', 'pop-desc', d));
    r.onmousedown = (e) => { e.preventDefault(); popSel = i; pickPop(true); };
    pop.append(r);
  });
  pop.classList.remove('hidden');
  const selEl = pop.querySelector('.sel'); if (selEl) selEl.scrollIntoView({ block: 'nearest' });
}
function pickPop(run) {
  const c = popItems[popSel]; if (!c) return;
  ui.input.value = '/' + c + (run ? '' : ' '); hidePop(); autosize(); ui.input.focus();
  if (run) sendMessage();
}
ui.input.addEventListener('keydown', (e) => {
  if (pop.classList.contains('hidden')) return;
  if (e.key === 'ArrowDown') { e.preventDefault(); e.stopImmediatePropagation(); popSel = (popSel + 1) % popItems.length; updatePop(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); popSel = (popSel - 1 + popItems.length) % popItems.length; updatePop(); }
  else if (e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); pickPop(false); }
  else if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); pickPop(true); }
  else if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); hidePop(); }
});
ui.input.addEventListener('input', updatePop);
ui.input.addEventListener('blur', () => setTimeout(hidePop, 150));

// ---------- edit a message you already sent ----------
function startEdit(T, m) {
  if (m.classList.contains('editing')) return;
  if (m.classList.contains('waiting')) {           // a waiting message: just change its text in place
    const item = (T.queue || []).find(x => x.bubble === m); if (!item) return;
    return openEditor(m, item.full, (nt) => { item.full = nt; m.dataset.full = nt; m.querySelector('.bubble').lastChild.textContent = nt; });
  }
  openEditor(m, m.dataset.full || m.dataset.text || '', (nt) => resendEdited(T, m, nt));
}
function openEditor(m, value, onSave) {
  m.classList.add('editing');
  const bubble = m.querySelector('.bubble'); const tools = m.querySelector('.msg-tools');
  const box = el('div', 'edit-box'); const ta = el('textarea', 'edit-input'); ta.value = value;
  const row = el('div', 'edit-row');
  const note = el('span', 'edit-note', 'Everything after this message will be replaced.');
  const cancel = el('button', 'qbtn', 'Cancel'); const save = el('button', 'qbtn primary', 'Save & send');
  row.append(note, cancel, save); box.append(ta, row);
  bubble.classList.add('hidden'); if (tools) tools.classList.add('hidden'); m.append(box);
  const size = () => { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight, 320) + 'px'; };
  ta.addEventListener('input', size); setTimeout(() => { size(); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }, 0);
  const close = () => { box.remove(); bubble.classList.remove('hidden'); if (tools) tools.classList.remove('hidden'); m.classList.remove('editing'); };
  cancel.onclick = close;
  save.onclick = () => { const nt = ta.value.trim(); if (!nt) return; close(); onSave(nt); };
  ta.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { e.preventDefault(); close(); }
    else if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); save.onclick(); }
  });
}
async function resendEdited(T, m, newText) {
  if (T.busy) { await window.claude.stop({ key: T.key }); setTabBusy(T, false); }
  // which sent prompt is this? count the sent (not waiting) messages after it, then look it up in the chat file
  const sentBubbles = [...T.pane.querySelectorAll('.msg.user:not(.waiting)')];
  const fromEnd = sentBubbles.length - 1 - sentBubbles.indexOf(m);
  let resumeAt = null, fresh = false;
  if (T.sessionId) {
    const prompts = await window.claude.sessionPrompts(T.sessionId);
    let p = prompts[prompts.length - 1 - fromEnd];
    const norm = (x) => String(x || '').replace(/\s+/g, ' ').trim();
    if (!p || norm(p.text) !== norm(m.dataset.full)) p = [...prompts].reverse().find(x => norm(x.text) === norm(m.dataset.full)) || p;
    if (!p) { T.pane.append(el('div', 'error', 'Could not find that message in the chat history, so it was not edited.')); return toBottom(T, true); }
    if (p.parentUuid) resumeAt = p.parentUuid; else fresh = true;          // editing the very first message = start the chat over
  } else fresh = true;
  // remove the edited message and everything after it, plus anything still waiting
  let n = m; while (n) { const next = n.nextSibling; n.remove(); n = next; }
  T.queue = []; T.view = null; T.splitNext = false;
  setFresh(false);
  const b = userBubble(T, newText, null, newText);
  b.insertBefore(el('span', 'queued sent', 'edited'), b.querySelector('.msg-tools'));
  T.view = newTurnView(T);
  setTabBusy(T, true); toBottom(T, true);
  const r = await window.claude.send({ key: T.key, text: newText, sessionId: fresh ? null : T.sessionId, cwd: T.cwd, model: ui.model.value, effort: ui.effort.value, resumeAt, fresh });
  if (fresh) T.sessionId = null;
  if (!r.ok) { showThinking(T.view, false); T.view.body.append(el('div', 'error', r.error)); setTabBusy(T, false); }
}

// ---------- highlight text in the chat to quote it ----------
let quoteText = '';
const quoteBar = $('#quoteBar');
function setQuote(t) {
  quoteText = t;
  quoteBar.innerHTML = '';
  if (!t) { quoteBar.classList.add('hidden'); return; }
  const x = el('button', 'quote-x', '\u00d7'); x.title = 'Remove quote'; x.onclick = () => { setQuote(''); ui.input.focus(); };
  quoteBar.append(el('span', 'quote-icon', '\u21b3'), el('span', 'quote-text', t.length > 300 ? t.slice(0, 300) + '\u2026' : t), x);
  quoteBar.classList.remove('hidden');
}
function takeQuote() { const t = quoteText; setQuote(''); return t; }
// highlighting only shows a small "Quote" button (so you can still copy with Ctrl+C); clicking it quotes the text
const quoteBtn = el('div', 'quote-pop hidden');   // small bar: Quote | Copy
const qpQuote = el('button', 'qp-btn qp-quote', 'Quote'); qpQuote.title = 'Quote this in your next message';
const qpCopy = el('button', 'qp-btn qp-copy', 'Copy'); qpCopy.title = 'Copy to clipboard';
quoteBtn.append(qpQuote, el('span', 'qp-sep'), qpCopy);
document.body.append(quoteBtn);
let quoteSel = '';
function hideQuoteBtn() { quoteBtn.classList.add('hidden'); quoteSel = ''; }
quoteBtn.addEventListener('mousedown', (e) => e.preventDefault()); // keep the highlight
qpQuote.addEventListener('click', () => {
  const t = quoteSel; hideQuoteBtn(); if (!t) return;
  setQuote(t.length > 4000 ? t.slice(0, 4000) : t);
  ui.input.focus();
});
qpCopy.addEventListener('click', async () => {
  const t = quoteSel; if (!t) return;
  try { await navigator.clipboard.writeText(t); qpCopy.textContent = 'Copied'; } catch (_) { qpCopy.textContent = 'Copy failed'; }
  setTimeout(() => { qpCopy.textContent = 'Copy'; hideQuoteBtn(); }, 700);
});
ui.messages.addEventListener('mouseup', () => {
  setTimeout(() => {
    const sel = window.getSelection(); const t = sel ? sel.toString().trim() : '';
    if (t.length < 2 || !sel.rangeCount || !ui.messages.contains(sel.getRangeAt(0).commonAncestorContainer)) return hideQuoteBtn();
    const rects = sel.getRangeAt(0).getClientRects(); const r = rects[rects.length - 1] || sel.getRangeAt(0).getBoundingClientRect();
    quoteSel = t;
    quoteBtn.classList.remove('hidden');
    const w = quoteBtn.offsetWidth || 80, h = quoteBtn.offsetHeight || 28;
    let x = Math.min(window.innerWidth - w - 8, Math.max(8, r.right - w / 2)), y = r.bottom + 6;
    if (y + h > window.innerHeight - 8) y = r.top - h - 6;
    quoteBtn.style.left = x + 'px'; quoteBtn.style.top = y + 'px';
  }, 0);
});
document.addEventListener('mousedown', (e) => { if (!quoteBtn.contains(e.target)) hideQuoteBtn(); });
ui.scroller.addEventListener('scroll', hideQuoteBtn);
document.addEventListener('selectionchange', () => { const s = window.getSelection(); if (!s || !s.toString().trim()) hideQuoteBtn(); });

// ---------- Phone: continue a chat on the phone via Remote Control + QR code ----------
const phoneBtn = $('#phoneBtn');
const phoneOverlay = el('div', 'phone-overlay hidden'); document.body.append(phoneOverlay);
function closePhone() { phoneOverlay.classList.add('hidden'); }
phoneOverlay.addEventListener('mousedown', (e) => { if (e.target === phoneOverlay) closePhone(); });
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePhone(); });
function phoneCard(T, state, msg) {
  phoneOverlay.innerHTML = ''; const card = el('div', 'phone-card');
  const x = el('button', 'phone-x', '\u00d7'); x.title = 'Close'; x.onclick = closePhone;
  card.append(x, el('div', 'phone-kicker', 'REMOTE CONTROL'), el('div', 'phone-title', 'Continue on your phone'));
  if (state === 'loading') card.append(el('div', 'phone-wait', 'Handing this chat over\u2026'), el('div', 'phone-spin'));
  else if (state === 'error') card.append(el('div', 'phone-err', msg));
  else {
    const img = el('img', 'phone-qr'); img.src = T.phoneQr; img.alt = 'QR code'; card.append(img);
    card.append(el('div', 'phone-sub', 'Scan with your phone camera. It opens in the Claude app.'));
    card.append(el('div', 'phone-url', T.phoneUrl));
    const row = el('div', 'phone-row');
    const cp = el('button', 'phone-b', 'Copy link'); cp.onclick = async () => { await navigator.clipboard.writeText(T.phoneUrl); cp.textContent = 'Copied'; setTimeout(() => cp.textContent = 'Copy link', 1200); };
    const op = el('button', 'phone-b', 'Open in browser'); op.onclick = () => window.claude.openExternal(T.phoneUrl);
    const back = el('button', 'phone-b primary', 'Take it back'); back.onclick = async () => { await takeBackFromPhone(T); closePhone(); };
    row.append(cp, op, back); card.append(row);
    card.append(el('div', 'phone-note', 'Typing a message in this tab also takes the chat back automatically.'));
  }
  phoneOverlay.append(card); phoneOverlay.classList.remove('hidden');
}
async function takeBackFromPhone(T) {
  if (!T.onPhone) return;
  await window.claude.phoneStop({ key: T.key, sessionId: T.sessionId });
  T.onPhone = false; T.phoneUrl = T.phoneQr = null; changed();
  await loadHistory(T); toBottom(T, true);
  T.pane.append(el('div', 'note', 'Back on this PC - anything you did on your phone is above.'));
}
phoneBtn.onclick = async () => {
  const T = cur; if (!T) return;
  if (T.onPhone && T.phoneQr) return phoneCard(T, 'ready');
  if (!T.sessionId) return phoneCard(T, 'error', 'Send at least one message in this chat first, then hand it to your phone.');
  const wasBusy = !!T.busy;            // fine: Claude keeps going in the phone session
  T.handingOff = true;
  phoneCard(T, 'loading');
  const r = await window.claude.phoneStart({ key: T.key, sessionId: T.sessionId, cwd: T.cwd, title: T.title, busy: wasBusy });
  T.handingOff = false;
  if (wasBusy) {
    if (T.view) { showThinking(T.view, false); flushText(T.view); T.view.body.append(el('div', 'thinking', r.ok ? 'Moved to your phone - Claude is carrying on with the task there (and at the claude.ai link).' : 'Stopped for the phone hand-off.')); }
    setTabBusy(T, false);
  }
  if (!r.ok) return phoneCard(T, 'error', r.error || 'Could not start Remote Control.');
  T.onPhone = true; T.phoneUrl = r.url; T.phoneQr = r.qr; changed();
  startPhoneFollow(T);
  if (T === cur) phoneCard(T, 'ready');
};

// ---------- copy the whole chat (every message and reply in this tab) ----------
function chatAsText(T) {
  const out = [];
  for (const m of T.pane.querySelectorAll(':scope > .msg')) {
    if (m.classList.contains('user')) out.push('You:\n' + (m.dataset.full || m.dataset.text || m.innerText).trim());
    else if (m.classList.contains('assistant')) {
      const parts = [...m.querySelectorAll('.body > .md')].map(x => (x.dataset.raw || x.innerText).trim()).filter(t => t && !/^_Showing the latest \d+ of \d+ messages\._$/.test(t));
      if (parts.length) out.push('Claude:\n' + parts.join('\n\n'));
    }
  }
  return out.join('\n\n---\n\n');
}
const copyChatBtn = $('#copyChatBtn');
copyChatBtn.onclick = async () => {
  if (!cur) return;
  const txt = chatAsText(cur);
  const old = copyChatBtn.textContent;
  if (!txt) { copyChatBtn.textContent = 'Nothing to copy'; setTimeout(() => copyChatBtn.textContent = old, 1200); return; }
  try { await navigator.clipboard.writeText(txt); copyChatBtn.textContent = 'Copied'; } catch (_) { copyChatBtn.textContent = 'Copy failed'; }
  setTimeout(() => copyChatBtn.textContent = old, 1400);
};
ui.input.addEventListener('keydown', (e) => { if (e.key === 'Escape' && quoteText && !ui.input.value && pop.classList.contains('hidden')) setQuote(''); });

// ---------- composer + shortcuts ----------
function autosize() { ui.input.style.height = 'auto'; ui.input.style.height = Math.min(ui.input.scrollHeight, 240) + 'px'; ui.send.disabled = !ui.input.value.trim() && !pendingImages.length && !pendingFiles.length; }

// ---------- images: paste (Ctrl+V), drag & drop, or the paperclip button ----------
var pendingImages = [];               // [{ type, data (base64), url }]
var pendingFiles = [];                // [{ name, path }]
const attachBar = $('#attachBar');
function renderAttach() {
  attachBar.innerHTML = '';
  attachBar.classList.toggle('hidden', !pendingImages.length && !pendingFiles.length);
  pendingImages.forEach((im, i) => {
    const chip = el('div', 'attach-chip'); const img = el('img'); img.src = im.url; img.alt = 'attached image';
    const x = el('button', 'attach-x', '\u00d7'); x.title = 'Remove'; x.onclick = () => { pendingImages.splice(i, 1); renderAttach(); };
    chip.append(img, x); attachBar.append(chip);
  });
  pendingFiles.forEach((fi, i) => {
    const chip = el('div', 'attach-file'); chip.title = fi.path;
    const ext = (fi.name.split('.').pop() || '').slice(0, 4).toUpperCase();
    const x = el('button', 'attach-x', '\u00d7'); x.title = 'Remove'; x.onclick = () => { pendingFiles.splice(i, 1); renderAttach(); };
    chip.append(el('span', 'af-ext', ext || 'FILE'), el('span', 'af-name', fi.name), x); attachBar.append(chip);
  });
  ui.send.disabled = !ui.input.value.trim() && !pendingImages.length && !pendingFiles.length;
}
async function shrink(file) {
  // big screenshots are scaled to max 1800px and re-encoded, so they stay small and fast
  const url = URL.createObjectURL(file);
  const img = await new Promise((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = bad; i.src = url; });
  const s = Math.min(1, 1800 / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height); URL.revokeObjectURL(url);
  const type = file.type === 'image/png' && s === 1 && file.size < 3e6 ? 'image/png' : 'image/jpeg';
  const dataUrl = c.toDataURL(type, 0.9);
  return { type, data: dataUrl.split(',')[1], url: dataUrl };
}
async function addImages(files) {
  for (const f of files) {
    if (!f) continue;
    if (/^image\/(png|jpeg|gif|webp)$/.test(f.type) && pendingImages.length < 10) { try { pendingImages.push(await shrink(f)); continue; } catch (_) {} }
    if (pendingFiles.length >= 30) continue;
    let p = window.claude.pathFor(f);
    if (!p) {   // pasted data with no file on disk: save a copy (max 50 MB)
      if (f.size > 50e6) { continue; }
      const buf = new Uint8Array(await f.arrayBuffer()); let bin = ''; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
      try { p = await window.claude.saveFile(f.name || 'pasted-file', btoa(bin)); } catch (_) { continue; }
    }
    if (!pendingFiles.some(x => x.path === p)) pendingFiles.push({ name: f.name || p.split(/[\\/]/).pop(), path: p });
  }
  renderAttach(); ui.input.focus();
}
function takeImages() { const out = pendingImages.map(({ type, data }) => ({ type, data })); const urls = pendingImages.map(p => p.url); out.files = pendingFiles.map(f => f.path); out.names = pendingFiles.map(f => f.name); pendingImages = []; pendingFiles = []; renderAttach(); out.urls = urls; return out; }
function addThumbs(bubble, imgs) {
  if (imgs && ((imgs.urls && imgs.urls.length) || (imgs.names && imgs.names.length))) { const row = el('div', 'bubble-imgs'); (imgs.urls || []).forEach(u => { const i = el('img'); i.src = u; row.append(i); }); (imgs.names || []).forEach(n => row.append(el('span', 'bubble-file', n))); (bubble.querySelector('.bubble') || bubble).prepend(row); }
  return bubble;
}
ui.input.addEventListener('paste', (e) => {
  const files = [...(e.clipboardData ? e.clipboardData.items : [])].filter(i => i.kind === 'file').map(i => i.getAsFile());
  if (files.length) { e.preventDefault(); addImages(files); }
});
const composerEl = document.querySelector('.composer');
['dragenter', 'dragover'].forEach(t => composerEl.addEventListener(t, (e) => { if ([...e.dataTransfer.types].includes('Files')) { e.preventDefault(); composerEl.classList.add('drop'); } }));
['dragleave', 'drop'].forEach(t => composerEl.addEventListener(t, () => composerEl.classList.remove('drop')));
composerEl.addEventListener('drop', (e) => { e.preventDefault(); addImages([...e.dataTransfer.files]); });
$('#attachBtn').onclick = () => $('#attachFile').click();
$('#attachFile').onchange = (e) => { addImages([...e.target.files]); e.target.value = ''; };
ui.input.addEventListener('input', autosize);
ui.input.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); sendMessage(); } });
ui.send.onclick = sendMessage;
$('#newChat').onclick = () => { if (cur && isEmpty(cur) && !cur.busy && !cur.sessionId) { ui.input.focus(); return; } newTab(); };
const toggleSidebar = () => $('#sidebar').classList.toggle('closed');
$('#sideToggle').onclick = toggleSidebar;
document.addEventListener('keydown', (e) => {
  if (!e.ctrlKey) return;
  const k = e.key.toLowerCase();
  if (k === 't' && !e.shiftKey) { e.preventDefault(); newTab(); }
  else if (k === 'b' && !e.shiftKey) { e.preventDefault(); toggleSidebar(); }
  else if (k === 'w') { e.preventDefault(); if (cur) closeTab(cur); }
  else if (k === 'n' && e.shiftKey) { e.preventDefault(); window.claude.newWindow(); }
  else if (k === 'o' && e.shiftKey) { e.preventDefault(); newTab(); }
  else if (e.key === 'Tab' && tabs.length > 1) { e.preventDefault(); const i = tabs.indexOf(cur); activate(tabs[(i + (e.shiftKey ? -1 : 1) + tabs.length) % tabs.length]); }
});

// ---------- start ----------
(async () => {
  const info = await window.claude.info();
  myWc = info.wcId;
  ui.status.textContent = info.claude ? `${info.admin ? 'Admin ✓' : 'Not admin'} · Bypass on · Subscription` : 'Claude Code not found';
  const initial = await window.claude.initialTabs();
  if (initial && initial.length) await adoptTabs(initial, true);
  else newTab();
  refreshSessions();
})();

// ---------- dropdowns size to the selected option (not the longest one) ----------
function fitSelect(sel) {
  if (!sel) return;
  const c = fitSelect.c || (fitSelect.c = document.createElement('canvas').getContext('2d'));
  c.font = getComputedStyle(sel).font;
  const opt = sel.options[sel.selectedIndex];
  sel.style.width = Math.ceil(c.measureText(opt ? opt.text : '').width + 26) + 'px';
}
for (const s of [ui.model, ui.effort]) { s.addEventListener('change', () => fitSelect(s)); fitSelect(s); }
new MutationObserver(() => { fitSelect(ui.model); fitSelect(ui.effort); })
  .observe(ui.effort, { childList: true, subtree: true, characterData: true });
setInterval(() => { fitSelect(ui.model); fitSelect(ui.effort); }, 1500);   // catches programmatic value changes (tab switches)

// ---------- live voice typing (mic button) ----------
const micBtn = $('#micBtn');
const voice = { on: false, stopping: false, sendAfter: false, base: '', committed: '', partial: '' };
const joinWords = (a, b) => (a && b && !/\s$/.test(a) ? a + ' ' + b : a + b);
function voiceRender() {
  ui.input.value = joinWords(joinWords(voice.base, voice.committed), voice.partial);
  autosize();
  ui.input.scrollTop = ui.input.scrollHeight;
  ui.input.selectionStart = ui.input.selectionEnd = ui.input.value.length;
}
function voiceEnd(note) {
  voice.on = false; voice.stopping = false;
  micBtn.classList.remove('on', 'loading'); micBtn.style.removeProperty('--lvl');
  micBtn.title = note || 'Voice typing: click and talk, click again to stop';
  if (voice.sendAfter) { voice.sendAfter = false; if (ui.input.value.trim()) sendMessage(); }
}
async function voiceStart() {
  voice.on = true; voice.stopping = false; voice.sendAfter = false;
  voice.base = ui.input.value; voice.committed = ''; voice.partial = '';
  micBtn.classList.add('on', 'loading'); micBtn.title = 'Starting the mic...';
  ui.input.focus();
  const r = await window.claude.voiceStart();
  if (!r || !r.ok) voiceEnd('Voice typing could not start: ' + ((r && r.error) || 'unknown error'));
}
function voiceStop() {
  if (!voice.on || voice.stopping) return;
  voice.stopping = true; micBtn.classList.remove('loading'); micBtn.title = 'Finishing...';
  window.claude.voiceStop();
}
window.claude.onVoice((o) => {
  if (o.type === 'ready' || o.type === 'listening') { micBtn.classList.remove('loading'); if (voice.on) micBtn.title = 'Listening - click to stop (Enter sends)'; }
  else if (o.type === 'level') { if (voice.on) micBtn.style.setProperty('--lvl', Math.min(1, o.v).toFixed(2)); }
  else if (o.type === 'partial') { if (voice.on) { voice.partial = o.text; voiceRender(); } }
  else if (o.type === 'final') { if (voice.on) { voice.committed = joinWords(voice.committed, o.text); voice.partial = ''; voiceRender(); } }
  else if (o.type === 'stopped') { if (voice.stopping || !voice.on) voiceEnd(); }
  else if (o.type === 'exit') { if (voice.on) voiceEnd(); }
  else if (o.type === 'error') { voiceEnd('Voice typing: ' + o.msg); ui.input.placeholder = 'Voice typing problem: ' + o.msg; }
});
micBtn.onclick = () => (voice.on ? voiceStop() : voiceStart());
// Enter while talking: finish the last words, then send. Typing a key stops the mic so it never fights you.
ui.input.addEventListener('keydown', (e) => {
  if (!voice.on) return;
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); e.stopImmediatePropagation(); voice.sendAfter = true; voiceStop(); }
  else if (e.key.length === 1 || e.key === 'Backspace' || e.key === 'Delete') { voiceStop(); }
}, true);
// Ctrl+M toggles the mic from anywhere in the window
document.addEventListener('keydown', (e) => { if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'm') { e.preventDefault(); micBtn.click(); } });

// ---------- while a chat is on the phone, mirror it here live ----------
// The phone session writes to the same chat file, so redraw whenever that file changes.
function startPhoneFollow(T) {
  if (T.phoneFollow) return;
  let last = '';
  const tick = async () => {
    if (!T.onPhone) { clearInterval(T.phoneFollow); T.phoneFollow = null; return; }
    if (!T.file && T.sessionId) T.file = await window.claude.findSession(T.sessionId);
    if (!T.file) return;
    const st = await window.claude.statSession(T.file);
    if (!st) return;
    const sig = st.size + ':' + st.mtime;
    if (sig === last) return;
    const first = !last; last = sig;
    if (first) return;                       // nothing new yet
    const sc = T.pane.parentElement || T.pane;
    const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 120;
    await loadHistory(T);
    T.pane.append(el('div', 'thinking', 'Live from your phone • updates as you chat there'));
    if (T === cur && atBottom) toBottom(T, true);
  };
  T.phoneFollow = setInterval(tick, 1500);
  tick();
}

// ---------- /rename: one name for this chat everywhere (sidebar, tab, phone) ----------
async function renameChat(T, name) {
  name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!T || !name) return;
  if (!T.file && T.sessionId) T.file = await window.claude.findSession(T.sessionId);
  const r = T.sessionId ? await window.claude.renameSession({ file: T.file, sessionId: T.sessionId, title: name }) : null;
  T.title = name; if (T === cur) document.title = name + ' - Claude Code';
  changed(); refreshSessions();
  T.pane.append(el('div', 'thinking', r && r.phone ? 'Renamed to "' + name + '" here and on your phone.' : 'Renamed to "' + name + '".'));
  if (T === cur) toBottom(T, true);
}
