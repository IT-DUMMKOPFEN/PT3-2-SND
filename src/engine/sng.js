// GoatTracker 2 song format (GTS3/GTS4/GTS5) reader and writer (GTS5)

export const GT = {
  MAX_INSTR: 64, MAX_PATT: 208, MAX_TABLELEN: 255, MAX_PATTROWS: 128, MAX_SONGLEN: 254,
  REPEAT: 0xD0, TRANSDOWN: 0xE0, TRANSUP: 0xF0, LOOPSONG: 0xFF, ENDPATT: 0xFF,
  FIRSTNOTE: 0x60, LASTNOTE: 0xBC, REST: 0xBD, KEYOFF: 0xBE, KEYON: 0xBF,
  WTBL: 0, PTBL: 1, FTBL: 2, STBL: 3,
};

function rstr(b, o, n) {
  let s = '';
  for (let i = 0; i < n; i++) { const c = b[o + i]; if (!c) break; s += String.fromCharCode(c); }
  return s;
}
function wstr(out, s, n) {
  for (let i = 0; i < n; i++) out.push(i < s.length ? (s.charCodeAt(i) & 0x7F) : 0);
}

export function emptySong() {
  return {
    name: '', author: '', copyright: '',
    songs: [[[0, GT.LOOPSONG, 0], [0, GT.LOOPSONG, 0], [0, GT.LOOPSONG, 0]]], // per subtune: 3 orderlists incl. FF + restart
    instr: [null], // 1..63: {ad,sr,wave,pulse,filter,speed,vibdelay,gatetimer,firstwave,name}
    ltable: [[], [], [], []], rtable: [[], [], [], []],
    patterns: [], // each: array of rows [note, instr, cmd, data] (without end mark)
  };
}

export function parseSNG(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const id = rstr(b, 0, 4);
  if (!['GTS3', 'GTS4', 'GTS5', 'GTS!'].includes(id)) throw new Error('Keine GoatTracker-2-SNG-Datei (GTS3–5, GTS!)');
  const nch = id === 'GTS!' ? 6 : 3;
  let p = 4;
  const song = emptySong();
  song.name = rstr(b, p, 32); p += 32;
  song.author = rstr(b, p, 32); p += 32;
  song.copyright = rstr(b, p, 32); p += 32;
  const nsongs = b[p++];
  song.songs = [];
  song.stereo = nch === 6;
  for (let d = 0; d < nsongs; d++) {
    const chans = [];
    for (let c = 0; c < nch; c++) {
      const len = b[p++];
      chans.push(Array.from(b.subarray(p, p + len + 1)));
      p += len + 1;
    }
    song.songs.push(chans);
  }
  const ninstr = b[p++];
  song.instr = [null];
  for (let i = 1; i <= ninstr; i++) {
    song.instr.push({
      ad: b[p], sr: b[p + 1], wave: b[p + 2], pulse: b[p + 3], filter: b[p + 4], speed: b[p + 5],
      vibdelay: b[p + 6], gatetimer: b[p + 7], firstwave: b[p + 8], name: rstr(b, p + 9, 16),
    });
    p += 25;
  }
  for (let t = 0; t < 4; t++) {
    const len = b[p++];
    song.ltable[t] = Array.from(b.subarray(p, p + len)); p += len;
    song.rtable[t] = Array.from(b.subarray(p, p + len)); p += len;
  }
  const npatt = b[p++];
  song.patterns = [];
  for (let i = 0; i < npatt; i++) {
    const len = b[p++];
    const rows = [];
    for (let r = 0; r < len; r++) {
      const row = [b[p + r * 4], b[p + r * 4 + 1], b[p + r * 4 + 2], b[p + r * 4 + 3]];
      if (row[0] === GT.ENDPATT) break;
      rows.push(row);
    }
    p += len * 4;
    song.patterns.push(rows);
  }
  return song;
}

export function writeSNG(song) {
  const out = [];
  const nch = song.stereo ? 6 : 3;
  if (song.stereo) out.push(0x47, 0x54, 0x53, 0x21); // GTS! (GoatTracker 2 Stereo)
  else out.push(0x47, 0x54, 0x53, 0x35); // GTS5
  wstr(out, song.name || '', 32);
  wstr(out, song.author || '', 32);
  wstr(out, song.copyright || '', 32);
  out.push(song.songs.length);
  for (const chans of song.songs) {
    for (let c = 0; c < nch; c++) {
      const ol = chans[c]; // includes FF and restart byte
      out.push(ol.length - 1);
      for (const v of ol) out.push(v & 0xFF);
    }
  }
  let hi = 0;
  for (let i = 1; i < song.instr.length; i++) if (song.instr[i]) hi = i;
  out.push(hi);
  for (let i = 1; i <= hi; i++) {
    const s = song.instr[i] || { ad: 0, sr: 0, wave: 0, pulse: 0, filter: 0, speed: 0, vibdelay: 0, gatetimer: 2, firstwave: 9, name: '' };
    out.push(s.ad & 255, s.sr & 255, s.wave & 255, s.pulse & 255, s.filter & 255, s.speed & 255, s.vibdelay & 255, s.gatetimer & 255, s.firstwave & 255);
    wstr(out, s.name || '', 16);
  }
  for (let t = 0; t < 4; t++) {
    const l = song.ltable[t], r = song.rtable[t];
    out.push(l.length);
    for (const v of l) out.push(v & 255);
    for (const v of r) out.push(v & 255);
  }
  out.push(song.patterns.length);
  for (const rows of song.patterns) {
    out.push(rows.length + 1);
    for (const row of rows) out.push(row[0] & 255, row[1] & 255, row[2] & 255, row[3] & 255);
    out.push(GT.ENDPATT, 0, 0, 0);
  }
  return new Uint8Array(out);
}
