import { I18N } from './i18n.js';
import { parseSonglengths } from './convert/sidvoices.js';

const $ = (s) => document.querySelector(s);
const tauri = window.__TAURI__;
let lang = 'de';
try { lang = localStorage.getItem('pt3sng.lang') || (navigator.language || 'de').slice(0, 2); } catch { /* ignore */ }
if (!I18N[lang]) lang = 'de';
const t = (k) => I18N[lang][k] ?? k;

function applyLang() {
  document.documentElement.lang = lang;
  document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = t(el.dataset.i18n); });
  $('#btnAB').title = t('abHint');
  updateSlState();
  if (state.src) showSrcMeta(); if (state.res) showResMeta(); if (state.lastNotes) showNotes(state.lastNotes);
  updateTarget();
}

// ---------------- worker (with main-thread fallback) ----------------
let reqId = 0; const pending = new Map();
function onMsg(data) {
  const { id, progress, ok, result, error } = data;
  const p = pending.get(id); if (!p) return;
  if (progress !== undefined) { p.onProgress && p.onProgress(progress); return; }
  pending.delete(id);
  ok ? p.resolve(result) : p.reject(new Error(error));
}
let worker = null, inline = null;
try {
  worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => onMsg(e.data);
  worker.onerror = () => { worker = null; };
} catch { worker = null; }
async function send(msg) {
  if (worker) { worker.postMessage(msg); return; }
  if (!inline) inline = await import('./core.js');
  setTimeout(() => inline.handle(msg, (m) => onMsg(m)), 0);
}
function call(msg, onProgress) {
  return new Promise((resolve, reject) => {
    const id = ++reqId; pending.set(id, { resolve, reject, onProgress });
    send({ id, ...msg });
  });
}

// ---------------- audio ----------------
let ctx = null, master = null;
function audio() {
  if (!ctx) { ctx = new (window.AudioContext || window.webkitAudioContext)(); master = ctx.createGain(); master.gain.value = +$('#optVol').value; master.connect(ctx.destination); }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}
const fmtTime = (s) => { s = Math.max(0, s); const m = Math.floor(s / 60); return `${m}:${String(Math.floor(s % 60)).padStart(2, '0')}`; };

class Player {
  constructor(root, color) {
    this.root = root; this.color = color;
    this.canvas = root.querySelector('canvas'); this.btnPlay = root.querySelector('.play'); this.btnStop = root.querySelector('.stop');
    this.timeEl = root.querySelector('.time'); this.busyEl = root.querySelector('.busy');
    this.buffer = null; this.src = null; this.startedAt = 0; this.offset = 0; this.playing = false; this.peaks = null;
    this.btnPlay.onclick = () => (this.playing ? this.pause() : this.play());
    this.btnStop.onclick = () => this.stop();
    this.canvas.onclick = (e) => { if (!this.buffer) return; const r = this.canvas.getBoundingClientRect(); this.seek((e.clientX - r.left) / r.width * this.buffer.duration); };
    new ResizeObserver(() => this.draw()).observe(this.canvas);
  }
  setBusy(text) { this.busyEl.textContent = text || ''; }
  clear() { this.stop(); this.buffer = null; this.peaks = null; this.btnPlay.disabled = this.btnStop.disabled = true; this.draw(); this.updateTime(); }
  setAudio({ L, R, sampleRate }) {
    this.stop();
    const ac = audio();
    const buf = ac.createBuffer(2, L.length, sampleRate);
    buf.copyToChannel(L, 0); buf.copyToChannel(R, 1);
    this.buffer = buf;
    // peaks for drawing
    const N = 1200, step = Math.max(1, Math.floor(L.length / N)), pk = new Float32Array(N * 2);
    for (let i = 0; i < N; i++) {
      let mn = 0, mx = 0;
      for (let j = i * step; j < Math.min(L.length, (i + 1) * step); j += 4) { const v = (L[j] + R[j]) * 0.5; if (v < mn) mn = v; if (v > mx) mx = v; }
      pk[i * 2] = mn; pk[i * 2 + 1] = mx;
    }
    this.peaks = pk; this.offset = 0;
    this.btnPlay.disabled = this.btnStop.disabled = false;
    this.draw(); this.updateTime();
  }
  position() { return this.playing ? Math.min(this.buffer.duration, ctx.currentTime - this.startedAt) : this.offset; }
  play(at) {
    if (!this.buffer) return;
    const ac = audio();
    if (this.src) { this.src.onended = null; try { this.src.stop(); } catch { /* */ } }
    const off = at !== undefined ? at : this.offset;
    this.src = ac.createBufferSource(); this.src.buffer = this.buffer; this.src.connect(master);
    this.src.onended = () => { if (this.playing && this.position() >= this.buffer.duration - 0.05) { this.playing = false; this.offset = 0; this.btnPlay.textContent = '▶'; this.draw(); this.updateTime(); } };
    this.src.start(0, Math.min(off, this.buffer.duration - 0.01));
    this.startedAt = ac.currentTime - off; this.playing = true; this.btnPlay.textContent = '❚❚';
    Player.active = this; this.tick();
  }
  pause() { if (!this.playing) return; this.offset = this.position(); this.halt(); }
  stop() { this.halt(); this.offset = 0; this.draw(); this.updateTime(); }
  halt() {
    if (this.src) { this.src.onended = null; try { this.src.stop(); } catch { /* */ } this.src = null; }
    this.playing = false; this.btnPlay.textContent = '▶';
  }
  seek(s) { if (this.playing) this.play(s); else { this.offset = s; this.draw(); this.updateTime(); } }
  tick() { if (!this.playing) return; this.draw(); this.updateTime(); requestAnimationFrame(() => this.tick()); }
  updateTime() { this.timeEl.textContent = `${fmtTime(this.buffer ? this.position() : 0)} / ${fmtTime(this.buffer ? this.buffer.duration : 0)}`; }
  draw() {
    const c = this.canvas, dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth * dpr, h = c.clientHeight * dpr;
    if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    const g = c.getContext('2d');
    g.fillStyle = '#0d0e15'; g.fillRect(0, 0, w, h);
    if (!this.peaks) return;
    const N = this.peaks.length / 2, pos = this.buffer ? this.position() / this.buffer.duration : 0;
    for (let i = 0; i < N; i++) {
      const x = i / N * w, mn = this.peaks[i * 2], mx = this.peaks[i * 2 + 1];
      g.fillStyle = i / N < pos ? this.color : '#3b3f5a';
      const y1 = h / 2 - mx * h * 0.9, y2 = h / 2 - mn * h * 0.9;
      g.fillRect(x, y1, Math.max(1, w / N), Math.max(1, y2 - y1));
    }
    g.fillStyle = '#fff'; g.fillRect(pos * w, 0, 2 * dpr, h);
  }
}
const plSrc = new Player($('#plSrc'), '#2aa9d8');
const plRes = new Player($('#plRes'), '#f4a300');

// ---------------- state ----------------
const state = { src: null, res: null };
const status = (msg, cls = '') => { const s = $('#status'); s.textContent = msg || ''; s.className = 'status ' + cls; };
const prog = (p) => { $('#prog').style.width = `${Math.round((p || 0) * 100)}%`; };

function tableHtml(rows) { return '<table>' + rows.filter(r => r[1] !== undefined && r[1] !== '').map(r => `<tr><td>${r[0]}</td><td>${escapeHtml(String(r[1]))}</td></tr>`).join('') + '</table>'; }
function escapeHtml(s) { return s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function showSrcMeta() {
  const i = state.src.info;
  const fmt = i.kind === 'pt3' ? `PT3 v3.${i.version}${i.chips > 1 ? ' TurboSound' : ''}`
    : i.kind === 'mtc' ? `MTC (${i.chips} × AY, PT3 v3.${i.version})`
    : i.kind === 'sng' ? (i.stereo ? 'GoatTracker 2 Stereo' : 'GoatTracker 2')
    : i.kind === 'ay' ? `AY (ZXAYEMUL)${i.embeddedPT3 ? ' + PT3' : ''}`
    : `${i.type} ${i.model}${i.ntsc ? ' NTSC' : ' PAL'}${i.sids > 1 ? ` · ${i.sids} SIDs` : ''}`;
  $('#srcFmt').textContent = i.kind;
  $('#srcMeta').innerHTML = tableHtml([
    [t('title'), i.title || state.src.name], [t('author'), i.author], [t('format'), fmt],
    [t('length'), i.seconds ? fmtTime(i.seconds) + (i.loopSeconds ? ` (Loop ${fmtTime(i.loopSeconds)})` : '') : ''],
    [t('chips'), i.chips > 1 ? i.chips : ''], [t('misc'), i.misc || i.released || ''],
  ]);
}
function showResMeta() {
  const r = state.res;
  $('#resFmt').textContent = r.kind;
  const fmt = r.kind === 'sng' ? (r.stereo ? `GoatTracker 2 Stereo (GTS!, 6 ${t('statVoices')})` : 'GoatTracker 2 (GTS5)') : `Pro Tracker 3.6${r.stats && r.stats.chips > 1 ? ' TurboSound' : ''}`;
  $('#resMeta').innerHTML = tableHtml([[t('format'), fmt], [t('file'), r.name], [t('size'), `${r.bytes.length.toLocaleString()} Bytes`]])
    + (r.a4 && Math.abs(r.a4 - 440) > 0.05 ? `<div class="tuning">${escapeHtml(t('tuningHint').split('%').join(r.a4.toFixed(1)))}</div>` : '');
}

function targetKind() {
  const k = state.src?.info.kind;
  if (!k) return null;
  if (k === 'pt3' || k === 'mtc') return 'sng';
  if (k === 'ay') return $('#optTarget').value;
  return 'pt3';
}
function updateTarget() {
  const k = state.src?.info.kind;
  const tk = targetKind();
  $('#targetLbl').textContent = !k ? '–' : (tk === 'sng' ? t('toSng') : t('toPt3'));
  $('#optTarget').hidden = k !== 'ay';
  $('#targetLbl').hidden = k === 'ay';
  const toSng = tk === 'sng';
  $('#optPt3').hidden = !toSng;
  $('#optSid').hidden = !(k === 'sng' || k === 'sid' || (k === 'ay' && !state.src.info.embeddedPT3));
  $('#slRow').hidden = k !== 'sid';
  $('#durRow').hidden = k === 'sng';
  const chips = state.src?.info.chips || 1;
  $('#chipRow').hidden = !(toSng && chips > 1);
  $('#voiceRow').hidden = !(toSng && chips > 1 && $('#optChip').value === 'all');
  [...$('#optChip').options].forEach((o, i) => { o.hidden = i > 0 && i > chips; });
}

async function loadFile(name, bytes) {
  try {
    status('');
    const info = await call({ cmd: 'info', name, bytes });
    state.src = { name, bytes, info, kind: info.kind };
    state.res = null; state.lastNotes = null; plRes.clear(); $('#scoreBox').hidden = true; $('#btnSave').disabled = true; $('#btnAB').disabled = true;
    $('#resMeta').innerHTML = `<span class="muted">${t('noResult')}</span>`; $('#resFmt').textContent = ''; $('#notes').hidden = true;
    showSrcMeta(); updateTarget();
    const subRow = $('#srcSubRow');
    if ((info.kind === 'sid' || info.kind === 'sng' || info.kind === 'ay') && info.subtunes > 1) {
      subRow.hidden = false;
      $('#srcSub').innerHTML = Array.from({ length: info.subtunes }, (_, i) => `<option value="${i + 1}" ${(info.kind !== 'sng') && i + 1 === info.startSong ? 'selected' : ''}>${i + 1}</option>`).join('');
    } else subRow.hidden = true;
    $('#optDur').value = '';
    applyHvscLength();
    $('#btnConvert').disabled = false;
    await renderSource();
  } catch (e) {
    status(e.message === 'unknown-format' ? t('errFormat') : e.message, 'err');
  }
}

function subValue() { return +$('#srcSub').value || 1; }

async function renderSource() {
  if (!state.src) return;
  const s = state.src;
  plSrc.setBusy(t('rendering'));
  const opts = { stereo: $('#optStereo').value };
  if (s.kind === 'sng') { opts.sub = subValue() - 1; opts.model = $('#optModel').value; }
  if (s.kind === 'sid') { opts.song = subValue(); opts.model = $('#optModel').value; opts.seconds = +$('#optDur').value || 180; }
  if (s.kind === 'ay') { opts.song = subValue() - 1; opts.seconds = +$('#optDur').value || undefined; }
  try {
    const r = await call({ cmd: 'render', kind: s.kind, bytes: s.bytes, opts }, prog);
    if (state.src === s) plSrc.setAudio(r);
  } catch (e) { status(e.message, 'err'); }
  plSrc.setBusy(''); prog(0);
}

async function renderResult() {
  const r = state.res; if (!r) return;
  plRes.setBusy(t('rendering'));
  const opts = { stereo: $('#optStereo').value, model: $('#optModel').value, a4: r.a4 || 0 };
  try { const a = await call({ cmd: 'render', kind: r.kind, bytes: r.bytes, opts }, prog); if (state.res === r) plRes.setAudio(a); }
  catch (e) { status(e.message, 'err'); }
  plRes.setBusy(''); prog(0);
}

async function convert() {
  const s = state.src; if (!s) return;
  $('#btnConvert').disabled = true; status(t('converting'));
  const opts = { target: targetKind(), lang };
  if (opts.target === 'sng') {
    opts.chip = $('#optChip').value; opts.voiceMode = $('#optVoices').value; opts.tuning = $('#optTuning').value;
    if ((s.info.chips || 1) === 1) { opts.chip = 'all'; opts.voiceMode = 'mono'; }
  }
  if (s.kind === 'sid' || s.kind === 'sng' || s.kind === 'ay') {
    opts.seconds = +$('#optDur').value || undefined;
    if (s.kind === 'sid') opts.song = subValue(); else if (s.kind === 'ay') opts.song = subValue() - 1; else opts.sub = subValue() - 1;
    opts.model = $('#optModel').value;
    opts.voiceMap = $('#optMap').value.split(',').map(Number);
  }
  try {
    const res = await call({ cmd: 'convert', kind: s.kind, bytes: s.bytes, opts }, prog);
    const base = s.name.replace(/\.[^.]+$/, '');
    state.res = { ...res, name: `${base}.${res.kind}` };
    showResMeta(); showNotes(res);
    $('#btnSave').disabled = false; $('#btnAB').disabled = false;
    status(t('done'), 'ok');
    $('#scoreBox').hidden = true;
    await renderResult();
    const mono = res.kind === 'sng' && !res.stereo && (opts.chip !== 'all' || (s.info.chips || 1) === 1);
    if ((s.kind === 'pt3' || s.kind === 'mtc') && mono) measureScore(s, state.res, opts.chip === 'all' ? 0 : +opts.chip);
  } catch (e) { status(e.message, 'err'); }
  $('#btnConvert').disabled = false; prog(0);
}

async function measureScore(s, r, chip) {
  $('#scoreBox').hidden = false; $('#scoreVal').textContent = '…'; $('#scoreCh').textContent = t('measuring');
  try {
    const sc = await call({ cmd: 'score', bytes: s.bytes, opts: { sng: r.bytes, a4: r.a4, chip, srcKind: s.kind } });
    if (state.res !== r) return;
    $('#scoreVal').textContent = Math.round(sc.total);
    $('#scoreCh').textContent = `${t('perChannel')} A ${Math.round(sc.channels[0])} · B ${Math.round(sc.channels[1])} · C ${Math.round(sc.channels[2])}`;
  } catch (e) { $('#scoreBox').hidden = true; }
}

function showNotes(res) {
  const w = res.warnings || [];
  state.lastNotes = res;
  $('#warnList').innerHTML = w.length ? w.map(x => `<li>${escapeHtml(typeof x === 'string' ? x : (x[lang] || x.de))}</li>`).join('') : '<li class="muted">–</li>';
  const st = res.stats || {};
  const names = { voices: 'statVoices', sounds: 'statSounds', instruments: 'statInstr', samples: 'statSamples', ornaments: 'statOrn', patterns: 'statPat', positions: 'statPos', rows: 'statRows', speed: 'statSpeed', wavetable: 'statWave', speedtable: 'statSpeedTbl', toneTable: 'statTable', chips: 'chips', loopPos: 'statLoop', a4: 'statA4' };
  const val = (k, v) => v;
  $('#statList').innerHTML = Object.entries(names).filter(([k]) => st[k] !== undefined).map(([k, n]) => `<span>${t(n)}<b>${escapeHtml(String(val(k, st[k])))}</b></span>`).join('');
  $('#notes').hidden = false;
}

async function save() {
  const r = state.res; if (!r) return;
  try {
    if (tauri && tauri.dialog && tauri.core) {
      const path = await tauri.dialog.save({ defaultPath: r.name, filters: [{ name: r.kind.toUpperCase(), extensions: [r.kind] }] });
      if (!path) return;
      await tauri.core.invoke('save_file', { path, data: Array.from(r.bytes) });
      status(`${t('saved')} ${path}`, 'ok');
    } else {
      const url = URL.createObjectURL(new Blob([r.bytes], { type: 'application/octet-stream' }));
      const a = document.createElement('a'); a.href = url; a.download = r.name; a.click();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      status(`${t('saved')} ${r.name}`, 'ok');
    }
  } catch (e) { status(String(e.message || e), 'err'); }
}

async function openFile() {
  if (tauri && tauri.dialog && tauri.core) {
    try {
      const path = await tauri.dialog.open({ multiple: false, filters: [{ name: 'PT3 / MTC / SNG / SID / AY', extensions: ['pt3', 'mtc', 'sng', 'sid', 'ay', 'PT3', 'MTC', 'SNG', 'SID', 'AY'] }] });
      if (!path) return;
      const data = await tauri.core.invoke('read_file', { path });
      await loadFile(String(path).split(/[\\/]/).pop(), new Uint8Array(data));
      return;
    } catch (e) { status(String(e.message || e), 'err'); return; }
  }
  $('#fileInput').click();
}

// ---------------- events ----------------
$('#btnOpen').onclick = openFile;
$('#fileInput').onchange = async (e) => { const f = e.target.files[0]; if (f) await loadFile(f.name, new Uint8Array(await f.arrayBuffer())); e.target.value = ''; };
const drop = $('#drop');
window.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('hover'); });
window.addEventListener('dragleave', (e) => { if (e.target === document.documentElement || e.target === drop) drop.classList.remove('hover'); });
window.addEventListener('drop', async (e) => {
  e.preventDefault(); drop.classList.remove('hover');
  const f = e.dataTransfer.files[0]; if (f) await loadFile(f.name, new Uint8Array(await f.arrayBuffer()));
});
$('#btnConvert').onclick = convert;
$('#btnSave').onclick = save;
$('#btnAB').onclick = () => {
  const from = Player.active && Player.active.playing ? Player.active : null;
  const to = from === plSrc ? plRes : plSrc;
  const pos = from ? from.position() : (Player.active ? Player.active.offset : 0);
  if (from) from.pause();
  if (to.buffer) to.play(Math.min(pos, to.buffer.duration - 0.05));
  $('#btnAB').classList.toggle('on', to === plRes);
};
$('#srcSub').onchange = renderSource;
$('#optStereo').onchange = () => { if (['pt3', 'mtc', 'ay'].includes(state.src?.kind)) renderSource(); if (state.res?.kind === 'pt3') renderResult(); };
$('#optModel').onchange = () => { if (state.src && (state.src.kind === 'sng' || state.src.kind === 'sid')) renderSource(); if (state.res?.kind === 'sng') renderResult(); };
$('#optVol').oninput = () => { if (master) master.gain.value = +$('#optVol').value; };
$('#optTarget').onchange = updateTarget;
$('#optChip').onchange = updateTarget;
$('#srcSub').addEventListener('change', applyHvscLength);
$('#optModel').addEventListener('change', () => { try { localStorage.setItem('pt3sng.model', $('#optModel').value); } catch { /* */ } });
try { const m = localStorage.getItem('pt3sng.model'); if (m) $('#optModel').value = m; } catch { /* */ }

// ---------------- HVSC Songlengths.md5 ----------------
let songlengths = null, slName = '';
function updateSlState() { $('#slState').textContent = songlengths ? `${slName} · ${songlengths.size.toLocaleString()} ${t('slEntries')}` : t('slNone'); }
function applyHvscLength() {
  const i = state.src?.info;
  $('#hvscLen').textContent = '';
  if (!i || i.kind !== 'sid' || !songlengths) return;
  const e = songlengths.get(i.md5);
  if (!e) { $('#hvscLen').textContent = t('slMissing'); return; }
  const secs = e[subValue() - 1] || e[0];
  if (secs) { $('#optDur').value = Math.round(secs); $('#hvscLen').textContent = `HVSC ${fmtTime(secs)}`; }
}
function useSonglengths(text, name, path) {
  songlengths = parseSonglengths(text); slName = name;
  try { if (path) localStorage.setItem('pt3sng.songlengths', path); } catch { /* */ }
  updateSlState(); applyHvscLength();
}
$('#btnSongl').onclick = async () => {
  if (tauri && tauri.dialog && tauri.core) {
    try {
      const path = await tauri.dialog.open({ multiple: false, filters: [{ name: 'Songlengths.md5', extensions: ['md5', 'txt'] }] });
      if (!path) return;
      const data = await tauri.core.invoke('read_file', { path });
      useSonglengths(new TextDecoder().decode(new Uint8Array(data)), String(path).split(/[\\/]/).pop(), String(path));
    } catch (e) { status(String(e.message || e), 'err'); }
    return;
  }
  $('#slInput').click();
};
$('#slInput').onchange = async (e) => { const f = e.target.files[0]; if (f) useSonglengths(await f.text(), f.name); e.target.value = ''; };
(async () => {
  try {
    const path = localStorage.getItem('pt3sng.songlengths');
    if (path && tauri && tauri.core) {
      const data = await tauri.core.invoke('read_file', { path });
      useSonglengths(new TextDecoder().decode(new Uint8Array(data)), path.split(/[\\/]/).pop());
    }
  } catch { /* file moved: ignore */ }
  updateSlState();
})();
$('#btnLang').onclick = () => { lang = lang === 'de' ? 'en' : 'de'; try { localStorage.setItem('pt3sng.lang', lang); } catch { /* */ } applyLang(); };
const modal = (html) => { $('#modalBody').innerHTML = html; $('#modal').hidden = false; };
$('#btnInfo').onclick = () => modal(t('infoHtml'));
$('#btnHelp').onclick = () => modal(t('helpHtml'));
$('#modalClose').onclick = () => { $('#modal').hidden = true; };
$('#modal').onclick = (e) => { if (e.target.id === 'modal') $('#modal').hidden = true; };
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  if (e.code === 'Space') { e.preventDefault(); const p = Player.active || plSrc; p.playing ? p.pause() : p.play(); }
  if (e.key === 'b' || e.key === 'B') $('#btnAB').click();
});
applyLang();
