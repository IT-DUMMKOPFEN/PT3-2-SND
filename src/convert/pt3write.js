// Structured PT3 writer (Pro Tracker 3.6 format, opens in Vortex Tracker II).
// Input "track": {
//   title, author, toneTable, chips: [ { patterns: [ {len, rows:[ [cell,cell,cell] ] } ], positions:[patIdx], loop } ],
//   samples: [null, {loop, frames:[{amp, tone, noise, ton, noiseAdd}]}] (1..31),
//   ornaments: [ {loop, offsets:[]} ] (0..15, 0 = none),
//   speed }
// cell: { note?: 0..95, off?: true, smp?: 1..31, orn?: 0..15, vol?: 1..15, noise?: 0..31,
//         gliss?: {delay, step}, porta?: {delay, step}, speed?: n }

const HDR_TS_NONE = 0x20;

function sampleBytes(s) {
  const out = [];
  const frames = s.frames.length ? s.frames : [{ amp: 0, tone: false, noise: false, ton: 0 }];
  out.push(Math.min(frames.length - 1, Math.max(0, s.loop | 0)), frames.length);
  for (const f of frames) {
    const na = (f.noiseAdd || 0) & 0x1F;
    const b0 = (na << 1) | 1; // bit0 = 1: envelope off
    const b1 = (f.amp & 15) | (f.tone ? 0 : 0x10) | (f.noise ? 0 : 0x80);
    const ton = (f.ton || 0) & 0xFFFF;
    out.push(b0 & 0xFF, b1 & 0xFF, ton & 0xFF, ton >> 8);
  }
  return out;
}

function ornamentBytes(o) {
  const offs = o && o.offsets.length ? o.offsets : [0];
  const out = [Math.min(offs.length - 1, Math.max(0, (o && o.loop) | 0)), offs.length];
  for (const v of offs) out.push(v & 0xFF);
  return out;
}

// one channel of one pattern -> bytes
function channelBytes(rows, k, isA) {
  const out = [];
  const st = { smp: -1, orn: -1, vol: -1 };
  for (let r = 0; r < rows.length; r++) {
    const c = rows[r][k] || {};
    const pre = [];
    const flags = []; // [flagByte, paramBytes]
    if (c.noise !== undefined) pre.push(0x20 + (c.noise & 31));
    if (c.vol && c.vol !== st.vol) { pre.push(0xC0 + Math.max(1, Math.min(15, c.vol))); st.vol = c.vol; }
    if (c.note !== undefined) {
      const smp = c.smp || (st.smp > 0 ? st.smp : 1), orn = c.orn ?? (st.orn >= 0 ? st.orn : 0);
      if (smp !== st.smp || orn !== st.orn) { pre.push(0xF0 + (orn & 15), (smp & 31) * 2); st.smp = smp; st.orn = orn; }
    }
    if (c.gliss) { const s = c.gliss.step & 0xFFFF; flags.push([0x01, [Math.max(1, c.gliss.delay | 0) & 0xFF, s & 0xFF, s >> 8]]); }
    if (c.porta) { const s = Math.abs(c.porta.step) & 0xFFFF; flags.push([0x02, [Math.max(1, c.porta.delay | 0) & 0xFF, 0, 0, s & 0xFF, s >> 8]]); }
    if (c.speed) flags.push([0x09, [c.speed & 0xFF]]);
    for (const b of pre) out.push(b);
    for (const f of flags) out.push(f[0]);
    if (c.note !== undefined) out.push(0x50 + Math.max(0, Math.min(95, c.note)));
    else if (c.off) out.push(0xC0);
    else out.push(0xD0);
    for (let i = flags.length - 1; i >= 0; i--) for (const b of flags[i][1]) out.push(b);
  }
  if (isA) out.push(0x00);
  return out;
}

function moduleBytes(track, chip, tsMirror) {
  const title = (track.title || '').slice(0, 32).padEnd(32, ' ');
  const author = (track.author || '').slice(0, 32).padEnd(32, ' ');
  const out = new Array(201).fill(0);
  const id = 'ProTracker 3.6 compilation of ';
  for (let i = 0; i < 30; i++) out[i] = id.charCodeAt(i);
  for (let i = 0; i < 32; i++) out[30 + i] = title.charCodeAt(i) & 0x7F;
  const by = ' by ';
  for (let i = 0; i < 4; i++) out[62 + i] = by.charCodeAt(i);
  for (let i = 0; i < 32; i++) out[66 + i] = author.charCodeAt(i) & 0x7F;
  out[98] = tsMirror || HDR_TS_NONE;
  out[99] = track.toneTable & 3;
  out[100] = Math.max(1, Math.min(255, chip.speed || track.speed || 6));
  out[101] = chip.positions.length;
  out[102] = Math.min(chip.positions.length - 1, chip.loop | 0);
  for (const p of chip.positions) out.push(p * 3);
  out.push(0xFF);
  // pattern pointer table
  const patPtr = out.length;
  out[103] = patPtr & 0xFF; out[104] = patPtr >> 8;
  for (let i = 0; i < chip.patterns.length * 6; i++) out.push(0);
  // samples / ornaments
  const smpPtr = new Array(32).fill(0), ornPtr = new Array(16).fill(0);
  const emptySmp = { loop: 0, frames: [{ amp: 0, tone: false, noise: false, ton: 0 }] };
  for (let i = 1; i < 32; i++) {
    const s = track.samples[i] || (i === 1 ? emptySmp : null);
    if (!s) continue;
    smpPtr[i] = out.length; out.push(...sampleBytes(s));
  }
  smpPtr[0] = smpPtr[1];
  for (let i = 0; i < 16; i++) {
    const o = track.ornaments[i] || (i === 0 ? { loop: 0, offsets: [0] } : null);
    if (!o) continue;
    ornPtr[i] = out.length; out.push(...ornamentBytes(o));
  }
  for (let i = 0; i < 32; i++) { const p = smpPtr[i] || smpPtr[1]; out[105 + i * 2] = p & 0xFF; out[106 + i * 2] = p >> 8; }
  for (let i = 0; i < 16; i++) { const p = ornPtr[i] || ornPtr[0]; out[169 + i * 2] = p & 0xFF; out[170 + i * 2] = p >> 8; }
  // pattern data (identical channel streams are shared)
  const streamCache = new Map();
  chip.patterns.forEach((pat, pi) => {
    for (let k = 0; k < 3; k++) {
      const bytes = channelBytes(pat.rows, k, true);
      const key = bytes.join(',');
      let addr = streamCache.get(key);
      if (addr === undefined) { addr = out.length; out.push(...bytes); streamCache.set(key, addr); }
      out[patPtr + pi * 6 + k * 2] = addr & 0xFF;
      out[patPtr + pi * 6 + k * 2 + 1] = addr >> 8;
    }
  });
  if (out.length > 65535) throw new Error('PT3 > 64 KB');
  return out;
}

export function writePT3(track) {
  const mods = track.chips.map((c) => moduleBytes(track, c));
  if (mods.length === 1) return new Uint8Array(mods[0]);
  // TurboSound: two modules + footer "PT3!" size1 "PT3!" size2 "02TS"
  const out = [...mods[0], ...mods[1]];
  const foot = (s) => [...s].map(c => c.charCodeAt(0));
  out.push(...foot('PT3!'), mods[0].length & 0xFF, mods[0].length >> 8, ...foot('PT3!'), mods[1].length & 0xFF, mods[1].length >> 8, ...foot('02TS'));
  return new Uint8Array(out);
}
