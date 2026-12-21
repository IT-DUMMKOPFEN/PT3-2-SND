// PT3 (Pro Tracker 3.x / Vortex Tracker II) parser and player.
// Player logic follows the reference behaviour of the Vortex Tracker II / AY_Emul player
// (plain C port by Joric, "libpt3", based on AY_Emul / zxssk). Supports TurboSound (2 x AY).

export const ZX_AY_CLOCK = 1773400;

const NT_PT_33 = [0xC21,0xB73,0xACE,0xA33,0x9A0,0x916,0x893,0x818,0x7A4,0x736,0x6CE,0x66D,0x610,0x5B9,0x567,0x519,0x4D0,0x48B,0x449,0x40C,0x3D2,0x39B,0x367,0x336,0x308,0x2DC,0x2B3,0x28C,0x268,0x245,0x224,0x206,0x1E9,0x1CD,0x1B3,0x19B,0x184,0x16E,0x159,0x146,0x134,0x122,0x112,0x103,0xF4,0xE6,0xD9,0xCD,0xC2,0xB7,0xAC,0xA3,0x9A,0x91,0x89,0x81,0x7A,0x73,0x6C,0x66,0x61,0x5B,0x56,0x51,0x4D,0x48,0x44,0x40,0x3D,0x39,0x36,0x33,0x30,0x2D,0x2B,0x28,0x26,0x24,0x22,0x20,0x1E,0x1C,0x1B,0x19,0x18,0x16,0x15,0x14,0x13,0x12,0x11,0x10,0xF,0xE,0xD,0xC];
const NT_PT_34 = [0xC22,0xB73,0xACF,0xA33,0x9A1,0x917,0x894,0x819,0x7A4,0x737,0x6CF,0x66D,0x611,0x5BA,0x567,0x51A,0x4D0,0x48B,0x44A,0x40C,0x3D2,0x39B,0x367,0x337,0x308,0x2DD,0x2B4,0x28D,0x268,0x246,0x225,0x206,0x1E9,0x1CE,0x1B4,0x19B,0x184,0x16E,0x15A,0x146,0x134,0x123,0x112,0x103,0xF5,0xE7,0xDA,0xCE,0xC2,0xB7,0xAD,0xA3,0x9A,0x91,0x89,0x82,0x7A,0x73,0x6D,0x67,0x61,0x5C,0x56,0x52,0x4D,0x49,0x45,0x41,0x3D,0x3A,0x36,0x33,0x31,0x2E,0x2B,0x29,0x27,0x24,0x22,0x20,0x1F,0x1D,0x1B,0x1A,0x18,0x17,0x16,0x14,0x13,0x12,0x11,0x10,0xF,0xE,0xD,0xC];
const NT_ST = [0xEF8,0xE10,0xD60,0xC80,0xBD8,0xB28,0xA88,0x9F0,0x960,0x8E0,0x858,0x7E0,0x77C,0x708,0x6B0,0x640,0x5EC,0x594,0x544,0x4F8,0x4B0,0x470,0x42C,0x3FD,0x3BE,0x384,0x358,0x320,0x2F6,0x2CA,0x2A2,0x27C,0x258,0x238,0x216,0x1F8,0x1DF,0x1C2,0x1AC,0x190,0x17B,0x165,0x151,0x13E,0x12C,0x11C,0x10A,0xFC,0xEF,0xE1,0xD6,0xC8,0xBD,0xB2,0xA8,0x9F,0x96,0x8E,0x85,0x7E,0x77,0x70,0x6B,0x64,0x5E,0x59,0x54,0x4F,0x4B,0x47,0x42,0x3F,0x3B,0x38,0x35,0x32,0x2F,0x2C,0x2A,0x27,0x25,0x23,0x21,0x1F,0x1D,0x1C,0x1A,0x19,0x17,0x16,0x15,0x13,0x12,0x11,0x10,0xF];
const NT_ASM_33 = [0xD3E,0xC80,0xBCC,0xB22,0xA82,0x9EC,0x95C,0x8D6,0x858,0x7E0,0x76E,0x704,0x69F,0x640,0x5E6,0x591,0x541,0x4F6,0x4AE,0x46B,0x42C,0x3F0,0x3B7,0x382,0x34F,0x320,0x2F3,0x2C8,0x2A1,0x27B,0x257,0x236,0x216,0x1F8,0x1DC,0x1C1,0x1A8,0x190,0x179,0x164,0x150,0x13D,0x12C,0x11B,0x10B,0xFC,0xEE,0xE0,0xD4,0xC8,0xBD,0xB2,0xA8,0x9F,0x96,0x8D,0x85,0x7E,0x77,0x70,0x6A,0x64,0x5E,0x59,0x54,0x50,0x4B,0x47,0x43,0x3F,0x3C,0x38,0x35,0x32,0x2F,0x2D,0x2A,0x28,0x26,0x24,0x22,0x20,0x1E,0x1D,0x1B,0x1A,0x19,0x18,0x15,0x14,0x13,0x12,0x11,0x10,0xF,0xE];
const NT_ASM_34 = [0xD10,0xC55,0xBA4,0xAFC,0xA5F,0x9CA,0x93D,0x8B8,0x83B,0x7C5,0x755,0x6EC,0x688,0x62A,0x5D2,0x57E,0x52F,0x4E5,0x49E,0x45C,0x41D,0x3E2,0x3AB,0x376,0x344,0x315,0x2E9,0x2BF,0x298,0x272,0x24F,0x22E,0x20F,0x1F1,0x1D5,0x1BB,0x1A2,0x18B,0x174,0x160,0x14C,0x139,0x128,0x117,0x107,0xF9,0xEB,0xDD,0xD1,0xC5,0xBA,0xB0,0xA6,0x9D,0x94,0x8C,0x84,0x7C,0x75,0x6F,0x69,0x63,0x5D,0x58,0x53,0x4E,0x4A,0x46,0x42,0x3E,0x3B,0x37,0x34,0x31,0x2F,0x2C,0x29,0x27,0x25,0x23,0x21,0x1F,0x1D,0x1C,0x1A,0x19,0x17,0x16,0x15,0x14,0x12,0x11,0x10,0xF,0xE,0xD];
const NT_REAL_33 = [0xCDA,0xC22,0xB73,0xACF,0xA33,0x9A1,0x917,0x894,0x819,0x7A4,0x737,0x6CF,0x66D,0x611,0x5BA,0x567,0x51A,0x4D0,0x48B,0x44A,0x40C,0x3D2,0x39B,0x367,0x337,0x308,0x2DD,0x2B4,0x28D,0x268,0x246,0x225,0x206,0x1E9,0x1CE,0x1B4,0x19B,0x184,0x16E,0x15A,0x146,0x134,0x123,0x113,0x103,0xF5,0xE7,0xDA,0xCE,0xC2,0xB7,0xAD,0xA3,0x9A,0x91,0x89,0x82,0x7A,0x73,0x6D,0x67,0x61,0x5C,0x56,0x52,0x4D,0x49,0x45,0x41,0x3D,0x3A,0x36,0x33,0x31,0x2E,0x2B,0x29,0x27,0x24,0x22,0x20,0x1F,0x1D,0x1B,0x1A,0x18,0x17,0x16,0x14,0x13,0x12,0x11,0x10,0xF,0xE,0xD];
const NT_REAL_34 = NT_REAL_33.map((v, i) => (i === 43 ? 0x112 : v));

// Volume tables (volume x amplitude), exact copies of the reference tables
const VOL_33 = [[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
  [0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1],
  [0,0,0,0,0,0,1,1,1,1,1,2,2,2,2,2],
  [0,0,0,0,1,1,1,1,2,2,2,2,3,3,3,3],
  [0,0,0,0,1,1,1,2,2,2,3,3,3,4,4,4],
  [0,0,0,1,1,1,2,2,3,3,3,4,4,4,5,5],
  [0,0,0,1,1,2,2,3,3,3,4,4,5,5,6,6],
  [0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7],
  [0,0,1,1,2,2,3,3,4,5,5,6,6,7,7,8],
  [0,0,1,1,2,3,3,4,5,5,6,6,7,8,8,9],
  [0,0,1,2,2,3,4,4,5,6,6,7,8,8,9,10],
  [0,0,1,2,3,3,4,5,6,6,7,8,9,9,10,11],
  [0,0,1,2,3,4,4,5,6,7,8,8,9,10,11,12],
  [0,0,1,2,3,4,5,6,7,7,8,9,10,11,12,13],
  [0,0,1,2,3,4,5,6,7,8,9,10,11,12,13,14],
  [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]];
const VOL_35 = [[0,0,0,0,0,0,0,0,0,0,0,0,0,0,0,0],
  [0,0,0,0,0,0,0,0,1,1,1,1,1,1,1,1],
  [0,0,0,0,1,1,1,1,1,1,1,1,2,2,2,2],
  [0,0,0,1,1,1,1,1,2,2,2,2,2,3,3,3],
  [0,0,1,1,1,1,2,2,2,2,3,3,3,3,4,4],
  [0,0,1,1,1,2,2,2,3,3,3,4,4,4,5,5],
  [0,0,1,1,2,2,2,3,3,4,4,4,5,5,6,6],
  [0,0,1,1,2,2,3,3,4,4,5,5,6,6,7,7],
  [0,1,1,2,2,3,3,4,4,5,5,6,6,7,7,8],
  [0,1,1,2,2,3,4,4,5,5,6,7,7,8,8,9],
  [0,1,1,2,3,3,4,5,5,6,7,7,8,9,9,10],
  [0,1,1,2,3,4,4,5,6,7,7,8,9,10,10,11],
  [0,1,2,2,3,4,5,6,6,7,8,9,10,10,11,12],
  [0,1,2,3,3,4,5,6,7,8,9,10,10,11,12,13],
  [0,1,2,3,4,5,6,7,7,8,9,10,11,12,13,14],
  [0,1,2,3,4,5,6,7,8,9,10,11,12,13,14,15]];
export const PT3_VOL_33 = VOL_33, PT3_VOL_35 = VOL_35;

export function pt3NoteTable(tableId, version) {
  switch (tableId) {
    case 0: return version <= 3 ? NT_PT_33 : NT_PT_34;
    case 1: return NT_ST;
    case 2: return version <= 3 ? NT_ASM_33 : NT_ASM_34;
    default: return version <= 3 ? NT_REAL_33 : NT_REAL_34;
  }
}

function asciiz(b, off, len) {
  let s = '';
  for (let i = 0; i < len; i++) { const c = b[off + i]; s += (c >= 32 && c < 127) ? String.fromCharCode(c) : ' '; }
  return s.replace(/\s+$/, '');
}

function makeHeader(b, base) {
  const h = {
    base,
    toneTable: b[base + 99],
    delay: b[base + 100],
    numPositions: b[base + 101],
    loopPosition: b[base + 102],
    patternsPtr: b[base + 103] | (b[base + 104] << 8),
    samples: [], ornaments: [], positions: [],
  };
  for (let i = 0; i < 32; i++) h.samples.push(b[base + 105 + i * 2] | (b[base + 106 + i * 2] << 8));
  for (let i = 0; i < 16; i++) h.ornaments.push(b[base + 169 + i * 2] | (b[base + 170 + i * 2] << 8));
  for (let i = 0; i < h.numPositions; i++) h.positions.push(b[base + 201 + i]);
  return h;
}

// MTC1 container (mtctool / ZX Next "3AY"): chunks ID(4) + size(4, big endian); TRCK chunks hold DATA = PT3
export function parseMTC(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const id = (o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  const sz = (o) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  if (id(0) !== 'MTC1') throw new Error('Keine MTC-Datei');
  const out = { title: '', author: '', tracks: [] };
  const walk = (start, end, inTrack) => {
    let o = start;
    while (o + 8 <= end) {
      const cid = id(o), len = sz(o + 4), body = o + 8;
      if (body + len > b.length) break;
      const txt = () => { let t = ''; for (let i = 0; i < len; i++) { const c = b[body + i]; if (!c) break; t += String.fromCharCode(c); } return t.trim(); };
      if (cid === 'NAME' && !inTrack) out.title = txt();
      else if (cid === 'AUTH' && !inTrack) out.author = txt();
      else if (cid === 'TRCK') walk(body, body + len, true);
      else if (cid === 'DATA' && inTrack) out.tracks.push(b.slice(body, body + len));
      o = body + len + (len & 1); // IFF: chunks are padded to even sizes
    }
  };
  walk(8, Math.min(b.length, 8 + sz(4)), false);
  // one PT3 per AY chip (a track can itself be a TurboSound module)
  const mods = out.tracks.map(t => { try { return parsePT3(t); } catch { return null; } }).filter(Boolean);
  if (!mods.length) throw new Error('MTC ohne PT3-Daten');
  const mod = mods[0];
  const chips = [];
  for (const m of mods) for (const c of m.chips) chips.push({ ...c, version: c.version ?? m.version });
  return { ...mod, title: out.title || mod.title, author: out.author || mod.author, chips, ts: chips.length > 1, mtc: true };
}

export function parsePT3(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 202) throw new Error('Datei zu kurz für PT3');
  const sig = asciiz(b, 0, 13);
  if (!/^ProTracker 3\.|^Vortex Tracker/.test(asciiz(b, 0, 30))) {
    // still try – some modules have garbage headers
    if (b[101] === 0 || b[201 + b[101]] !== 0xFF) throw new Error('Keine gültige PT3-Datei');
  }
  const v = b[13];
  const version = (v >= 48 && v <= 57) ? v - 48 : 6;
  let title = asciiz(b, 30, 32), author = asciiz(b, 66, 32);
  if (sig.startsWith('Vortex')) { title = asciiz(b, 30, 32); author = asciiz(b, 66, 32); }
  const mod = { data: b, version, title, author, chips: [], ts: false };
  const h0 = makeHeader(b, 0);
  h0.tsBase = 0x20;
  mod.chips.push({ data: b, h: h0, ts: 0x20 });
  const TS = b[98];
  if (TS !== 0x20) {
    // TS mode inside a single module (pattern index mirrored)
    mod.ts = true;
    mod.chips.push({ data: b, h: h0, ts: TS });
  } else if (b.length > 400 && String.fromCharCode(...b.slice(b.length - 4)) === '02TS') {
    const sz1 = b[b.length - 12] | (b[b.length - 11] << 8);
    const sz2 = b[b.length - 6] | (b[b.length - 5] << 8);
    if (sz1 + sz2 < b.length && sz1 > 200 && sz2 > 200) {
      mod.ts = true;
      const b2 = b.subarray(sz1);
      const v2 = b2[13];
      mod.chips.push({ data: b2, h: makeHeader(b2, 0), ts: 0x20, version: (v2 >= 48 && v2 <= 57) ? v2 - 48 : 6 });
    }
  }
  mod.toneTable = h0.toneTable;
  mod.noteTable = pt3NoteTable(h0.toneTable, version);
  return mod;
}

function newChannel() {
  return {
    addr: 0, ornPtr: 0, smpPtr: 0, ton: 0,
    curAmpSlide: 0, curNoiseSlide: 0, curEnvSlide: 0, tonSlideCount: 0, curOnOff: 0, onOffDelay: 0, offOnDelay: 0,
    tonSlideDelay: 0, curTonSlide: 0, tonAcc: 0, tonSlideStep: 0, tonDelta: 0,
    noteSkipCounter: 1, ornLoop: 0, ornLen: 0, ornPos: 0, smpLoop: 0, smpLen: 0, smpPos: 0,
    volume: 15, notesToSkip: 1, note: 0, slideToNote: 0, amplitude: 0,
    envEnabled: false, enabled: false, simpleGliss: false,
    smpNum: 1, ornNum: 0,
  };
}

const s8 = x => (x & 0x80) ? (x | ~0xFF) : (x & 0xFF);
const s16 = x => (x & 0x8000) ? (x | ~0xFFFF) : (x & 0xFFFF);

export class PT3Player {
  constructor(mod) {
    this.mod = mod;
    this.version = mod.version;
    this.chipCount = mod.chips.length;
    this.trace = null; // optional callback(chipIndex, channel, eventObj)
    this.reset();
  }

  reset() {
    this.regs = this.mod.chips.map(() => new Uint8Array(14));
    this.chip = this.mod.chips.map((c) => {
      const st = {
        d: c.data, h: c.h, ts: c.ts, version: c.version ?? this.version,
        curEnvSlide: 0, envSlideAdd: 0, envBaseLo: 0, envBaseHi: 0,
        noiseBase: 0, delay: c.h.delay, addToNoise: 0, delayCounter: 1, curPos: 0,
        curEnvDelay: 0, envDelay: 0, ch: [newChannel(), newChannel(), newChannel()],
        addToEnv: 0, tempMixer: 0, newPosition: true, rowInPattern: -1,
      };
      st.noteTable = pt3NoteTable(c.h.toneTable, st.version);
      let i = c.h.positions[0];
      if (c.ts !== 0x20) i = (3 * c.ts - 3 - i) & 0xFF;
      for (let k = 0; k < 3; k++) {
        const chn = st.ch[k];
        chn.addr = this.w(st, c.h.patternsPtr + 2 * (i + k));
        chn.smpPtr = c.h.samples[1];
        chn.ornPtr = c.h.ornaments[0];
        chn.ornLoop = st.d[chn.ornPtr++]; chn.ornLen = st.d[chn.ornPtr++];
        chn.smpLoop = st.d[chn.smpPtr++]; chn.smpLen = st.d[chn.smpPtr++];
      }
      return st;
    });
    this.tick = 0;
  }

  w(st, a) { return st.d[a] | (st.d[a + 1] << 8); }

  setSample(st, chn, n) {
    chn.smpNum = n;
    chn.smpPtr = st.h.samples[n & 31];
    chn.smpLoop = st.d[chn.smpPtr++]; chn.smpLen = st.d[chn.smpPtr++];
  }
  setOrnament(st, chn, n) {
    chn.ornNum = n;
    chn.ornPtr = st.h.ornaments[n & 15];
    chn.ornLoop = st.d[chn.ornPtr++]; chn.ornLen = st.d[chn.ornPtr++];
  }

  patternInterpreter(ci, st, chn, k) {
    const d = st.d;
    const prNote = chn.note, prSliding = chn.curTonSlide;
    let counter = 0, f1 = 0, f2 = 0, f3 = 0, f4 = 0, f5 = 0, f8 = 0, f9 = 0;
    const ev = this.trace ? {} : null;
    for (let guard = 0; guard < 64; guard++) {
      const cc = d[chn.addr];
      if (cc >= 0xF0) {
        this.setOrnament(st, chn, cc - 0xF0);
        chn.addr++;
        this.setSample(st, chn, d[chn.addr] >> 1);
        chn.envEnabled = false;
        chn.ornPos = 0;
        if (ev) { ev.orn = cc - 0xF0; ev.smp = d[chn.addr] >> 1; ev.envOff = true; }
      } else if (cc >= 0xD1) {
        this.setSample(st, chn, cc - 0xD0);
        if (ev) ev.smp = cc - 0xD0;
      } else if (cc === 0xD0) {
        chn.addr++; break;
      } else if (cc >= 0xC1) {
        chn.volume = cc - 0xC0;
        if (ev) ev.vol = chn.volume;
      } else if (cc === 0xC0) {
        chn.smpPos = 0; chn.curAmpSlide = 0; chn.curNoiseSlide = 0; chn.curEnvSlide = 0; chn.ornPos = 0;
        chn.tonSlideCount = 0; chn.curTonSlide = 0; chn.tonAcc = 0; chn.curOnOff = 0; chn.enabled = false;
        chn.addr++;
        if (ev) ev.off = true;
        break;
      } else if (cc >= 0xB2) {
        chn.envEnabled = true;
        this.regs[ci][13] = cc - 0xB1;
        st.envBaseHi = d[++chn.addr]; st.envBaseLo = d[++chn.addr];
        chn.ornPos = 0; st.curEnvSlide = 0; st.curEnvDelay = 0;
        if (ev) { ev.envType = cc - 0xB1; ev.envPeriod = (st.envBaseHi << 8) | st.envBaseLo; }
      } else if (cc === 0xB1) {
        chn.notesToSkip = d[++chn.addr];
      } else if (cc === 0xB0) {
        chn.envEnabled = false; chn.ornPos = 0;
        if (ev) ev.envOff = true;
      } else if (cc >= 0x50) {
        chn.note = cc - 0x50;
        chn.smpPos = 0; chn.curAmpSlide = 0; chn.curNoiseSlide = 0; chn.curEnvSlide = 0; chn.ornPos = 0;
        chn.tonSlideCount = 0; chn.curTonSlide = 0; chn.tonAcc = 0; chn.curOnOff = 0; chn.enabled = true;
        chn.addr++;
        if (ev) ev.note = chn.note;
        break;
      } else if (cc >= 0x40) {
        this.setOrnament(st, chn, cc - 0x40);
        chn.ornPos = 0;
        if (ev) ev.orn = cc - 0x40;
      } else if (cc >= 0x20) {
        st.noiseBase = cc - 0x20;
        if (ev) ev.noise = st.noiseBase;
      } else if (cc >= 0x10) {
        chn.envEnabled = cc !== 0x10;
        if (chn.envEnabled) {
          this.regs[ci][13] = cc - 0x10;
          st.envBaseHi = d[++chn.addr]; st.envBaseLo = d[++chn.addr];
          st.curEnvSlide = 0; st.curEnvDelay = 0;
          if (ev) { ev.envType = cc - 0x10; ev.envPeriod = (st.envBaseHi << 8) | st.envBaseLo; }
        } else if (ev) ev.envOff = true;
        this.setSample(st, chn, d[++chn.addr] >> 1);
        chn.ornPos = 0;
        if (ev) ev.smp = chn.smpNum;
      } else if (cc === 9) f9 = ++counter;
      else if (cc === 8) f8 = ++counter;
      else if (cc === 5) f5 = ++counter;
      else if (cc === 4) f4 = ++counter;
      else if (cc === 3) f3 = ++counter;
      else if (cc === 2) f2 = ++counter;
      else if (cc === 1) f1 = ++counter;
      chn.addr++;
    }
    while (counter > 0) {
      if (counter === f1) {
        chn.tonSlideDelay = d[chn.addr++];
        chn.tonSlideCount = chn.tonSlideDelay;
        chn.tonSlideStep = s16(d[chn.addr] | (d[chn.addr + 1] << 8));
        chn.addr += 2;
        chn.simpleGliss = true; chn.curOnOff = 0;
        if (chn.tonSlideCount === 0 && st.version >= 7) chn.tonSlideCount++;
        if (ev) ev.gliss = { delay: chn.tonSlideDelay, step: chn.tonSlideStep };
      } else if (counter === f2) {
        chn.simpleGliss = false; chn.curOnOff = 0;
        chn.tonSlideDelay = d[chn.addr];
        chn.tonSlideCount = chn.tonSlideDelay;
        chn.addr += 3;
        const step = s16(d[chn.addr] | (d[chn.addr + 1] << 8));
        chn.addr += 2;
        chn.tonSlideStep = Math.abs(step);
        chn.tonDelta = st.noteTable[chn.note] - st.noteTable[prNote];
        chn.slideToNote = chn.note;
        chn.note = prNote;
        if (st.version >= 6) chn.curTonSlide = prSliding;
        if (chn.tonDelta - chn.curTonSlide < 0) chn.tonSlideStep = -chn.tonSlideStep;
        if (ev) ev.porta = { delay: chn.tonSlideDelay, step: chn.tonSlideStep, from: prNote, to: chn.slideToNote };
      } else if (counter === f3) {
        chn.smpPos = d[chn.addr++];
        if (ev) ev.smpOfs = chn.smpPos;
      } else if (counter === f4) {
        chn.ornPos = d[chn.addr++];
        if (ev) ev.ornOfs = chn.ornPos;
      } else if (counter === f5) {
        chn.onOffDelay = d[chn.addr++];
        chn.offOnDelay = d[chn.addr++];
        chn.curOnOff = chn.onOffDelay;
        chn.tonSlideCount = 0; chn.curTonSlide = 0;
        if (ev) ev.onoff = [chn.onOffDelay, chn.offOnDelay];
      } else if (counter === f8) {
        st.envDelay = s8(d[chn.addr++]);
        st.curEnvDelay = st.envDelay;
        st.envSlideAdd = s16(d[chn.addr] | (d[chn.addr + 1] << 8));
        chn.addr += 2;
        if (ev) ev.envSlide = { delay: st.envDelay, add: st.envSlideAdd };
      } else if (counter === f9) {
        const b = d[chn.addr++];
        st.delay = b;
        if (this.chipCount > 1 && this.chip[1] && this.chip[1].ts !== 0x20) {
          this.chip[0].delay = b; this.chip[0].delayCounter = b; this.chip[1].delay = b;
        }
        if (ev) ev.speed = b;
      }
      counter--;
    }
    chn.noteSkipCounter = chn.notesToSkip;
    if (ev) {
      ev.state = { smp: chn.smpNum, orn: chn.ornNum, vol: chn.volume, note: chn.note, env: chn.envEnabled,
        envType: this.regs[ci][13] !== 0xFF ? this.regs[ci][13] : undefined, envPeriod: (st.envBaseHi << 8) | st.envBaseLo,
        noiseBase: st.noiseBase, enabled: chn.enabled };
      this.trace(ci, k, ev);
    }
  }

  changeRegisters(ci, st, chn) {
    const d = st.d;
    if (chn.enabled) {
      const c1 = chn.smpPtr + chn.smpPos * 4;
      const b0 = d[c1], b1 = d[c1 + 1];
      let ton = ((d[c1 + 2] | (d[c1 + 3] << 8)) + chn.tonAcc) & 0xFFFF;
      if (b1 & 0x40) chn.tonAcc = ton;
      let j = (chn.note + d[chn.ornPtr + chn.ornPos]) & 0xFF;
      if (j & 0x80) j = 0; else if (j > 95) j = 95;
      const w = st.noteTable[j];
      chn.ton = (ton + chn.curTonSlide + w) & 0xFFF;
      if (this.probe) { chn.pj = j; chn.pTon = s16(ton); chn.pSlide = chn.curTonSlide; chn.pAmpRaw = 0; chn.pMix = b1; chn.pEnvAdd = 0; }
      if (chn.tonSlideCount > 0) {
        if (--chn.tonSlideCount === 0) {
          chn.curTonSlide += chn.tonSlideStep;
          chn.tonSlideCount = chn.tonSlideDelay;
          if (!chn.simpleGliss) {
            if ((chn.tonSlideStep < 0 && chn.curTonSlide <= chn.tonDelta) || (chn.tonSlideStep >= 0 && chn.curTonSlide >= chn.tonDelta)) {
              chn.note = chn.slideToNote; chn.tonSlideCount = 0; chn.curTonSlide = 0;
            }
          }
        }
      }
      let amp = b1 & 0x0F;
      if (b0 & 0x80) {
        if (b0 & 0x40) { if (chn.curAmpSlide < 15) chn.curAmpSlide++; }
        else if (chn.curAmpSlide > -15) chn.curAmpSlide--;
      }
      amp += chn.curAmpSlide;
      if (amp < 0) amp = 0; else if (amp > 15) amp = 15;
      if (this.probe) chn.pAmpRaw = amp;
      amp = (st.version <= 4 ? VOL_33 : VOL_35)[chn.volume][amp];
      if (!(b0 & 1) && chn.envEnabled) amp |= 0x10;
      chn.amplitude = amp;
      if (b1 & 0x80) {
        const jj = s8(((b0 & 0x20) ? (((b0 >> 1) | 0xF0) & 0xFF) : ((b0 >> 1) & 0x0F)) + chn.curEnvSlide);
        if (b1 & 0x20) chn.curEnvSlide = jj;
        st.addToEnv += jj;
      } else {
        st.addToNoise = ((b0 >> 1) + chn.curNoiseSlide) & 0xFF;
        if (b1 & 0x20) chn.curNoiseSlide = st.addToNoise;
      }
      st.tempMixer |= (b1 >> 1) & 0x48;
      if (++chn.smpPos >= chn.smpLen) chn.smpPos = chn.smpLoop;
      if (++chn.ornPos >= chn.ornLen) chn.ornPos = chn.ornLoop;
    } else {
      chn.amplitude = 0;
    }
    st.tempMixer >>= 1;
    if (chn.curOnOff > 0) {
      if (--chn.curOnOff === 0) {
        chn.enabled = !chn.enabled;
        chn.curOnOff = chn.enabled ? chn.onOffDelay : chn.offOnDelay;
      }
    }
  }

  getRegisters(ci) {
    const st = this.chip[ci], r = this.regs[ci], d = st.d, h = st.h;
    r[13] = 0xFF;
    st.rowStart = false;
    st.delayCounter = (st.delayCounter - 1) & 0xFF;
    if (st.delayCounter === 0) {
      st.rowStart = true;
      for (let k = 0; k < 3; k++) {
        const chn = st.ch[k];
        chn.noteSkipCounter = (chn.noteSkipCounter - 1) & 0xFF;
        if (chn.noteSkipCounter === 0) {
          if (k === 0 && d[chn.addr] === 0) {
            st.curPos++;
            if (st.curPos >= h.numPositions) { st.curPos = h.loopPosition; st.looped = true; }
            let i = h.positions[st.curPos];
            if (st.ts !== 0x20) i = (3 * st.ts - 3 - i) & 0xFF;
            for (let q = 0; q < 3; q++) st.ch[q].addr = this.w(st, h.patternsPtr + 2 * (i + q));
            st.noiseBase = 0;
            st.newPosition = true;
          }
          this.patternInterpreter(ci, st, chn, k);
        }
      }
      st.delayCounter = st.delay;
    }
    st.addToEnv = 0; st.tempMixer = 0;
    for (let k = 0; k < 3; k++) this.changeRegisters(ci, st, st.ch[k]);
    r[7] = st.tempMixer;
    r[6] = (st.noiseBase + st.addToNoise) & 0x1F;
    for (let k = 0; k < 3; k++) {
      r[2 * k] = st.ch[k].ton & 0xFF;
      r[2 * k + 1] = (st.ch[k].ton >> 8) & 0x0F;
      r[8 + k] = st.ch[k].amplitude;
    }
    const env = ((st.envBaseHi << 8) | st.envBaseLo) + st.addToEnv + st.curEnvSlide;
    r[11] = env & 0xFF; r[12] = (env >> 8) & 0xFF;
    if (st.curEnvDelay > 0) {
      if (--st.curEnvDelay === 0) {
        st.curEnvDelay = st.envDelay;
        st.curEnvSlide += st.envSlideAdd;
      }
    }
  }

  // Advance one 50 Hz frame. Returns array of register sets (one per chip).
  step() {
    for (let c = 0; c < this.chipCount; c++) this.getRegisters(c);
    this.tick++;
    return this.regs;
  }
}

// Fast song length / loop detection (in frames), equivalent to the reference GetTime.
export function pt3GetTime(mod) {
  const c0 = mod.chips[0], b = c0.data, h = c0.h;
  let time = 0, loop = 0, curDelay = h.delay;
  const tsChip = mod.chips.length > 1 && mod.chips[1].ts !== 0x20 ? mod.chips[1].ts : 0x20;
  const initPat = (idx) => {
    if (idx > 84 * 3 || idx % 3) return null;
    const p = h.patternsPtr + 2 * idx;
    if (p + 6 > b.length) return null;
    return [0, 1, 2].map(k => ({ ip: b[p + 2 * k] | (b[p + 2 * k + 1] << 8), a: 1, aa: 1 }));
  };
  const sim = (pat, persistAA) => {
    for (let ch = 0; ch < 3; ch++) {
      const c = pat[ch];
      if (--c.a === 0) {
        if (b[c.ip] === 0) return false;
        let j = 0, c1 = 0, c2 = 0, c3 = 0, c4 = 0, c5 = 0, c8 = 0;
        for (let g = 0; g < 64; g++) {
          if (c.ip >= b.length) return false;
          const cc = b[c.ip];
          if (cc === 0xD0 || cc === 0xC0 || (cc >= 0x50 && cc <= 0xAF)) { c.a = c.aa; c.ip++; break; }
          else if (cc === 0x10 || cc >= 0xF0) c.ip++;
          else if (cc >= 0xB2 && cc <= 0xBF) c.ip += 2;
          else if (cc === 0xB1) { c.ip++; c.aa = b[c.ip]; }
          else if (cc >= 0x11 && cc <= 0x1F) c.ip += 3;
          else if (cc === 1) c1 = ++j; else if (cc === 2) c2 = ++j; else if (cc === 3) c3 = ++j;
          else if (cc === 4) c4 = ++j; else if (cc === 5) c5 = ++j; else if (cc === 8) c8 = ++j; else if (cc === 9) ++j;
          c.ip++;
        }
        while (j > 0) {
          if (j === c1 || j === c8) c.ip += 3;
          else if (j === c2) c.ip += 5;
          else if (j === c3 || j === c4) c.ip++;
          else if (j === c5) c.ip += 2;
          else { curDelay = b[c.ip++]; }
          j--;
        }
      }
    }
    return true;
  };
  const aa = [1, 1, 1], aa2 = [1, 1, 1];
  let guard = 65536 * 4;
  const rowsPerPos = [];
  for (let i = 0; i < h.numPositions; i++) {
    if (i === h.loopPosition) loop = time;
    const pat = initPat(h.positions[i]);
    if (!pat) break;
    pat.forEach((c, k) => { c.aa = aa[k]; });
    let pat2 = null;
    if (tsChip !== 0x20) { pat2 = initPat((tsChip * 3 - 3 - h.positions[i]) & 0xFF); if (pat2) pat2.forEach((c, k) => { c.aa = aa2[k]; }); }
    let rows = 0;
    for (;;) {
      if (!sim(pat)) break;
      if (pat2 && !sim(pat2)) break;
      time += curDelay; rows++;
      if (--guard <= 0) return { frames: time, loop, rowsPerPos };
    }
    pat.forEach((c, k) => { aa[k] = c.aa; });
    if (pat2) pat2.forEach((c, k) => { aa2[k] = c.aa; });
    rowsPerPos.push(rows);
  }
  return { frames: time, loop, rowsPerPos };
}
