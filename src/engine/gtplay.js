// GoatTracker v2 playroutine (port of the editor playroutine gplay.c by Lasse Öörni, GPL)
// Produces the 25 SID register values for every frame (50 Hz PAL).

import { GT } from './sng.js';

export const FREQ_LO = [0x17,0x27,0x39,0x4b,0x5f,0x74,0x8a,0xa1,0xba,0xd4,0xf0,0x0e,0x2d,0x4e,0x71,0x96,0xbe,0xe8,0x14,0x43,0x74,0xa9,0xe1,0x1c,0x5a,0x9c,0xe2,0x2d,0x7c,0xcf,0x28,0x85,0xe8,0x52,0xc1,0x37,0xb4,0x39,0xc5,0x5a,0xf7,0x9e,0x4f,0x0a,0xd1,0xa3,0x82,0x6e,0x68,0x71,0x8a,0xb3,0xee,0x3c,0x9e,0x15,0xa2,0x46,0x04,0xdc,0xd0,0xe2,0x14,0x67,0xdd,0x79,0x3c,0x29,0x44,0x8d,0x08,0xb8,0xa1,0xc5,0x28,0xcd,0xba,0xf1,0x78,0x53,0x87,0x1a,0x10,0x71,0x42,0x89,0x4f,0x9b,0x74,0xe2,0xf0,0xa6,0x0e,0x33,0x20,0xff].concat(new Array(32).fill(0));
export const FREQ_HI = [0x01,0x01,0x01,0x01,0x01,0x01,0x01,0x01,0x01,0x01,0x01,0x02,0x02,0x02,0x02,0x02,0x02,0x02,0x03,0x03,0x03,0x03,0x03,0x04,0x04,0x04,0x04,0x05,0x05,0x05,0x06,0x06,0x06,0x07,0x07,0x08,0x08,0x09,0x09,0x0a,0x0a,0x0b,0x0c,0x0d,0x0d,0x0e,0x0f,0x10,0x11,0x12,0x13,0x14,0x15,0x17,0x18,0x1a,0x1b,0x1d,0x1f,0x20,0x22,0x24,0x27,0x29,0x2b,0x2e,0x31,0x34,0x37,0x3a,0x3e,0x41,0x45,0x49,0x4e,0x52,0x57,0x5c,0x62,0x68,0x6e,0x75,0x7c,0x83,0x8b,0x93,0x9c,0xa5,0xaf,0xb9,0xc4,0xd0,0xdd,0xea,0xf8,0xff].concat(new Array(32).fill(0));
export const gtFreq = (n) => FREQ_LO[n & 127] | (FREQ_HI[n & 127] << 8);
// frequency table for a custom A-4 pitch (GoatTracker option -G), 0 = default table
export function gtFreqTable(a4 = 0) {
  if (!a4) return Array.from({ length: 128 }, (_, n) => gtFreq(n));
  const base = a4 * (16777216.0 / 985248.0) * Math.pow(2.0, 0.25) / 32.0;
  return Array.from({ length: 128 }, (_, c) => (c < 96 ? Math.min(0xFFFF, Math.floor(base * Math.pow(2, c / 12) + 0.5)) : 0));
}

const CMD_DONOTHING = 0, CMD_PORTAUP = 1, CMD_PORTADOWN = 2, CMD_TONEPORTA = 3, CMD_VIBRATO = 4, CMD_SETAD = 5,
  CMD_SETSR = 6, CMD_SETWAVE = 7, CMD_SETWAVEPTR = 8, CMD_SETPULSEPTR = 9, CMD_SETFILTERPTR = 10,
  CMD_SETFILTERCTRL = 11, CMD_SETFILTERCUTOFF = 12, CMD_SETMASTERVOL = 13, CMD_FUNKTEMPO = 14, CMD_SETTEMPO = 15;
const WTBL = 0, PTBL = 1, FTBL = 2, STBL = 3;
const PATT_END = 0x7fffffff;

export class GTPlayer {
  constructor(song, subtune = 0, { adparam = 0x0F00, a4 = 0 } = {}) {
    this.song = song;
    this.ft = gtFreqTable(a4);
    this.sub = subtune;
    this.adparam = adparam;
    // tables padded to 256
    this.lt = song.ltable.map(t => { const a = new Uint8Array(256); a.set(t.slice(0, 255)); return a; });
    this.rt = song.rtable.map(t => { const a = new Uint8Array(256); a.set(t.slice(0, 255)); return a; });
    this.instr = [];
    for (let i = 0; i < 64; i++) {
      const s = song.instr[i];
      this.instr.push(s ? { ad: s.ad, sr: s.sr, ptr: [s.wave, s.pulse, s.filter, s.speed], vibdelay: s.vibdelay, gatetimer: s.gatetimer, firstwave: s.firstwave }
        : { ad: 0, sr: 0, ptr: [0, 0, 0, 0], vibdelay: 0, gatetimer: 0, firstwave: 0 });
    }
    this.pattern = []; this.pattlen = [];
    for (let i = 0; i < GT.MAX_PATT; i++) {
      const rows = song.patterns[i] || [];
      const a = new Uint8Array(rows.length * 4 + 8);
      rows.forEach((r, k) => { a[k * 4] = r[0]; a[k * 4 + 1] = r[1]; a[k * 4 + 2] = r[2]; a[k * 4 + 3] = r[3]; });
      a[rows.length * 4] = GT.ENDPATT;
      this.pattern.push(a); this.pattlen.push(rows.length);
    }
    const orders = song.songs[subtune] || song.songs[0];
    this.order = orders.map(o => { const a = new Uint8Array(258); a.set(o.slice(0, 256)); return a; });
    this.songlen = orders.map(o => { const i = o.indexOf(GT.LOOPSONG); return i < 0 ? o.length : i; });
    this.nch = orders.length >= 6 ? 6 : 3;
    this.nsid = this.nch / 3;
    this.sidreg = new Uint8Array(25 * this.nsid);
    this.rb = Array.from({ length: this.nch }, (_, c) => ((c / 3) | 0) * 25 + (c % 3) * 7);
    this.chn = Array.from({ length: this.nch }, () => ({
      trans: 0, instr: 1, note: 0, lastnote: 0, newnote: 0, pattptr: 0, pattnum: 0, songptr: 0, repeat: 0,
      freq: 0, gate: 0, wave: 0, pulse: 0, ptr: [0, 0], pulsetime: 0, wavetime: 0, vibtime: 0, vibdelay: 0,
      command: 0, cmddata: 0, newcommand: 0, newcmddata: 0, tick: 0, tempo: 5, mute: 0, advance: 1, gatetimer: 0,
    }));
    this.filterctrl = 0; this.filtertype = 0; this.filtercutoff = 0; this.filtertime = 0; this.filterptr = 0;
    this.funktable = [8, 5];
    this.masterfader = 0x0F;
    this.loops = new Array(this.nch).fill(0);
    this.stopped = false;
    this.frames = 0;
    this.start();
  }

  stopsong() { this.stopped = true; }

  start() {
    const c0 = this.chn;
    this.filterctrl = 0; this.filterptr = 0;
    for (let c = 0; c < this.nch; c++) if (!this.songlen[c]) { this.stopped = true; return; }
    for (let c = 0; c < this.nch; c++) {
      const cp = c0[c];
      cp.songptr = 0; cp.command = 0; cp.cmddata = 0; cp.newcommand = 0; cp.newcmddata = 0; cp.advance = 1;
      cp.wave = 0; cp.ptr[WTBL] = 0; cp.newnote = 0; cp.repeat = 0; cp.tick = 6 - 1;
      cp.gatetimer = this.instr[1].gatetimer & 0x3f; cp.pattptr = PATT_END;
      this.funktable = [9 - 1, 6 - 1];
      cp.tempo = 6 - 1;
      const i63 = this.instr[63];
      if (i63.ad >= 2 && !i63.ptr[WTBL]) cp.tempo = i63.ad - 1;
      cp.trans = 0; cp.instr = 1;
      this.sequencer(c, cp);
    }
  }

  sequencer(c, cp) {
    if (cp.pattptr === PATT_END) {
      cp.pattptr = 0;
      if (!cp.advance) return;
      const ord = this.order[c];
      if (ord[cp.songptr] === GT.LOOPSONG) {
        this.loops[c]++;
        cp.looped = true;
        cp.songptr = ord[cp.songptr + 1];
        if (cp.songptr >= this.songlen[c]) { this.stopsong(); cp.songptr = 0; return; }
      }
      if (ord[cp.songptr] >= GT.TRANSDOWN && ord[cp.songptr] < GT.LOOPSONG) {
        cp.trans = (ord[cp.songptr] - GT.TRANSUP) & 0xFF;
        cp.songptr++;
      }
      if (ord[cp.songptr] >= GT.REPEAT && ord[cp.songptr] < GT.TRANSDOWN) {
        cp.repeat = ord[cp.songptr] - GT.REPEAT;
        cp.songptr++;
      }
      cp.pattnum = ord[cp.songptr];
      cp.loadedPos = cp.songptr; cp.switched = true;
      if (cp.repeat) cp.repeat--; else cp.songptr++;
      if (cp.pattnum >= GT.MAX_PATT) { this.stopsong(); cp.pattnum = 0; }
      if (cp.pattptr >= this.pattlen[cp.pattnum] * 4) cp.pattptr = 0;
    }
  }

  speedOf(param) { return param ? ((this.lt[STBL][param - 1] << 8) | this.rt[STBL][param - 1]) : 0; }
  noteSpeed(cp, param) {
    let s = (this.ft[(cp.lastnote + 1) & 127] - this.ft[cp.lastnote & 127]) & 0xFFFF;
    return (s >> this.rt[STBL][param - 1]) & 0xFFFF;
  }

  doPorta(cp, param, up) {
    let speed = this.speedOf(param);
    if (speed >= 0x8000) speed = this.noteSpeed(cp, param);
    cp.freq = (up ? cp.freq + speed : cp.freq - speed) & 0xFFFF;
  }
  doTonePorta(cp, param) {
    const target = this.ft[cp.note & 127];
    if (!param) { cp.freq = target; cp.vibtime = 0; return; }
    let speed = this.speedOf(param);
    if (speed >= 0x8000) speed = this.noteSpeed(cp, param);
    if (cp.freq < target) { cp.freq = (cp.freq + speed) & 0xFFFF; if (cp.freq > target) { cp.freq = target; cp.vibtime = 0; } }
    if (cp.freq > target) { cp.freq = (cp.freq - speed) & 0xFFFF; if (cp.freq < target) { cp.freq = target; cp.vibtime = 0; } }
  }
  doVibrato(cp, param) {
    let speed = 0, cmp = 0;
    if (param) { cmp = this.lt[STBL][param - 1]; speed = this.rt[STBL][param - 1]; }
    if (cmp >= 0x80) { cmp &= 0x7f; speed = this.noteSpeed(cp, param); }
    if (cp.vibtime < 0x80 && cp.vibtime > cmp) cp.vibtime ^= 0xff;
    cp.vibtime = (cp.vibtime + 2) & 0xFF;
    cp.freq = (cp.vibtime & 1) ? (cp.freq - speed) & 0xFFFF : (cp.freq + speed) & 0xFFFF;
  }

  frame() {
    const lt = this.lt, rt = this.rt, sidreg = this.sidreg;
    this.frames++;
    if (this.stopped) {
      for (let c = 0; c < this.nch; c++) sidreg[this.rb[c] + 4] &= 0xFE;
      return sidreg;
    }
    // filter table
    if (this.filterptr) {
      let stop = false;
      if (lt[FTBL][this.filterptr - 1] === 0xff) { this.filterptr = rt[FTBL][this.filterptr - 1]; if (!this.filterptr) stop = true; }
      if (!stop) {
        if (!this.filtertime) {
          if (lt[FTBL][this.filterptr - 1] >= 0x80) {
            this.filtertype = lt[FTBL][this.filterptr - 1] & 0x70;
            this.filterctrl = rt[FTBL][this.filterptr - 1];
            this.filterptr++;
            if (lt[FTBL][this.filterptr - 1] === 0x00) { this.filtercutoff = rt[FTBL][this.filterptr - 1]; this.filterptr++; }
          } else {
            if (lt[FTBL][this.filterptr - 1]) this.filtertime = lt[FTBL][this.filterptr - 1];
            else { this.filtercutoff = rt[FTBL][this.filterptr - 1]; this.filterptr++; }
          }
        }
        if (this.filtertime) {
          this.filtercutoff = (this.filtercutoff + rt[FTBL][this.filterptr - 1]) & 0xFF;
          this.filtertime--;
          if (!this.filtertime) this.filterptr++;
        }
      }
    }
    sidreg[0x15] = 0; sidreg[0x16] = this.filtercutoff; sidreg[0x17] = this.filterctrl;
    sidreg[0x18] = this.filtertype | this.masterfader;
    if (this.nsid > 1) sidreg[25 + 0x18] = this.masterfader;

    for (let c = 0; c < this.nch; c++) {
      const cp = this.chn[c];
      const rb = this.rb[c];
      let iptr = this.instr[cp.instr];
      let stage = 'WAVE';
      cp.tick = (cp.tick - 1) & 0xFF;
      if (cp.tick === 0) stage = 'TICK0';
      else {
        if (cp.tick >= 0x80) {
          if (cp.tempo >= 2) cp.tick = cp.tempo;
          else { cp.tick = this.funktable[cp.tempo]; cp.tempo ^= 1; }
        }
        stage = 'WAVE';
      }
      if (stage === 'TICK0') {
        this.sequencer(c, cp);
        cp.gatetimer = iptr.gatetimer & 0x3f;
        if (cp.newnote) {
          cp.note = (cp.newnote - GT.FIRSTNOTE) & 0xFF;
          cp.command = 0;
          cp.vibdelay = iptr.vibdelay;
          cp.cmddata = iptr.ptr[STBL];
          if (cp.newcommand !== CMD_TONEPORTA) {
            if (iptr.firstwave) {
              if (iptr.firstwave >= 0xfe) cp.gate = iptr.firstwave;
              else { cp.wave = iptr.firstwave; cp.gate = 0xff; }
            }
            cp.ptr[WTBL] = iptr.ptr[WTBL];
            if (iptr.ptr[PTBL]) { cp.ptr[PTBL] = iptr.ptr[PTBL]; cp.pulsetime = 0; }
            if (iptr.ptr[FTBL]) { this.filterptr = iptr.ptr[FTBL]; this.filtertime = 0; }
            sidreg[rb + 5] = iptr.ad;
            sidreg[rb + 6] = iptr.sr;
          }
        }
        switch (cp.newcommand) {
          case CMD_DONOTHING: cp.command = 0; cp.cmddata = iptr.ptr[STBL]; break;
          case CMD_PORTAUP: case CMD_PORTADOWN: cp.vibtime = 0; cp.command = cp.newcommand; cp.cmddata = cp.newcmddata; break;
          case CMD_TONEPORTA: case CMD_VIBRATO: cp.command = cp.newcommand; cp.cmddata = cp.newcmddata; break;
          case CMD_SETAD: sidreg[rb + 5] = cp.newcmddata; break;
          case CMD_SETSR: sidreg[rb + 6] = cp.newcmddata; break;
          case CMD_SETWAVE: cp.wave = cp.newcmddata; break;
          case CMD_SETWAVEPTR: cp.ptr[WTBL] = cp.newcmddata; cp.wavetime = 0; break;
          case CMD_SETPULSEPTR: cp.ptr[PTBL] = cp.newcmddata; cp.pulsetime = 0; break;
          case CMD_SETFILTERPTR: this.filterptr = cp.newcmddata; this.filtertime = 0; break;
          case CMD_SETFILTERCTRL: this.filterctrl = cp.newcmddata; if (!this.filterctrl) this.filterptr = 0; break;
          case CMD_SETFILTERCUTOFF: this.filtercutoff = cp.newcmddata; break;
          case CMD_SETMASTERVOL: if (cp.newcmddata < 0x10) this.masterfader = cp.newcmddata; break;
          case CMD_FUNKTEMPO:
            if (cp.newcmddata) { this.funktable[0] = (lt[STBL][cp.newcmddata - 1] - 1) & 0xFF; this.funktable[1] = (rt[STBL][cp.newcmddata - 1] - 1) & 0xFF; }
            for (const q of this.chn) q.tempo = 0;
            break;
          case CMD_SETTEMPO: {
            let nt = cp.newcmddata & 0x7f;
            if (nt >= 3) nt--;
            if (cp.newcmddata >= 0x80) cp.tempo = nt;
            else { for (const q of this.chn) q.tempo = nt; }
            break;
          }
        }
        if (cp.newnote) {
          cp.newnote = 0;
          if (cp.newcommand !== CMD_TONEPORTA) { this.writeChn(c, cp); continue; }
        }
      }
      // WAVEEXEC
      let goPulse = false, skipTickN = false;
      if (cp.ptr[WTBL]) {
        const wave = lt[WTBL][cp.ptr[WTBL] - 1];
        let note = rt[WTBL][cp.ptr[WTBL] - 1];
        let delayed = false;
        if (wave > 0x0F) {
          if (wave < 0xE0) cp.wave = wave;
          if (wave >= 0xE0 && wave <= 0xEF) cp.wave = wave & 0xf;
          if (wave >= 0xF0 && wave <= 0xFE) {
            const param = rt[WTBL][cp.ptr[WTBL] - 1];
            switch (wave & 0xf) {
              case CMD_PORTAUP: this.doPorta(cp, param, true); break;
              case CMD_PORTADOWN: this.doPorta(cp, param, false); break;
              case CMD_TONEPORTA: this.doTonePorta(cp, param); break;
              case CMD_VIBRATO: this.doVibrato(cp, param); break;
              case CMD_SETAD: sidreg[rb + 5] = param; break;
              case CMD_SETSR: sidreg[rb + 6] = param; break;
              case CMD_SETWAVE: cp.wave = param; break;
              case CMD_SETPULSEPTR: cp.ptr[PTBL] = param; cp.pulsetime = 0; break;
              case CMD_SETFILTERPTR: this.filterptr = param; this.filtertime = 0; break;
              case CMD_SETFILTERCTRL: this.filterctrl = param; if (!this.filterctrl) this.filterptr = 0; break;
              case CMD_SETFILTERCUTOFF: this.filtercutoff = param; break;
              case CMD_SETMASTERVOL: if (cp.newcmddata < 0x10) this.masterfader = param; break;
            }
          }
        } else {
          if (cp.wavetime !== wave) { cp.wavetime = (cp.wavetime + 1) & 0xFF; delayed = true; }
        }
        if (!delayed) {
          cp.wavetime = 0;
          cp.ptr[WTBL] = (cp.ptr[WTBL] + 1) & 0xFF;
          if (lt[WTBL][cp.ptr[WTBL] - 1] === 0xff) cp.ptr[WTBL] = rt[WTBL][cp.ptr[WTBL] - 1];
          if (wave >= 0xF0 && wave <= 0xFE) { goPulse = true; skipTickN = true; }
          else if (note !== 0x80) {
            if (note < 0x80) note = (note + cp.note) & 0xFF;
            note &= 0x7f;
            cp.freq = this.ft[note];
            cp.vibtime = 0;
            cp.lastnote = note;
            goPulse = true; skipTickN = true;
          }
        }
      }
      // TICKNEFFECTS (optimizerealtime: only when tick != 0)
      if (!skipTickN && cp.tick) {
        switch (cp.command) {
          case CMD_PORTAUP: this.doPorta(cp, cp.cmddata, true); break;
          case CMD_PORTADOWN: this.doPorta(cp, cp.cmddata, false); break;
          case CMD_DONOTHING:
            if (!cp.cmddata || !cp.vibdelay) break;
            if (cp.vibdelay > 1) { cp.vibdelay--; break; }
            this.doVibrato(cp, cp.cmddata); break;
          case CMD_VIBRATO: this.doVibrato(cp, cp.cmddata); break;
          case CMD_TONEPORTA: this.doTonePorta(cp, cp.cmddata); break;
        }
      }
      // PULSEEXEC (optimizepulse)
      let getNew = false;
      if (cp.tick === cp.gatetimer) getNew = true;
      else {
        if (cp.ptr[PTBL] && !(!cp.tick && !cp.pattptr)) {
          for (let guard = 0; guard < 4; guard++) {
            if (lt[PTBL][cp.ptr[PTBL] - 1] === 0xff) {
              cp.ptr[PTBL] = rt[PTBL][cp.ptr[PTBL] - 1];
              if (!cp.ptr[PTBL]) break;
              continue;
            }
            break;
          }
          if (cp.ptr[PTBL]) {
            if (!cp.pulsetime) {
              if (lt[PTBL][cp.ptr[PTBL] - 1] >= 0x80) {
                cp.pulse = ((lt[PTBL][cp.ptr[PTBL] - 1] & 0xf) << 8) | rt[PTBL][cp.ptr[PTBL] - 1];
                cp.ptr[PTBL] = (cp.ptr[PTBL] + 1) & 0xFF;
              } else cp.pulsetime = lt[PTBL][cp.ptr[PTBL] - 1];
            }
            if (cp.pulsetime) {
              const sp = rt[PTBL][cp.ptr[PTBL] - 1];
              if (sp < 0x80) cp.pulse = (cp.pulse + sp) & 0xfff;
              else cp.pulse = (cp.pulse + sp - 0x100) & 0xfff;
              cp.pulsetime--;
              if (!cp.pulsetime) cp.ptr[PTBL] = (cp.ptr[PTBL] + 1) & 0xFF;
            }
          }
        }
        if (cp.tick === cp.gatetimer) getNew = true;
      }
      if (getNew) {
        const pt = this.pattern[cp.pattnum];
        const newnote = pt[cp.pattptr];
        if (pt[cp.pattptr + 1]) cp.instr = pt[cp.pattptr + 1];
        cp.newcommand = pt[cp.pattptr + 2];
        cp.newcmddata = pt[cp.pattptr + 3];
        cp.pattptr += 4;
        if (pt[cp.pattptr] === GT.ENDPATT) cp.pattptr = PATT_END;
        if (newnote === GT.KEYOFF) cp.gate = 0xfe;
        if (newnote === GT.KEYON) cp.gate = 0xff;
        if (newnote <= GT.LASTNOTE) {
          cp.newnote = (newnote + cp.trans) & 0xFF;
          if (cp.newcommand !== CMD_TONEPORTA) {
            const gi = this.instr[cp.instr];
            if (!(gi.gatetimer & 0x40)) {
              cp.gate = 0xfe;
              if (!(gi.gatetimer & 0x80)) {
                sidreg[rb + 5] = this.adparam >> 8;
                sidreg[rb + 6] = this.adparam & 0xff;
              }
            }
          }
        }
      }
      this.writeChn(c, cp);
    }
    return sidreg;
  }

  writeChn(c, cp) {
    const s = this.sidreg, b = this.rb[c];
    if (cp.mute) { s[b + 4] = cp.wave = 0x08; return; }
    s[b] = cp.freq & 0xff;
    s[b + 1] = cp.freq >> 8;
    s[b + 2] = cp.pulse & 0xfe;
    s[b + 3] = cp.pulse >> 8;
    s[b + 4] = cp.wave & cp.gate;
  }
}
