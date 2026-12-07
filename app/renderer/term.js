// The app window IS the real Claude Code terminal: xterm.js shows the live claude CLI
// (run in a PTY by the main process), you type/click here, every slash command works.
const term = new window.Terminal({
  fontFamily: "'Cascadia Code','JetBrains Mono','Consolas',monospace",
  fontSize: 13, lineHeight: 1.18, letterSpacing: 0.2,
  cursorBlink: true, cursorStyle: 'bar', scrollback: 10000, allowProposedApi: true,
  theme: {
    background:'#0E0E12', foreground:'#E6E6EC', cursor:'#FF6A3C', cursorAccent:'#0E0E12',
    selectionBackground:'#2B2B36',
    black:'#16161C', red:'#FF6B6B', green:'#8CE0A6', yellow:'#FFCF7A', blue:'#7AA2F7',
    magenta:'#C9A6FF', cyan:'#7AD8D8', white:'#C6C6D0',
    brightBlack:'#4A4A57', brightRed:'#FF8A8A', brightGreen:'#A8ECBE', brightYellow:'#FFE0A3',
    brightBlue:'#9DBBFF', brightMagenta:'#DCC2FF', brightCyan:'#A0E8E8', brightWhite:'#F2F2F6'
  }
});
const fit = new window.FitAddon.FitAddon();
term.loadAddon(fit);
term.open(document.getElementById('term'));
setTimeout(() => fit.fit(), 0);

let id = null;
const ORANGE = '\x1b[38;2;255;106;60m', DIM = '\x1b[38;2;120;120;130m', RESET = '\x1b[0m';

async function boot(resume) {
  const r = await window.claude.termStart({ cols: term.cols, rows: term.rows, resume });
  if (!r.ok) { term.write(`\r\n  ${ORANGE}${r.error}${RESET}\r\n`); return; }
  id = r.id;
}
window.claude.onTermData(d => { if (d.id === id) term.write(d.data); });
window.claude.onTermExit(d => {
  if (d.id === id) { term.write(`\r\n  ${DIM}[ chat ended — press New chat ]${RESET}\r\n`); id = null; }
});
term.onData(data => { if (id) window.claude.termWrite(id, data); });

function doFit() { try { fit.fit(); } catch (_) {} if (id) window.claude.termResize(id, term.cols, term.rows); }
window.addEventListener('resize', doFit);
new ResizeObserver(doFit).observe(document.getElementById('wrap'));

document.getElementById('btnNew').onclick = async () => {
  if (id) { await window.claude.termKill(id); id = null; }
  term.reset(); await boot(); term.focus();
};
document.getElementById('btnResume').onclick = async () => {
  if (id) window.claude.termWrite(id, '/resume\r');   // claude's own resume picker
  else await boot();
  term.focus();
};

boot();
term.focus();
