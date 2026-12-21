// Generic AY channel frames -> PT3 module (Pro Tracker 3.5 format, playable in Vortex Tracker II)
// Every frame becomes one pattern row (speed 1). Pitch is reproduced exactly by combining the nearest
// note with per-frame glissando steps; volume via the volume column; tone/noise via 3 tiny samples.

import { pt3NoteTable } from '../engine/pt3.js';

let NOTE_TABLE = pt3NoteTable(0, 5);

function nearestNote(period) {
  let best = 0, bd = 1e9;
  const lp = Math.log(period);
  for (let n = 0; n < 96; n++) { const d = Math.abs(Math.log(NOTE_TABLE[n]) - lp); if (d < bd) { bd = d; best = n; } }
  return best;
}
function noteErrCents(period) { const n = nearestNote(period); return Math.abs(1200 * Math.log2(NOTE_TABLE[n] / period)); }

// choose the PT3 tone table that matches the wanted periods best
export function chooseToneTable(frames) {
  let best = 0, bestErr = Infinity;
  for (let t = 0; t < 4; t++) {
    NOTE_TABLE = pt3NoteTable(t, 5);
    let e = 0, n = 0;
    for (let i = 0; i < frames.length; i += 1) for (const c of frames[i].ch) {
      if (c.vol > 0 && c.tone) { const x = noteErrCents(c.period); e += x * x; n++; }
    }
    if (n && e / n < bestErr) { bestErr = e / n; best = t; }
    if (!n) break;
  }
  NOTE_TABLE = pt3NoteTable(best, 5);
  return best;
}

function semis(a, b) { return Math.abs(12 * Math.log2(a / b)); }

// Does this frame start with a fresh note (instead of an exact glissando step)?
function wantsNote(d, prev, opts) {
  if (!prev || prev.vol === 0 || (!prev.tone && !prev.noise)) return true;
  if (d.tone && !prev.tone) return true;
  if (!d.tone) return false;
  if (semis(d.period, prev.period) < 0.9) return false;
  return noteErrCents(d.period) <= opts.tolJump;
}

function encodeChannel(frames, k, start, len, opts, noiseEvents) {
  // returns byte array for one channel of one pattern
  const events = []; // {row, pre:[], body:[], term, params:[]}
  const st = { enabled: false, note: -1, cts: 0, step: 0, stepActive: false, smp: -1, vol: -1 };
  const tolCents = opts.tolCents;
  for (let r = 0; r < len; r++) {
    const f = frames[start + r];
    const d = f ? f.ch[k] : { vol: 0, tone: false, noise: false, period: 1 };
    const prev = r > 0 ? frames[start + r - 1].ch[k] : null;
    const next = (r + 1 < len && frames[start + r + 1]) ? frames[start + r + 1].ch[k] : null;
    const ev = { row: r, cmds: [], body: [], term: 0xD0, params: [] };
    let has = false;
    if (noiseEvents && noiseEvents.has(r)) { ev.body.push(0x20 + noiseEvents.get(r)); has = true; }
    const silent = d.vol === 0 || (!d.tone && !d.noise);
    if (silent) {
      if (st.enabled || r === 0) { ev.term = 0xC0; has = true; st.enabled = false; st.stepActive = false; st.cts = 0; }
    } else {
      const smp = d.tone && d.noise ? 3 : (d.noise ? 2 : 1);
      if (smp !== st.smp) { ev.body.push(0xD0 + smp); st.smp = smp; has = true; }
      if (d.vol !== st.vol) { ev.body.push(0xC0 + d.vol); st.vol = d.vol; has = true; }
      const needNote = !st.enabled || r === 0 || wantsNote(d, prev, opts);
      let outP;
      if (needNote) {
        const n = nearestNote(d.period);
        ev.term = 0x50 + n; has = true;
        st.note = n; st.cts = 0; st.stepActive = false; st.step = 0; st.enabled = true;
        outP = NOTE_TABLE[n];
      } else outP = NOTE_TABLE[st.note] + st.cts;
      // plan glissando step so that next frame hits the wanted period
      let want = st.stepActive ? st.step : 0;
      if (d.tone && next && next.tone && next.vol > 0 && !wantsNote(next, d, opts)) {
        const target = next.period - outP;
        const cur = want;
        const predicted = outP + cur;
        const errCents = Math.abs(1200 * Math.log2(Math.max(1, predicted) / Math.max(1, next.period)));
        if (errCents > tolCents) want = target;
      } else if (!d.tone) want = 0;
      const activeStep = st.stepActive ? st.step : 0;
      if (want !== activeStep) {
        ev.cmds.push(0x01);
        ev.params.push(1, want & 0xFF, (want >> 8) & 0xFF);
        st.step = want; st.stepActive = true; has = true;
      }
      if (st.stepActive) st.cts += st.step;
    }
    if (has) events.push(ev);
  }
  if (!events.length || events[0].row !== 0) events.unshift({ row: 0, cmds: [], body: [], term: 0xD0, params: [] });
  const out = [];
  let curSkip = -1;
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    const gap = (i + 1 < events.length ? events[i + 1].row : len) - e.row;
    if (gap !== curSkip) { out.push(0xB1, gap & 0xFF); curSkip = gap; }
    out.push(...e.cmds, ...e.body, e.term, ...e.params);
  }
  out.push(0x00);
  return out;
}

function header(title, author, toneTable, numPos, loopPos) {
  const h = new Uint8Array(201);
  const put = (off, s, len) => { for (let i = 0; i < len; i++) h[off + i] = i < s.length ? (s.charCodeAt(i) & 0x7F) : 0x20; };
  put(0, 'ProTracker 3.5 compilation of ', 30);
  put(30, title || '', 32);
  put(62, ' by ', 4);
  put(66, author || '', 32);
  h[98] = 0x20;
  h[99] = toneTable; h[100] = 1; h[101] = numPos; h[102] = loopPos;
  return h;
}

export function buildPT3(frames, opts) {
  const total = frames.length;
  const L = opts.patLen;
  const nPat = Math.ceil(total / L);
  // noise events: channel B carries global noise changes
  const streams = new Map(); const streamList = [];
  const addStream = (bytes) => { const key = bytes.join(','); if (streams.has(key)) return streams.get(key); const id = streamList.length; streams.set(key, id); streamList.push(bytes); return id; };
  const patKeys = new Map(); const patterns = []; const positions = [];
  for (let p = 0; p < nPat; p++) {
    const start = p * L, len = Math.min(L, total - start);
    const noiseEv = new Map();
    let curNoise = 0;
    for (let r = 0; r < len; r++) {
      const f = frames[start + r];
      const used = f.ch.some(c => c.noise && c.vol > 0);
      if (used && f.noise !== curNoise) { noiseEv.set(r, f.noise & 31); curNoise = f.noise; }
    }
    const ids = [0, 1, 2].map(k => addStream(encodeChannel(frames, k, start, len, opts, k === 1 ? noiseEv : null)));
    const key = ids.join(',');
    let pi = patKeys.get(key);
    if (pi === undefined) { pi = patterns.length; patKeys.set(key, pi); patterns.push(ids); }
    positions.push(pi);
  }
  if (patterns.length > 85) return { error: 'patterns', count: patterns.length };
  if (positions.length > 255) return { error: 'positions', count: positions.length };
  const loopPos = Math.min(opts.loopPos || 0, positions.length - 1);
  const h = header(opts.title, opts.author, opts.toneTable || 0, positions.length, loopPos);
  const bytes = [...h];
  positions.forEach(p => bytes.push(p * 3));
  bytes.push(0xFF);
  const patTablePos = bytes.length;
  for (let i = 0; i < patterns.length * 6; i++) bytes.push(0);
  // samples: 1 = tone, 2 = noise, 3 = tone+noise (each: loop 0, len 1, one line, volume 15)
  const smpPos = [];
  for (const b1 of [0x8F, 0x1F, 0x0F]) { smpPos.push(bytes.length); bytes.push(0, 1, 0x01, b1, 0, 0); }
  const ornPos = bytes.length; bytes.push(0, 1, 0);
  const streamPos = streamList.map(s => { const p = bytes.length; bytes.push(...s); return p; });
  if (bytes.length > 65535) return { error: 'size', size: bytes.length };
  const w16 = (off, v) => { bytes[off] = v & 0xFF; bytes[off + 1] = (v >> 8) & 0xFF; };
  w16(103, patTablePos);
  for (let i = 0; i < 32; i++) w16(105 + i * 2, smpPos[i >= 1 && i <= 3 ? i - 1 : 0]);
  for (let i = 0; i < 16; i++) w16(169 + i * 2, ornPos);
  patterns.forEach((ids, pi) => ids.forEach((sid, k) => w16(patTablePos + pi * 6 + k * 2, streamPos[sid])));
  return { bytes: new Uint8Array(bytes), patterns: patterns.length, positions: positions.length, patLen: L };
}

// Try increasing pattern length and pitch tolerance until the module fits PT3 limits.
export function encodePT3(frames, { title = '', author = '', loopFrame = 0 } = {}) {
  const tries = [];
  const toneTable = chooseToneTable(frames);
  for (const [tol, tolJump] of [[2, 6], [6, 15], [12, 30], [25, 50], [50, 60]]) {
    for (const L of [64, 128, 256]) {
      if (Math.ceil(frames.length / L) > 255) continue;
      const res = buildPT3(frames, { patLen: L, tolCents: tol, tolJump, toneTable, title, author, loopPos: Math.floor(loopFrame / L) });
      tries.push({ L, tol, ...res, bytes: undefined });
      if (res.bytes) return { ...res, tolCents: tol, tolJump, toneTable, frames: frames.length, tries };
    }
  }
  // last resort: shorten the song
  let n = Math.min(frames.length, 85 * 256);
  while (n > 500) {
    n = Math.floor(n * 0.85);
    const res = buildPT3(frames.slice(0, n), { patLen: 256, tolCents: 50, tolJump: 60, toneTable, title, author, loopPos: 0 });
    if (res.bytes) return { ...res, tolCents: 50, frames: n, truncated: true, tries };
  }
  throw new Error('Song passt nicht in das PT3-Format');
}
