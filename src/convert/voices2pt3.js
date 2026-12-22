// Voice frames (50 Hz) -> structured PT3, v0.3
// Used for SID -> PT3, SNG -> PT3 and AY (.ay) -> PT3.
//
// A voice frame: { on, noise, pitch (semitones, MIDI numbering, A-4 = 69), level (0..1 linear), onset }
//  1. notes: onsets (gate edges / level attacks) plus legato jumps; slides stay inside the note
//  2. grid: known row starts (GoatTracker) or detected speed (also alternating "funk" speeds)
//  3. per note: base note in the chosen PT3 note table, ornament (semitone offsets per frame),
//     sample (tone/noise mixer + amplitude shape of the first frames), volume per note and per row,
//     glissando command per row for slides/portamento
//  4. patterns (64 rows, split at the loop start), positions, de-duplication, PT3 writer

import { pt3NoteTable, ZX_AY_CLOCK, PT3_VOL_35 } from '../engine/pt3.js';
import { AY_DAC } from '../engine/ay.js';
import { findLoop } from './pt3ir.js';
import { writePT3 } from './pt3write.js';

const W = (de, en) => ({ de, en });
const DACN = AY_DAC.map(v => v / AY_DAC[15]);
const ampOfLevel = (lv) => { // linear level -> AY amplitude index (log DAC)
  if (lv < DACN[1] * 0.55) return 0;
  let best = 1, bd = 1e9;
  for (let a = 1; a < 16; a++) { const d = Math.abs(Math.log(DACN[a]) - Math.log(lv)); if (d < bd) { bd = d; best = a; } }
  return best;
};
const freqOfSemi = (s) => 440 * Math.pow(2, (s - 69) / 12);
const periodOfSemi = (s) => ZX_AY_CLOCK / (16 * freqOfSemi(s));

// ---------- grid ----------
export function detectGrid(onsets, totalFrames) {
  if (onsets.length < 4) return { starts: Array.from({ length: Math.ceil(totalFrames / 6) }, (_, i) => i * 6), speed: 6 };
  // onsets close to a grid line (players often start a note 1 frame late: hard restart, gate timing)
  const fracNear = (fn) => { let c = 0, c0 = 0; for (const o of onsets) { const d = fn(o); if (d === 0) c0++; if (d <= 1) c++; } return { f1: c / onsets.length, f0: c0 / onsets.length }; };
  const dist = (o, p, s) => { const m = ((o - p) % s + s) % s; return Math.min(m, s - m); };
  let best = null;
  const cands = [];
  for (let s = 3; s <= 24; s++) {
    let bp = 0, bf = { f1: 0, f0: 0 };
    for (let p = 0; p < s; p++) { const f = fracNear(o => dist(o, p, s)); if (f.f1 + f.f0 * 0.01 > bf.f1 + bf.f0 * 0.01) { bf = f; bp = p; } }
    cands.push({ s, p: bp, ...bf });
    if (bf.f1 >= 0.85) best = { s, p: bp, f: bf.f1 };
  }
  if (!best) { const c = cands.filter(x => x.s <= 8).sort((a, b) => b.f1 - a.f1)[0]; best = { s: c.s, p: c.p, f: c.f1 }; }
  // alternating speeds (funk tempo): rows of a and b frames
  let funk = null;
  for (let a = 2; a <= 12; a++) for (let b = 2; b <= 12; b++) {
    if (a === b) continue;
    const per = a + b;
    if (per / 2 <= best.s) continue;
    for (let p = 0; p < per; p++) {
      const f = fracNear(o => { const m = ((o - p) % per + per) % per; return Math.min(Math.abs(m), Math.abs(m - a), Math.abs(per - m)); }).f1;
      if (f >= 0.9 && (!funk || per > funk.a + funk.b)) funk = { a, b, p, f };
    }
  }
  const starts = [];
  if (funk) {
    // row at phase p has length a, the row before it length b
    const back = [];
    let t = funk.p, alt = 1;
    while (t - (alt ? funk.b : funk.a) >= 0) { t -= alt ? funk.b : funk.a; back.push(t); alt ^= 1; }
    back.reverse().forEach(x => starts.push(x));
    for (let u = funk.p, al = 0; u < totalFrames; al ^= 1) { starts.push(u); u += al ? funk.b : funk.a; }
    return { starts, speed: funk.a, funk };
  }
  for (let t = best.p % best.s; t < totalFrames; t += best.s) starts.push(t);
  return { starts, speed: best.s };
}

// ---------- notes ----------
function segmentNotes(vf, rowLen) {
  const notes = [];
  let cur = null;
  const close = (f) => { if (cur) { cur.end = f; notes.push(cur); cur = null; } };
  const minRun = Math.max(3, Math.min(rowLen, 6));
  for (let f = 0; f < vf.length; f++) {
    const x = vf[f];
    if (!x.on) {
      if (cur && x.level <= 0.004) {
        // keep short silences inside the note (they become sample frames), close after a while
        if (f - cur.lastOn > 8) close(cur.lastOn + 1);
      }
      if (cur) cur.frames.push(x);
      continue;
    }
    let start = x.onset || !cur;
    if (!start && cur && !x.noise && x.pitch != null) {
      // legato jump: new stable pitch after a stable pitch
      const prev = vf[f - 1];
      if (prev && prev.on && !prev.noise && prev.pitch != null && Math.abs(x.pitch - prev.pitch) >= 0.8) {
        let a = 0, b = 0;
        for (let i = f - 1; i >= cur.start && vf[i].on && vf[i].pitch != null && Math.abs(vf[i].pitch - prev.pitch) < 0.3; i--) a++;
        for (let i = f; i < vf.length && vf[i].on && vf[i].pitch != null && Math.abs(vf[i].pitch - x.pitch) < 0.3; i++) b++;
        if (a >= minRun && b >= minRun) start = true;
      }
    }
    if (start) { close(f); cur = { start: f, frames: [], lastOn: f }; }
    cur.frames.push(x);
    cur.lastOn = f;
  }
  close(vf.length);
  for (const n of notes) n.frames = n.frames.slice(0, n.end - n.start);
  return notes;
}

// ---------- main ----------
// voices: array of voice frame arrays (3 or 6); opts: {title, author, rowStarts?, loopFrame?, patLen?}
export function voicesToPT3(voices, { title = '', author = '', rowStarts, loopFrame = -1, loopRow: loopRowIn = -1, bounds: boundsIn, patLen = 64 } = {}) {
  const warnings = [];
  const nFrames = Math.max(...voices.map(v => v.length));
  // --- notes per voice ---
  let rowLenGuess = 6;
  const onsetsAll = [];
  const allNotes = voices.map((vf) => segmentNotes(vf, rowLenGuess));
  allNotes.forEach(ns => ns.forEach(n => onsetsAll.push(n.start)));
  onsetsAll.sort((a, b) => a - b);
  const grid = rowStarts ? { starts: rowStarts.slice(), speed: (rowStarts[1] - rowStarts[0]) || 6 } : detectGrid(onsetsAll, nFrames);
  let starts = grid.starts.filter(x => x < nFrames);
  if (!starts.length) starts = [0];
  if (starts[0] > 0 && starts[0] < 30) starts.unshift(0); // short lead-in row
  const nRows = starts.length;
  const rowOfFrame = new Int32Array(nFrames + 1);
  { let r = 0; for (let f = 0; f <= nFrames; f++) { while (r + 1 < nRows && starts[r + 1] <= f) r++; rowOfFrame[f] = r; } }
  // nearest row start for an onset
  const rowNear = (f) => { const r = rowOfFrame[Math.min(f, nFrames)]; if (r + 1 < nRows && starts[r + 1] - f < f - starts[r]) return r + 1; return r; };
  const rowFrames = (r) => (r + 1 < nRows ? starts[r + 1] : nFrames) - starts[r];

  // --- tone table: best fit of all note pitches ---
  const pitches = [];
  allNotes.forEach(ns => ns.forEach(n => { const p = n.frames.find(x => x.on && !x.noise && x.pitch != null); if (p) pitches.push(p.pitch); }));
  let toneTable = 2, bestErr = Infinity, NT = null;
  for (let t = 0; t < 4; t++) {
    const nt = pt3NoteTable(t, 6);
    let e = 0;
    for (const p of pitches.slice(0, 4000)) { const per = periodOfSemi(p); let bd = 1e9; for (let i = 0; i < 96; i++) { const d = Math.abs(1200 * Math.log2(nt[i] / per)); if (d < bd) bd = d; } e += bd * bd; }
    if (e < bestErr) { bestErr = e; toneTable = t; NT = nt; }
  }
  if (!NT) NT = pt3NoteTable(toneTable, 6);
  const noteOfSemi = (s) => { const per = periodOfSemi(s); let best = 0, bd = 1e9; for (let i = 0; i < 96; i++) { const d = Math.abs(Math.log(NT[i] / per)); if (d < bd) { bd = d; best = i; } } return best; };
  const noisePeriodOf = (semi) => Math.max(1, Math.min(31, Math.round(6923 / Math.max(50, freqOfSemi(semi)))));

  // --- per note analysis ---
  const smpList = [null]; const smpMap = new Map();
  const ornList = [{ loop: 0, offsets: [0] }]; const ornMap = new Map([['0', 0]]);
  const smpUse = [0], ornUse = [0];
  const SMP_FRAMES = 32;
  const cells = voices.map(() => Array.from({ length: nRows }, () => ({})));
  const pending = [];
  let glissCount = 0;
  allNotes.forEach((ns, v) => {
    let lastRowUsed = -1;
    for (const n of ns) {
      const fr = n.frames;
      const firstOn = fr.findIndex(x => x.on);
      if (firstOn < 0) continue;
      let r0 = rowNear(n.start);
      if (r0 <= lastRowUsed) r0 = lastRowUsed + 1;
      if (r0 >= nRows) continue;
      lastRowUsed = r0;
      const tonal = fr.filter(x => x.on && !x.noise && x.pitch != null);
      const basePitch = tonal.length ? tonal[0].pitch : (fr[firstOn].pitch ?? 60);
      const note = noteOfSemi(basePitch);
      const baseSemi = 69 + 12 * Math.log2((ZX_AY_CLOCK / (16 * NT[note])) / 440);
      // peak level -> note volume
      let peak = 0; for (let i = 0; i < Math.min(8, fr.length); i++) peak = Math.max(peak, fr[i].level);
      const vol = Math.max(1, ampOfLevel(peak));
      // sample frames: mixer + amplitude relative to the peak
      const L = Math.min(SMP_FRAMES, fr.length);
      const sframes = [];
      const orn = [];
      let noiseSemi = null;
      for (let i = 0; i < L; i++) {
        const x = fr[i];
        const amp = x.on && peak > 0 ? ampOfLevel(x.level / peak) : 0;
        sframes.push({ amp, tone: x.on && !x.noise, noise: x.on && !!x.noise, ton: 0 });
        if (x.on && x.noise && noiseSemi == null) noiseSemi = x.noisePitch ?? x.pitch;
        orn.push(x.on && !x.noise && x.pitch != null ? x.pitch : null);
      }
      // jumps (>= 0.6 semitones per frame) belong to the ornament, slow changes are slides (glissando)
      let drift = 0, prevP = null;
      const driftAt = [];
      for (let i = 0; i < fr.length; i++) {
        const x = fr[i];
        if (x.on && !x.noise && x.pitch != null) {
          if (prevP != null && Math.abs(x.pitch - prevP) < 0.6) drift += x.pitch - prevP;
          prevP = x.pitch;
        }
        driftAt.push(drift);
        if (i < orn.length && orn[i] != null) orn[i] = Math.round(orn[i] - baseSemi - drift);
      }
      // ornament: fill gaps, loop detection
      let lastO = 0; const offs = orn.map(o => (o == null ? lastO : (lastO = Math.max(-36, Math.min(36, o)))));
      const ol = findLoop(offs);
      const oArr = offs.slice(0, ol.start + ol.period);
      const allZero = oArr.every(o => o === 0);
      let ornIdx = 0;
      if (!allZero) {
        const key = oArr.join(',') + '@' + ol.start;
        if (!ornMap.has(key)) { ornMap.set(key, ornList.length); ornList.push({ loop: ol.start, offsets: oArr }); ornUse.push(0); }
        ornIdx = ornMap.get(key);
        ornUse[ornIdx]++;
      }
      // sample: assigned after all notes are known (prefix-compatible shapes share a sample)
      const sk = sframes.map(f => `${f.amp}${f.tone ? 't' : ''}${f.noise ? 'n' : ''}`);
      const sl = findLoop(sk);
      const sArr = sframes.slice(0, sl.start + sl.period);
      const smpIdx = -1;
      const c = cells[v][r0];
      c.note = note; c.smp = smpIdx; c.orn = ornIdx; c.vol = vol; c.peak = peak;
      pending.push({ c, frames: sframes, loop: sl.start, len: sl.start + sl.period });
      if (noiseSemi != null) c.noise = noisePeriodOf(noiseSemi);
      // ---- per row: volume following the real level, glissando following the real pitch ----
      const endRow = rowOfFrame[Math.min(n.end - 1, nFrames)];
      let curVol = vol;
      for (let r = r0 + 1; r <= endRow && r < nRows; r++) {
        const fs = starts[r] - n.start, fe = Math.min(fs + rowFrames(r), fr.length);
        if (fs >= fr.length) break;
        // expected level from the sample (looping) at curVol
        let act = 0, exp = 0, cnt = 0;
        for (let i = fs; i < fe; i++) {
          act += fr[i].on ? fr[i].level : 0;
          const si = i < sArr.length ? i : (sl.start + ((i - sl.start) % sl.period));
          exp += DACN[PT3_VOL_35[curVol][sArr[Math.min(si, sArr.length - 1)].amp]] || 0;
          cnt++;
        }
        if (!cnt) continue;
        act /= cnt; exp /= cnt;
        if (act < 0.006 && exp > 0.02) { cells[v][r].off = true; break; }
        if (exp > 0 && Math.abs(Math.log((act + 1e-3) / (exp + 1e-3))) > 0.45) {
          // new volume so that the sample's current amplitude gives the actual level
          const si = Math.min(fs < sArr.length ? fs : sl.start + ((fs - sl.start) % sl.period), sArr.length - 1);
          const a = sArr[si].amp || 15;
          let bv = curVol, bd = 1e9;
          for (let vv = 1; vv < 16; vv++) { const d = Math.abs(Math.log((DACN[PT3_VOL_35[vv][a]] || 1e-3) / (act + 1e-3))); if (d < bd) { bd = d; bv = vv; } }
          if (bv !== curVol) { cells[v][r].vol = bv; curVol = bv; }
        }
      }
      // note ends in silence before the next note: note off
      {
        let lastOn = -1;
        for (let i = fr.length - 1; i >= 0; i--) if (fr[i].on && fr[i].level > 0.006) { lastOn = i; break; }
        const offF = n.start + lastOn + 1;
        if (lastOn >= 0 && offF < nFrames) {
          let ro = rowNear(offF);
          if (ro <= r0) ro = r0 + 1;
          const nextStartRow = ro < nRows ? ro : -1;
          if (nextStartRow > 0 && !cells[v][ro].note && !cells[v][ro].off) {
            // only if the voice stays silent until that row's end or the next note
            let silent = true;
            for (let f2 = starts[ro]; f2 < Math.min(nFrames, starts[ro] + rowFrames(ro)); f2++) { const x = voices[v][f2]; if (x && x.on && x.level > 0.006 && !x.onset) { silent = false; break; } }
            if (silent) cells[v][ro].off = true;
          }
        }
      }
      // slides: residual pitch (actual - ornament) trend per row -> glissando (period units per frame)
      let slideActive = false;
      for (let r = r0; r <= endRow && r < nRows; r++) {
        const fs = Math.max(0, starts[r] - n.start), fe = Math.min(starts[r] - n.start + rowFrames(r), fr.length - 1);
        if (fe - fs < 1) continue;
        const a = fr[fs], b = fr[fe];
        if (!a || !b || !a.on || !b.on || a.noise || b.noise || a.pitch == null || b.pitch == null) continue;
        const da = driftAt[fs], db = driftAt[fe];
        const dPer = periodOfSemi(baseSemi + db) - periodOfSemi(baseSemi + da);
        const perFrame = dPer / Math.max(1, fe - fs);
        if (Math.abs(db - da) < 0.12) {
          if (slideActive) { cells[v][r].gliss = { delay: 1, step: 0 }; slideActive = false; }
          continue;
        }
        let delay = 1, step = Math.round(perFrame);
        if (Math.abs(perFrame) < 1) { delay = Math.max(1, Math.min(15, Math.round(1 / Math.abs(perFrame)))); step = Math.sign(perFrame); }
        if (!step) continue;
        cells[v][r].gliss = { delay, step };
        slideActive = true; glissCount++;
      }
    }
  });
  // ---- samples: longest first, shorter notes reuse a sample whose start matches theirs ----
  pending.sort((a, b) => b.frames.length - a.frames.length);
  const fEq = (x, y) => x.tone === y.tone && x.noise === y.noise && Math.abs(x.amp - y.amp) <= 1;
  for (const p of pending) {
    let found = -1;
    for (let i = 1; i < smpList.length && found < 0; i++) {
      const sm = smpList[i], ref = sm.full;
      const n = Math.min(p.frames.length, ref.length);
      let ok = true;
      for (let j = 0; j < n && ok; j++) if (!fEq(p.frames[j], ref[j])) ok = false;
      if (ok) found = i;
    }
    if (found < 0) {
      found = smpList.length;
      smpList.push({ loop: p.loop, frames: p.frames.slice(0, p.len), full: p.frames });
      smpUse.push(0);
    }
    smpUse[found]++;
    p.c.smp = found;
  }
  if (glissCount) warnings.push(W(`${glissCount} Zeilen mit Glissando (Slides/Portamento).`, `${glissCount} rows with glissando (slides/portamento).`));

  // ---- limits: 31 samples, 15 ornaments (keep the most used, map the rest to the nearest) ----
  const remap = (list, use, max, dist) => {
    const idx = list.map((_, i) => i).filter(i => i > 0).sort((a, b) => use[b] - use[a]);
    const keep = idx.slice(0, max), map = new Map();
    keep.forEach((o, i) => map.set(o, i + 1));
    for (const o of idx.slice(max)) {
      let best = keep[0], bd = Infinity;
      for (const kk of keep) { const d = dist(list[o], list[kk]); if (d < bd) { bd = d; best = kk; } }
      map.set(o, map.get(best));
    }
    return { list: [list[0], ...keep.map(i => list[i])], map, dropped: idx.length - keep.length };
  };
  const smpAt = (sm, i) => { const n = sm.frames.length; if (i < n) return sm.frames[i]; const lp = Math.min(sm.loop, n - 1); return sm.frames[lp + ((i - lp) % Math.max(1, n - lp))]; };
  const smpDist = (a, b) => {
    let d = 0;
    for (let i = 0; i < 48; i++) {
      const x = smpAt(a, i), y = smpAt(b, i), w = i < 8 ? 1.5 : 1;
      d += w * (Math.abs(x.amp - y.amp) + (x.tone !== y.tone ? 8 : 0) + (x.noise !== y.noise ? 8 : 0));
    }
    return d;
  };
  const ornDist = (a, b) => { let d = 0; for (let i = 0; i < 16; i++) d += Math.abs(a.offsets[Math.min(i, a.offsets.length - 1)] - b.offsets[Math.min(i, b.offsets.length - 1)]); return d; };
  const S = remap(smpList, smpUse, 31, smpDist);
  const O = remap(ornList, ornUse, 15, ornDist);
  if (S.dropped) warnings.push(W(`${smpList.length - 1} Klänge, PT3 erlaubt 31 Samples: ähnliche wurden zusammengelegt.`, `${smpList.length - 1} sounds, PT3 allows 31 samples: similar ones were merged.`));
  if (O.dropped) warnings.push(W(`${ornList.length - 1} Arpeggios, PT3 erlaubt 15 Ornamente: ähnliche wurden zusammengelegt.`, `${ornList.length - 1} arpeggios, PT3 allows 15 ornaments: similar ones were merged.`));
  for (const vc of cells) for (const c of vc) {
    if (c.smp) c.smp = S.map.get(c.smp) || 1;
    if (c.orn) c.orn = O.map.get(c.orn) || 0;
  }

  // ---- speed per row ----
  const rowSpeed = Array.from({ length: nRows }, (_, r) => Math.max(1, Math.min(255, rowFrames(r))));
  const nChips = voices.length > 3 ? 2 : 1;
  // speed changes go into chip 0, channel with fewest effects
  for (let r = 0; r < nRows; r++) {
    if (r > 0 && rowSpeed[r] === rowSpeed[r - 1]) continue;
    let ch = 0;
    for (let k = 0; k < 3; k++) if (!cells[k][r].gliss) { ch = k; break; }
    cells[ch][r].speed = rowSpeed[r];
  }
  // ---- patterns: split at the loop start, then patLen rows ----
  let loopRow = loopRowIn >= 0 ? loopRowIn : loopFrame >= 0 ? rowNear(loopFrame) : -1;
  if (loopRow >= nRows) loopRow = -1;
  const bounds = [];
  const pushChunks = (a, b) => { for (let r = a; r < b; r += patLen) bounds.push([r, Math.min(b, r + patLen)]); };
  if (boundsIn && boundsIn.length) {
    // known pattern starts (GoatTracker channel 1), longer patterns are split
    const bs = [...new Set([...boundsIn, ...(loopRow > 0 ? [loopRow] : [])])].filter(x => x < nRows).sort((a, b) => a - b);
    bs.forEach((a, i) => pushChunks(a, i + 1 < bs.length ? bs[i + 1] : nRows));
  } else if (loopRow > 0) { pushChunks(0, loopRow); pushChunks(loopRow, nRows); } else pushChunks(0, nRows);
  const loopPosIdx = loopRow > 0 ? bounds.findIndex(b => b[0] === loopRow) : 0;
  // loop entry: speed / volume / sample state must be explicit at the loop target
  if (loopRow > 0) {
    const sp = rowSpeed[loopRow];
    if (!cells.some(vc => vc[loopRow].speed)) { let ch = 0; for (let k = 0; k < 3; k++) if (!cells[k][loopRow].gliss) { ch = k; break; } cells[ch][loopRow].speed = sp; }
  }
  const chips = [];
  for (let ci = 0; ci < nChips; ci++) {
    const patMap = new Map(); const patterns = []; const positions = [];
    for (const [a, b] of bounds) {
      const rows = [];
      for (let r = a; r < b; r++) rows.push([0, 1, 2].map(k => { const vc = cells[ci * 3 + k]; return vc ? vc[r] : {}; }));
      // first row of every pattern repeats speed so positions can be reordered/looped safely
      if (ci === 0 && !rows[0].some(c => c.speed)) { const k = rows[0].findIndex(c => !c.gliss); rows[0][k < 0 ? 0 : k] = { ...rows[0][k < 0 ? 0 : k], speed: rowSpeed[a] }; }
      const key = JSON.stringify(rows);
      let idx = patMap.get(key);
      if (idx === undefined) { idx = patterns.length; patMap.set(key, idx); patterns.push({ len: rows.length, rows }); }
      positions.push(idx);
    }
    chips.push({ patterns, positions, loop: Math.max(0, loopPosIdx), speed: rowSpeed[0] });
  }
  if (chips[0].patterns.length > 84) warnings.push(W(`${chips[0].patterns.length} Patterns – PT3 erlaubt 85. Der Song wurde gekürzt.`, `${chips[0].patterns.length} patterns – PT3 allows 85. The song was shortened.`));
  for (const c of chips) {
    if (c.patterns.length > 84) {
      const keepPos = c.positions.findIndex(p => p >= 84);
      c.positions = c.positions.slice(0, keepPos);
      c.patterns = c.patterns.slice(0, 84);
      if (c.loop >= c.positions.length) c.loop = 0;
    }
    if (c.positions.length > 255) { c.positions = c.positions.slice(0, 255); if (c.loop >= 255) c.loop = 0; }
  }
  // samples: frames with ton 0, envelope off
  const track = { title, author, toneTable, chips, samples: S.list, ornaments: O.list, speed: rowSpeed[0] };
  const bytes = writePT3(track);
  return {
    bytes, warnings,
    stats: { rows: nRows, speed: grid.funk ? `${grid.funk.a}/${grid.funk.b}` : grid.speed, patterns: chips[0].patterns.length, positions: chips[0].positions.length,
      samples: S.list.length - 1, ornaments: O.list.length - 1, toneTable, chips: nChips, loopPos: chips[0].loop },
  };
}
