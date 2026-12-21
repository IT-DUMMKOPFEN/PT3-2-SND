// IR -> GoatTracker 2 song (mono 3 voices, stereo 6 voices "GTS!", or 6 -> 3 mixdown), v0.3
//
// Instruments: every sound becomes a wavetable (waveform + relative note per frame, absolute notes for
// noise, gate on/off for on/off effects and fades) plus ADSR. Volume model: the firstwave frame
// (test bit + gate) hides the attack, the note then sounds at its sustain level S (set per note
// with command 6 when it differs from the instrument default) and fades with the release rate R
// after a fitted hold time (gate off in the wavetable). This keeps quiet PT3 notes quiet.
// Effects: pitch slides (gliss, envelope slide) -> commands 1/2, portamento -> command 3, speed -> F
// (E for speed 2), note off -> key off (+ fast release), mid-note volume drops -> command 6.

import { GT, emptySong } from '../engine/sng.js';
import { gtFreqTable } from '../engine/gtplay.js';
import { fitHoldRelease, sustainOf, attackFrames, releaseCurve } from './sidenv.js';
import { findLoop } from './pt3ir.js';

const WAVE = { P: 0x41, N: 0x81, S: 0x21, T: 0x11 };
const MAX_INSTR = 62; // keep 63 free (GoatTracker uses it for the default tempo trick)
export const GTUNE = { hr: 'M', quietS: 8, relCmd: false, seg: false, riseAbs: 0.12, riseRel: 1.25, decay: false, decayPeak: 0.7, decayBias: 1.0 };

function mode(arr) {
  const m = new Map(); let best = arr[0], bc = 0;
  for (const v of arr) { const c = (m.get(v) || 0) + 1; m.set(v, c); if (c > bc) { bc = c; best = v; } }
  return best;
}

const rowKey = (r) => r.wave + ':' + r.pc + (r.cmd ? ':' + r.data : '');

// ---------- sound -> instrument model ----------
function soundModel(snd, peakMed = 1) {
  const t = (snd.tmpl || snd.tmplPorta || []).slice(0, 96);
  const n = t.length;
  const maxLv = Math.max(1e-6, ...t.map(x => x.lv));
  const shape = t.map(x => x.lv / maxLv);
  // segments: the level rises again inside the sound (on/off effect, rhythmic samples)
  const starts = [0];
  for (let i = 1; i < n; i++) {
    const a = shape[i - 1], b = shape[i];
    if (b > 0.05 && ((a <= 0.02) || (GTUNE.seg && b > a + GTUNE.riseAbs && b > a * GTUNE.riseRel))) starts.push(i);
  }
  const segEnd = (j) => (j + 1 < starts.length ? starts[j + 1] : n);
  let h = Infinity, R = 0, P = 1, A = 0;
  const segH = [];
  const gating = starts.length > 1;
  if (gating) {
    // shared release rate, hold per segment, one plateau level for all segments
    const tops = starts.map((st) => Math.max(shape[st], shape[Math.min(n - 1, st + 1)]));
    P = tops.reduce((x, y) => x + y, 0) / tops.length;
    let best = null;
    for (let r = 0; r < 12; r++) {
      let err = 0; const hs = [];
      for (let j = 0; j < starts.length; j++) {
        const st = starts[j], en = segEnd(j), len = en - st;
        let bh = len, be = Infinity;
        for (let hh = 1; hh <= len; hh++) {
          let e = 0;
          for (let i = 0; i < len; i++) {
            const m = i < hh ? P : releaseCurve(Math.round(P * 255), r, len)[i - hh];
            const d = Math.pow(shape[st + i], 0.6) - Math.pow(m, 0.6); e += d * d;
          }
          if (e < be) { be = e; bh = hh; }
        }
        err += be; hs.push(bh);
      }
      if (!best || err < best.err) best = { err, r, hs };
    }
    R = best.r; segH.push(...best.hs);
  } else if (n > 1) {
    const w = shape.map((_, i) => 1 / (1 + i / 24));
    const fit = fitHoldRelease(shape, w);
    h = fit.h; R = fit.R; P = fit.P;
    // decay model (attack to full, decay to sustain): only for sounds that are mostly played loud
    if (GTUNE.decay && peakMed >= GTUNE.decayPeak) {
      const comp = (x) => Math.pow(Math.max(0, x), 0.6);
      let best = null;
      for (let d = 0; d < 12; d++) {
        const dc = releaseCurve(255, d, n + 1);
        for (let sl = 0; sl < 16; sl++) {
          const floor = sl / 15;
          let err = 0;
          for (let i = 0; i < n; i++) { const m = Math.max(floor, dc[i]); const dd = comp(shape[i] * peakMed) - comp(m); err += dd * dd * w[i]; }
          if (!best || err < best.err) best = { err, d, sl };
        }
      }
      // error of the hold/release model at the same absolute level
      let errHR = 0;
      for (let i = 0; i < n; i++) {
        const m = i < h ? P : releaseCurve(Math.round(P * 255), R, n - h + 1)[i - h];
        const dd = comp(shape[i] * peakMed) - comp(m * peakMed); errHR += dd * dd * w[i];
      }
      if (best.err < errHR * GTUNE.decayBias) {
        return finishModel({ kind: 'D', n, t, shape, maxLv, h: Infinity, R: 0, P: 1, A: 0, D: best.d, Srel: best.sl / 15 / Math.max(0.05, peakMed), gating: false });
      }
    }
  }
  // slow attack (pads): peak late and soft start
  let pk = 0; shape.forEach((v, i) => { if (v > shape[pk] + 1e-6) pk = i; });
  let monotone = true;
  for (let i = 0; i < pk; i++) if (shape[i + 1] < shape[i] - 0.05 || t[i].w !== t[pk].w) monotone = false;
  if (!gating && pk >= 3 && shape[0] < 0.5 && monotone) {
    let bestA = 0, bd = 1e9;
    for (let a = 0; a < 16; a++) { const d = Math.abs(attackFrames(a) - pk); if (d < bd) { bd = d; bestA = a; } }
    A = bestA;
  }
  return finishModel({ kind: 'H', n, t, shape, maxLv, h, R, P, A, D: 0, gating, starts, segH });
}

function finishModel(m) {
  const { n, t, shape, gating, starts, segH } = m;
  const h = m.h;
  const gateAt = (i, hGate) => {
    if (!gating) return i < hGate && (shape[i] > 0.02 || i < 2);
    let j = 0; while (j + 1 < starts.length && starts[j + 1] <= i) j++;
    if (j + 1 < starts.length && i === starts[j + 1] - 1) return false; // gate off right before the next attack
    return i - starts[j] < segH[j];
  };
  // effective rows per frame
  const mkRows = (hGate) => {
    const rows = [];
    for (let i = 0; i < n; i++) {
      const f = t[i];
      let gate = f.w !== '0' && gateAt(i, hGate);
      const wv = WAVE[f.w] || (rows.length ? rows[rows.length - 1].wv : 0x41);
      const pc = f.abs != null ? 'A' + Math.max(1, Math.min(95, f.abs)) : 'R' + Math.max(-60, Math.min(90, f.rel || 0));
      rows.push({ wave: gate ? wv : (wv & 0xFE), pc, wv, gate });
    }
    return rows;
  };
  let rows = mkRows(h);
  let keyoffAt = 0;
  if (isFinite(h) && !gating && m.kind === 'H') {
    // a long hold inside a looping pitch sequence (arpeggio) would unroll the loop: gate off by pattern key-off instead
    const on = mkRows(Infinity);
    const lp = findLoop(on.map(rowKey));
    if (lp.period > 1 && h > lp.start + lp.period) { rows = on; keyoffAt = h; }
  }
  m.rows = rows; m.keyoffAt = keyoffAt;
  return m;
}

// build wavetable rows (left/right arrays) for an instrument model
function buildTable(model) {
  const seq = model.rows.map(rowKey);
  if (!seq.length) return { L: [0x41, 0xFF], R: [0x00, 0x00] };
  const lp = findLoop(seq);
  const L = [], R = [];
  let prevPc = null;
  const emit = (i, forceExplicit) => {
    const r = model.rows[i];
    let right;
    if (r.cmd) { L.push(r.wave); R.push(r.data); return; } // wavetable command row (pitch unchanged)
    if (!forceExplicit && r.pc === prevPc) right = 0x80;
    else if (r.pc[0] === 'A') right = 0x80 | parseInt(r.pc.slice(1), 10);
    else right = parseInt(r.pc.slice(1), 10) & 0x7F;
    L.push(r.wave); R.push(right);
    prevPc = r.pc;
  };
  // emit range [a,b) with run compression (delay rows)
  const emitRange = (a, b, explicitFirst) => {
    let i = a;
    while (i < b) {
      emit(i, explicitFirst && i === a);
      let j = i + 1;
      while (j < b && seq[j] === seq[i] && j - i - 1 < 15) j++;
      const run = j - i - 1;
      if (run >= 2) { L.push(run - 1); R.push(0x80); }
      else if (run === 1) emit(i + 1);
      i = j;
    }
  };
  if (lp.period === 1) {
    // constant tail: play up to the first frame of the tail, then stop
    emitRange(0, lp.start + 1, true);
    L.push(0xFF); R.push(0x00);
  } else {
    emitRange(0, lp.start, true);
    const target = L.length + 1; // 1-based row index inside this table
    prevPc = null;
    emitRange(lp.start, lp.start + lp.period, true);
    L.push(0xFF); R.push(target); // relative target, fixed up when the table is placed
    return { L, R, loopRel: target };
  }
  return { L, R };
}

// distance between two sound models (for merging when there are too many sounds)
function modelDist(a, b) {
  let d = 0;
  const n = Math.min(32, Math.max(a.rows.length, b.rows.length));
  for (let i = 0; i < n; i++) {
    const ra = a.rows[Math.min(i, a.rows.length - 1)], rb = b.rows[Math.min(i, b.rows.length - 1)];
    const wgt = 1 / (1 + i / 6);
    if (!ra || !rb) { d += wgt; continue; }
    if ((ra.wave & 0xF0) !== (rb.wave & 0xF0)) d += wgt;
    if ((ra.wave & 1) !== (rb.wave & 1)) d += wgt * 0.6;
    if (ra.pc !== rb.pc) d += wgt * 0.5;
  }
  d += Math.abs(a.R - b.R) * 0.15 + Math.abs(Math.min(a.h, 64) - Math.min(b.h, 64)) * 0.02 + Math.abs(a.A - b.A) * 0.2;
  return d;
}

// ---------- voices ----------
function assignVoices(ir, voiceMode) {
  // returns array of voices; each voice: list of {type:'note', ni} | {type:'off', frame}
  const nV = voiceMode === 'stereo' ? 6 : 3;
  const voices = Array.from({ length: nV }, () => []);
  if (ir.channels.length <= nV) {
    ir.channels.forEach((ch, c) => {
      if (c >= nV) return;
      for (const e of ch.events) if (e.off) voices[c].push({ type: 'off', frame: e.frame });
    });
    ir.notes.forEach((n, ni) => { if (n.irc < nV) voices[n.irc].push({ type: 'note', ni, frame: n.frame }); });
    voices.forEach(v => v.sort((a, b) => a.frame - b.frame));
    return { voices, dropped: 0 };
  }
  // more channels than voices (TurboSound / 3 AY): dynamic allocation
  const evs = [];
  ir.channels.forEach((ch, c) => { for (const e of ch.events) if (e.off) evs.push({ type: 'off', frame: e.frame, c }); });
  ir.notes.forEach((n, ni) => evs.push({ type: 'note', ni, frame: n.frame, c: n.irc }));
  evs.sort((a, b) => a.frame - b.frame || (a.type === 'off' ? -1 : 1));
  const st = Array.from({ length: nV }, () => ({ owner: -1, ni: -1 }));
  const levelAt = (ni, f) => {
    if (ni < 0) return 0;
    const n = ir.notes[ni];
    if (f >= n.end) return 0;
    const x = n.frames[Math.min(n.frames.length - 1, f - n.frame)];
    return x ? x.level * (x.w === 'N' ? 1.3 : 1) : 0;
  };
  let dropped = 0;
  for (const e of evs) {
    if (e.type === 'off') {
      const v = st.findIndex(s => s.owner === e.c);
      if (v >= 0) { voices[v].push({ type: 'off', frame: e.frame }); st[v].owner = -1; st[v].ni = -1; }
      continue;
    }
    const n = ir.notes[e.ni];
    const imp = Math.max(...n.frames.slice(0, 4).map(x => x.level * (x.w === 'N' ? 1.3 : 1)));
    if (imp <= 0.004) continue;
    let v = st.findIndex(s => s.owner === e.c);
    if (v < 0) v = st.findIndex(s => levelAt(s.ni, e.frame) < 0.01);
    if (v < 0) {
      let low = 0;
      for (let i = 1; i < nV; i++) if (levelAt(st[i].ni, e.frame) < levelAt(st[low].ni, e.frame)) low = i;
      if (levelAt(st[low].ni, e.frame) * 1.15 < imp) v = low;
    }
    if (v < 0) { dropped++; continue; }
    st[v].owner = e.c; st[v].ni = e.ni;
    voices[v].push({ type: 'note', ni: e.ni, frame: e.frame });
  }
  return { voices, dropped };
}

// ---------- main ----------
export function irToSng(ir, { voiceMode = 'mono', gateTimer = 2, tuning = 'zx', name, author } = {}) {
  const warnings = [];
  const a4 = tuning === '440' ? 0 : ir.a4;
  const ft = gtFreqTable(a4 || 0);
  const grid = ir.grid;
  const nRows = grid.length;
  const frameToRow = new Int32Array(ir.totalFrames + 1);
  { let r = 0; for (let f = 0; f <= ir.totalFrames; f++) { while (r + 1 < nRows && grid[r + 1].frame <= f) r++; frameToRow[f] = r; } }
  const rowEnd = (r) => (r + 1 < nRows ? grid[r + 1].frame : ir.totalFrames);
  // GoatTracker reads the next row when tick == gatetimer: rows must be longer than the gate timer
  const minSpeed = Math.max(2, Math.min(...grid.map(g => g.speed)));
  if (gateTimer > 0 && gateTimer >= minSpeed) {
    warnings.push({ de: `Hard-Restart auf ${minSpeed - 1} Frame(s) verkürzt (Geschwindigkeit ${minSpeed}).`, en: `Hard restart shortened to ${minSpeed - 1} frame(s) (speed ${minSpeed}).` });
    gateTimer = minSpeed - 1;
  }

  // ---- instruments ----
  const peakMed = ir.sounds.map((snd) => {
    const pk = snd.notes.map(ni => { let p = 0; const fr = ir.notes[ni].frames; for (let i = 0; i < Math.min(8, fr.length); i++) p = Math.max(p, fr[i].level); return p; }).sort((a, b) => a - b);
    return pk.length ? pk[pk.length >> 1] : 1;
  });
  const models = ir.sounds.map((snd, i) => soundModel(snd, peakMed[i]));
  const used = ir.sounds.map(s => s.uses);
  // identical models share an instrument
  const sig = models.map((m, i) => JSON.stringify([m.rows.slice(0, 48).map(rowKey), m.R, m.A, Math.min(m.h, 999)]));
  const order = ir.sounds.map((_, i) => i).sort((a, b) => used[b] - used[a]);
  const instOf = new Int32Array(ir.sounds.length).fill(-1);
  const kept = [];
  const sigToKept = new Map();
  for (const i of order) {
    if (!ir.sounds[i].tmpl && !ir.sounds[i].tmplPorta) continue;
    const k = sigToKept.get(sig[i]);
    if (k !== undefined) { instOf[i] = k; continue; }
    if (kept.length < MAX_INSTR) { sigToKept.set(sig[i], kept.length); instOf[i] = kept.length; kept.push(i); continue; }
    let best = 0, bd = 1e9;
    kept.forEach((ki, kk) => { const d = modelDist(models[i], models[ki]); if (d < bd) { bd = d; best = kk; } });
    instOf[i] = best;
  }
  if (ir.sounds.length > kept.length && kept.length >= MAX_INSTR) warnings.push({ de: `${ir.sounds.length} Klänge, aber nur ${MAX_INSTR} Instrumente: ähnliche Klänge wurden zusammengelegt.`, en: `${ir.sounds.length} sounds but only ${MAX_INSTR} instruments: similar sounds were merged.` });

  // ---- per note sustain levels ----
  const noteS = ir.notes.map((n) => {
    const m = models[n.snd];
    const hh = Math.max(1, Math.min(isFinite(m.h) ? m.h : 8, 8, n.frames.length));
    let peak = 0;
    for (let i = 0; i < Math.min(16, n.frames.length); i++) peak = Math.max(peak, n.frames[i].level);
    let mean = 0, cnt = 0;
    for (let i = 0; i < hh; i++) { if (n.frames[i].level > 0 || !m.gating) { mean += n.frames[i].level; cnt++; } }
    mean = cnt ? mean / cnt : peak;
    if (m.kind === 'D') return sustainOf(peak * m.Srel);
    const lvl = m.gating ? peak * m.P : Math.max(mean, peak * m.P * 0.85);
    return sustainOf(lvl);
  });
  // instrument default S = most common S of its notes
  const instS = kept.map((_, k) => {
    const arr = [];
    ir.notes.forEach((n, ni) => { if (instOf[n.snd] === k) arr.push(noteS[ni]); });
    return arr.length ? mode(arr) : 15;
  });

  // ---- hard restart style per instrument ----
  // C: no hard restart, firstwave = gate off (1 silent frame); instrument release rate 0 so that the
  //    next attack never hits the ADSR delay bug, the real release rate is set by a wavetable command
  //    right before the gate goes off. Used for sounds that are not quiet (no attack spike problem).
  // B: 1 frame hard restart + hidden attack (test bit frame) for quiet sounds.
  // (a sustain change while the gate is on makes the SID decay to zero, so the release rate cannot be set
  //  by a wavetable command later: style C is only possible for sounds that need no slow release)
  const styleC = kept.map((si, k) => GTUNE.hr === 'M' && models[si].A === 0 && (models[si].R & 15) === 0 && instS[k] >= GTUNE.quietS);
  const instR = kept.map((si, k) => (styleC[k] ? 0 : models[si].R & 15));
  const applyStyle = (m, k) => {
    if (!styleC[k] || !(m.R & 15) || !GTUNE.relCmd) return m;
    if (m.kind === 'H' && isFinite(m.h) && !m.keyoffAt && !m.gating) {
      const at = Math.max(1, Math.min(m.rows.length - 1, m.h - 1));
      if (at < 1 || at >= m.rows.length) return m;
      const rows = m.rows.map(r => ({ ...r }));
      const g = rows[at];
      rows[at] = { wave: 0xF6, pc: g.pc, cmd: true, data: 0xF0 | (m.R & 15), gate: true }; // S=15: no level change while the gate is still on
      // the command frame keeps the waveform of the frame before; the gate goes off after it
      for (let i = at + 1; i < rows.length; i++) if (rows[i].gate) { rows[i].gate = false; rows[i].wave &= 0xFE; }
      return { ...m, rows };
    }
    return m;
  };
  // ---- tables ----
  const nVoicesOut = voiceMode === 'stereo' && ir.channels.length > 3 ? 6 : 3;
  const song = emptySong();
  song.stereo = nVoicesOut === 6;
  song.name = (name ?? ir.title ?? '').slice(0, 32);
  song.author = (author ?? ir.author ?? '').slice(0, 32);
  song.copyright = a4 ? `goattrk2 -G${a4.toFixed(1)}`.slice(0, 32) : 'PT3SNG 0.3';
  const WL = [], WR = [];
  const tableCache = new Map();
  const placeTable = (tb) => {
    const key = tb.L.join(',') + '|' + tb.R.join(',');
    if (tableCache.has(key)) return tableCache.get(key);
    const start = WL.length + 1;
    tb.L.forEach((v, i) => {
      WL.push(v);
      if (v === 0xFF && tb.R[i] !== 0) WR.push(start - 1 + tb.R[i]); else WR.push(tb.R[i]);
    });
    tableCache.set(key, start);
    return start;
  };
  // budget: shorten the templates of rarely used long sounds until everything fits in 255 rows
  const lens = kept.map(i => (ir.sounds[i].tmpl || ir.sounds[i].tmplPorta || []).length);
  const mcache = new Map();
  const modelFor = (k) => {
    const i = kept[k];
    const full = (ir.sounds[i].tmpl || ir.sounds[i].tmplPorta || []);
    if (lens[k] >= full.length) return models[i];
    const key = i + ':' + lens[k];
    if (!mcache.has(key)) mcache.set(key, soundModel({ tmpl: full.slice(0, lens[k]) }, peakMed[i]));
    return mcache.get(key);
  };
  const kmodels = kept.map((_, k) => modelFor(k));
  let tables = kmodels.map((m, k) => buildTable(applyStyle(m, k)));
  const keyOfT = (tb) => tb.L.join(',') + '|' + tb.R.join(',');
  let shortened = 0;
  for (let guard = 0; guard < 2000; guard++) {
    const owners = new Map(); let total = 0;
    tables.forEach((tb, k) => { const key = keyOfT(tb); if (!owners.has(key)) { owners.set(key, []); total += tb.L.length; } owners.get(key).push(k); });
    if (total <= 255) break;
    let worst = -1, ws = -1;
    tables.forEach((tb, k) => {
      if (lens[k] <= 3) return;
      const u = ir.notes.reduce((a, nn) => a, 0) || 0; void u;
      const sc = tb.L.length / Math.sqrt(1 + used[kept[k]]);
      if (sc > ws) { ws = sc; worst = k; }
    });
    if (worst < 0) { warnings.push({ de: 'Wavetable zu groß – nicht alle Instrumente passen.', en: 'Wavetable too large – not all instruments fit.' }); break; }
    lens[worst] = Math.max(3, Math.floor(Math.min(lens[worst], kmodels[worst].n) * 0.7));
    kmodels[worst] = modelFor(worst);
    tables[worst] = buildTable(applyStyle(kmodels[worst], worst));
    shortened++;
  }
  if (shortened) warnings.push({ de: `Wavetable-Platz knapp: ${new Set(lens.map((l, k) => l < (ir.sounds[kept[k]].tmpl || ir.sounds[kept[k]].tmplPorta || []).length ? k : -1)).size - 1} Instrument-Verläufe gekürzt.`, en: 'Wavetable space is tight: some instrument sequences were shortened.' });
  if (GTUNE.hr === 'D') {
    tables = tables.map((tb, k) => {
      if (instS[k] >= GTUNE.quietS) return tb;
      // one silent gate-on frame first: the attack peak is hidden, the note starts at its sustain level
      const L = [0xE9, ...tb.L], R = [0x80, ...tb.R.map((v, i) => (tb.L[i] === 0xFF && v ? v + 1 : v))];
      // first real row must set the pitch explicitly (it already does)
      return { L, R };
    });
  }
  const tablePtrX = 0; void tablePtrX;
  const tablePtr = tables.map(placeTable).map(p => Math.min(255, p));
  if (WL.length > 255) { WL.length = 255; WR.length = 255; }
  song.ltable[GT.WTBL] = WL; song.rtable[GT.WTBL] = WR;
  song.ltable[GT.PTBL] = [0x88, 0xFF]; song.rtable[GT.PTBL] = [0x00, 0x00];
  song.instr = [null];
  kept.forEach((si, k) => {
    const m = kmodels[k];
    const snd = ir.sounds[si];
    song.instr.push({
      ad: (m.A << 4) | (m.D & 15), sr: (instS[k] << 4) | instR[k], wave: tablePtr[k], pulse: 1, filter: 0, speed: 0, vibdelay: 0,
      // M: sounds without release and not quiet skip the hard restart (previous note sounds until the row,
      //    1 silent frame); the others use a 1 frame hard restart and a hidden attack (2 silent frames)
      gatetimer: styleC[k] ? 0x41 : GTUNE.hr === 'A' ? gateTimer : GTUNE.hr === 'B' || GTUNE.hr === 'M' ? 1 : 0x41,
      firstwave: styleC[k] ? 0x08 : (GTUNE.hr === 'A' || GTUNE.hr === 'B' || GTUNE.hr === 'M') ? 0x09 : 0x08,
      name: (snd.name || `I${k + 1}`).slice(0, 16),
    });
  });

  // speed table (STBL): shared
  const SL = [], SR = [];
  const stIndex = new Map();
  const speedEntry = (hi, lo) => {
    const key = (hi << 8) | lo;
    if (stIndex.has(key)) return stIndex.get(key);
    if (SL.length >= 255) {
      // reuse the closest
      let best = 1, bd = 1e9;
      for (let i = 0; i < SL.length; i++) { const v = (SL[i] << 8) | SR[i]; const d = Math.abs(Math.log((v + 1) / (key + 1))); if (d < bd) { bd = d; best = i + 1; } }
      return best;
    }
    SL.push(hi); SR.push(lo);
    stIndex.set(key, SL.length);
    return SL.length;
  };
  // speed 2 needs a funk tempo entry: reserve it before the slides fill the table
  if (grid.some(g => g.speed <= 2)) speedEntry(2, 2);
  // slide speeds on a ~3 % grid keep the table small
  const slideEntry = (speed) => {
    speed = Math.max(1, Math.min(0x7FFF, speed));
    if (speed > 16) speed = Math.pow(1.03, Math.round(Math.log(speed) / Math.log(1.03)));
    speed = Math.max(1, Math.min(0x7FFF, Math.round(speed)));
    return speedEntry(speed >> 8, speed & 0xFF);
  };

  // ---- cells per voice ----
  const { voices, dropped } = assignVoices(ir, nVoicesOut === 6 ? 'stereo' : 'mono');
  if (ir.channels.length > nVoicesOut) warnings.push({ de: `Mischung ${ir.channels.length} → ${nVoicesOut} Stimmen${dropped ? `: ${dropped} leise Noten hatten keinen Platz` : ''}.`, en: `Mixdown ${ir.channels.length} → ${nVoicesOut} voices${dropped ? `: ${dropped} quiet notes had no free voice` : ''}.` });
  const nV = voices.length;
  const cells = Array.from({ length: nV }, () => Array.from({ length: nRows }, () => ({ note: GT.REST, inst: 0, cmds: [] })));
  const addCmd = (v, r, prio, cmd, data) => { if (r >= 0 && r < nRows) cells[v][r].cmds.push({ prio, cmd, data }); };
  let lostSlides = 0;

  for (let v = 0; v < nV; v++) {
    const list = voices[v];
    let lastNoteRow = -1;
    for (let li = 0; li < list.length; li++) {
      const it = list[li];
      const nextFrame = li + 1 < list.length ? list[li + 1].frame : ir.totalFrames;
      const r0 = frameToRow[Math.min(it.frame, ir.totalFrames)];
      if (it.type === 'off') {
        if (r0 === lastNoteRow) continue;
        cells[v][r0].note = GT.KEYOFF;
        addCmd(v, r0, 1, 6, 0x00);
        continue;
      }
      const n = ir.notes[it.ni];
      const k = instOf[n.snd];
      if (k < 0) continue;
      const m = kmodels[k];
      const cell = cells[v][r0];
      if (cell.note !== GT.REST && cell.note !== GT.KEYOFF && r0 === lastNoteRow) continue; // two notes in one row (mixdown)
      cell.note = GT.FIRSTNOTE + Math.max(0, Math.min(GT.LASTNOTE - GT.FIRSTNOTE, n.gtNote));
      lastNoteRow = r0;
      const end = Math.min(n.end, nextFrame);
      const S = noteS[it.ni];
      let curS = S;
      if (n.porta) {
        cell.inst = 0;
      } else {
        cell.inst = k + 1;
        if (S !== instS[k]) addCmd(v, r0, 2, 6, (S << 4) | instR[k]);
      }
      // ---- pitch: slides / portamento per row ----
      const ftOf = (semi) => {
        const lo = Math.floor(semi), fr = semi - lo;
        const a = ft[Math.max(0, Math.min(95, lo))], b = ft[Math.max(0, Math.min(95, lo + 1))];
        return a * Math.pow(b / a, fr);
      };
      const rEnd = frameToRow[Math.max(it.frame, end - 1)];
      for (let r = r0; r <= rEnd; r++) {
        const fs = Math.max(grid[r].frame, it.frame), fe = Math.min(rowEnd(r), end);
        if (fe <= fs) continue;
        const T = rowEnd(r) - grid[r].frame;
        const i0 = fs - n.frame, i1 = Math.min(fe - n.frame, n.frames.length - 1);
        const fr0 = n.frames[i0], fr1 = n.frames[i1];
        if (!fr0 || !fr1) continue;
        if (n.porta) {
          if (fr0.ps == null || fr1.ps == null) continue;
          const target = n.gtNote;
          // pitch in GT semitones: actual sounding semitone (incl. slide) relative to target
          const a = fr0.ps, b = (i1 + 1 < n.frames.length && n.frames[i1 + 1].ps != null) ? n.frames[i1 + 1].ps : fr1.ps;
          const dF = Math.abs(ftOf(b) - ftOf(a));
          const nEff = Math.max(1, T - 1);
          if (Math.abs(b - a) > 0.02 || r === r0) {
            const sp = dF / nEff;
            if (sp >= 0.5) addCmd(v, r, 3, 3, slideEntry(sp));
            else if (r === r0) addCmd(v, r, 3, 3, 0); // tie
          }
          void target;
          continue;
        }
        // gliss / envelope slide: slide cents at row start and end
        const nxt = (i1 + 1 < n.frames.length) ? n.frames[i1 + 1] : fr1;
        const c0 = fr0.sc || 0, c1 = nxt.sc || 0;
        if (Math.abs(c1 - c0) < 3) continue;
        const base = n.gtNote + (fr0.rel ? Math.round(fr0.rel) : 0);
        const F0 = ftOf(base + c0 / 100), F1 = ftOf(base + c1 / 100);
        const nEff = Math.max(1, (r === r0 ? T - 2 : T - 1));
        const sp = Math.abs(F1 - F0) / nEff;
        if (sp < 0.5) continue;
        addCmd(v, r, 3, F1 > F0 ? 1 : 2, slideEntry(sp));
      }
      // ---- hold end by pattern key-off ----
      if (m.keyoffAt && !n.porta) {
        const target = it.frame + 1 + m.keyoffAt;
        if (target < end - 1) {
          let r = frameToRow[Math.min(target, ir.totalFrames)];
          if (r + 1 < nRows && Math.abs(grid[r + 1].frame - 2 - target) < Math.abs(grid[r].frame - 2 - target)) r++;
          if (r > r0 && grid[r].frame < end && cells[v][r].note === GT.REST) {
            cells[v][r].note = GT.KEYOFF;
            if (styleC[k] && (m.R & 15)) addCmd(v, r, 1, 6, 0xF0 | (m.R & 15));
          }
        }
      }
      // ---- mid-note volume drops ----
      if (!m.gating) {
        for (let r = r0 + 1; r <= rEnd; r++) {
          const fs = grid[r].frame, fe = Math.min(rowEnd(r), end);
          if (fe <= fs) continue;
          const iA = fs - n.frame;
          if (iA >= m.h) break; // already released
          let s = 0, c = 0;
          for (let i = iA; i < fe - n.frame && i < n.frames.length; i++) { s += n.frames[i].level; c++; }
          if (!c) continue;
          const newS = sustainOf(s / c);
          if (newS < curS - 1 && newS < curS * 0.7) { addCmd(v, r, 1, 6, (newS << 4) | instR[k]); curS = newS; }
        }
      }
    }
  }

  // ---- speed commands (global) ----
  const speedCmd = (s) => {
    if (s > 0x7F) warnings.push({ de: `Geschwindigkeit ${s} ist für GoatTracker zu groß – 127 wird verwendet.`, en: `Speed ${s} is too large for GoatTracker – 127 is used.` });
    if (s >= 3) return { cmd: 0x0F, data: Math.min(0x7F, s) };
    if (s === 2) return { cmd: 0x0E, data: speedEntry(2, 2) };
    warnings.push({ de: 'Geschwindigkeit 1 gibt es in GoatTracker nicht – es wird 2 verwendet.', en: 'Speed 1 does not exist in GoatTracker – 2 is used.' });
    return { cmd: 0x0E, data: speedEntry(2, 2) };
  };
  const placeGlobal = (r, c) => {
    // a voice without command on that row, preferably without note
    let best = 0, bestScore = -Infinity;
    for (let v = 0; v < nV; v++) {
      const cl = cells[v][r];
      const score = (cl.cmds.length ? 0 : 4) + (cl.note === GT.REST ? 2 : 0) - (cl.cmds.length ? Math.max(...cl.cmds.map(x => x.prio)) : 0);
      if (score > bestScore) { bestScore = score; best = v; }
    }
    cells[best][r].cmds.push({ prio: 9, cmd: c.cmd, data: c.data });
  };
  const lastSpeed = grid[nRows - 1].speed;
  for (let r = 0; r < nRows; r++) {
    const s = grid[r].speed;
    const prev = r === 0 ? -1 : grid[r - 1].speed;
    const loopEntry = grid[r].pos === ir.loopPos && grid[r].row === 0 && s !== lastSpeed;
    if (r === 0 || s !== prev || loopEntry) placeGlobal(r, speedCmd(s));
  }

  // ---- resolve one command per cell ----
  for (let v = 0; v < nV; v++) for (let r = 0; r < nRows; r++) {
    const cl = cells[v][r];
    if (!cl.cmds.length) { cl.cmd = 0; cl.data = 0; continue; }
    cl.cmds.sort((a, b) => b.prio - a.prio);
    cl.cmd = cl.cmds[0].cmd; cl.data = cl.cmds[0].data;
    if (cl.cmds.some(x => x.prio === 3) && cl.cmds[0].prio !== 3) lostSlides++;
  }
  if (lostSlides) warnings.push({ de: `${lostSlides} Zeilen: Slide wich einem Tempo-Befehl.`, en: `${lostSlides} rows: a slide gave way to a tempo command.` });

  // ---- patterns per position (split > 128 rows), dedupe, orderlists ----
  const posRows = [];
  grid.forEach((g, r) => { if (!posRows.length || g.pos !== grid[r - 1].pos || g.row === 0 && r > 0) posRows.push({ pos: g.pos, rows: [] }); posRows[posRows.length - 1].rows.push(r); });
  const patMap = new Map();
  song.patterns = [];
  const orders = Array.from({ length: nV }, () => []);
  let loopIdx = -1;
  posRows.forEach((pr, pi) => {
    if (pr.pos === ir.loopPos && loopIdx < 0) loopIdx = orders[0].length;
    for (let c0 = 0; c0 < pr.rows.length; c0 += 128) {
      const chunk = pr.rows.slice(c0, c0 + 128);
      for (let v = 0; v < nV; v++) {
        const rows = chunk.map(r => { const c = cells[v][r]; return [c.note, c.inst, c.cmd, c.data]; });
        const key = rows.map(x => x.join(',')).join(';');
        let idx = patMap.get(key);
        if (idx === undefined) { idx = song.patterns.length; patMap.set(key, idx); song.patterns.push(rows); }
        orders[v].push(idx);
      }
    }
    void pi;
  });
  if (loopIdx < 0) loopIdx = 0;
  if (song.patterns.length > GT.MAX_PATT) warnings.push({ de: `${song.patterns.length} Patterns – GoatTracker erlaubt nur ${GT.MAX_PATT}.`, en: `${song.patterns.length} patterns – GoatTracker allows only ${GT.MAX_PATT}.` });
  // orderlists with repeat compression, restart position fixed up
  const compress = (ord) => {
    const out = []; let loopAt = 0;
    for (let i = 0; i < ord.length;) {
      if (i === loopIdx) loopAt = out.length;
      let j = i + 1;
      while (j < ord.length && ord[j] === ord[i] && j - i < 16 && !(j === loopIdx)) j++;
      const cnt = j - i;
      if (cnt > 1) out.push(GT.REPEAT + cnt - 1);
      out.push(ord[i]);
      i = j;
    }
    return { out, loopAt };
  };
  const ol = orders.map(o => {
    const c = o.length > 200 ? compress(o) : { out: o.slice(), loopAt: loopIdx };
    return [...c.out, GT.LOOPSONG, c.loopAt];
  });
  if (ol.some(o => o.length - 2 > GT.MAX_SONGLEN)) warnings.push({ de: 'Orderlist länger als 254 Einträge.', en: 'Orderlist longer than 254 entries.' });
  song.songs = [ol];
  song.ltable[GT.STBL] = SL; song.rtable[GT.STBL] = SR;
  song.a4 = a4;

  const stats = {
    voices: nV, instruments: kept.length, sounds: ir.sounds.length, patterns: song.patterns.length,
    wavetable: WL.length, speedtable: SL.length, rows: nRows, a4: a4 ? a4.toFixed(1) : '440',
  };
  return { song, warnings, stats, instOf, models };
}

