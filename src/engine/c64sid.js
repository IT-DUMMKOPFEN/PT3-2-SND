// SID file (PSID / RSID) loader and minimal C64 environment:
// 64K RAM, banking via $01, tiny KERNAL stub, VIC raster IRQ, CIA1 (IRQ) and CIA2 (NMI) timers, 1-3 SIDs.

import { CPU6502 } from './cpu6502.js';
import { SID, PAL_CLOCK, NTSC_CLOCK } from './sid.js';

function str(b, off, len) {
  let s = '';
  for (let i = 0; i < len; i++) { const c = b[off + i]; if (!c) break; s += String.fromCharCode(c); }
  return s.trim();
}

export function parseSIDFile(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const magic = String.fromCharCode(b[0], b[1], b[2], b[3]);
  if (magic !== 'PSID' && magic !== 'RSID') throw new Error('Keine PSID/RSID-Datei');
  const w = (o) => (b[o] << 8) | b[o + 1];
  const version = w(4), dataOffset = w(6);
  let load = w(8);
  const init = w(10), play = w(12), songs = w(14) || 1, start = w(16) || 1;
  const speed = ((b[18] << 24) | (b[19] << 16) | (b[20] << 8) | b[21]) >>> 0;
  const info = {
    type: magic, version, dataOffset, load, init, play, songs, start, speed,
    name: str(b, 0x16, 32), author: str(b, 0x36, 32), released: str(b, 0x56, 32),
    flags: version >= 2 ? w(0x76) : 0, sid2: 0, sid3: 0,
  };
  let data = b.subarray(dataOffset);
  if (load === 0) { load = data[0] | (data[1] << 8); data = data.subarray(2); }
  info.load = load;
  info.data = data;
  info.end = load + data.length;
  const clk = (info.flags >> 2) & 3;
  info.ntsc = clk === 2;
  const mdl = (info.flags >> 4) & 3;
  info.model = mdl === 2 ? '8580' : '6581';
  if (version >= 3 && b.length > 0x7A) { const a = b[0x7A]; if (a >= 0x42 && a <= 0xFE && !(a >= 0x80 && a < 0xA0)) info.sid2 = 0xD000 | (a << 4); }
  if (version >= 4 && b.length > 0x7B) { const a = b[0x7B]; if (a >= 0x42 && a <= 0xFE && !(a >= 0x80 && a < 0xA0)) info.sid3 = 0xD000 | (a << 4); }
  info.init = info.init || load;
  return info;
}

const IDLE = 0xFFF0; // never executed – the CPU is parked when PC reaches it

class CIA {
  constructor(isNmi) { this.isNmi = isNmi; this.reset(); }
  reset() {
    this.ta = 0xFFFF; this.tb = 0xFFFF; this.la = 0xFFFF; this.lb = 0xFFFF;
    this.cra = 0; this.crb = 0; this.icr = 0; this.mask = 0; this.regs = new Uint8Array(16);
  }
  advance(dt) {
    let ua = 0;
    if (this.cra & 1) {
      this.ta -= dt;
      while (this.ta < 0) {
        ua++; this.icr |= 1;
        if (this.cra & 8) { this.cra &= ~1; this.ta = this.la; break; }
        this.ta += this.la + 1;
      }
    }
    if (this.crb & 1) {
      const mode = (this.crb >> 5) & 3;
      const n = mode === 0 ? dt : (mode === 2 ? ua : 0);
      if (n) {
        this.tb -= n;
        while (this.tb < 0) {
          this.icr |= 2;
          if (this.crb & 8) { this.crb &= ~1; this.tb = this.lb; break; }
          this.tb += this.lb + 1;
        }
      }
    }
  }
  line() { return (this.icr & this.mask & 0x1F) !== 0; }
  read(r) {
    switch (r) {
      case 0: case 1: return 0xFF;
      case 4: return this.ta & 0xFF; case 5: return (this.ta >> 8) & 0xFF;
      case 6: return this.tb & 0xFF; case 7: return (this.tb >> 8) & 0xFF;
      case 13: { const v = this.icr | (this.line() ? 0x80 : 0); this.icr = 0; return v; }
      case 14: return this.cra; case 15: return this.crb;
      default: return this.regs[r];
    }
  }
  write(r, v) {
    this.regs[r] = v;
    switch (r) {
      case 4: this.la = (this.la & 0xFF00) | v; break;
      case 5: this.la = (this.la & 0xFF) | (v << 8); if (!(this.cra & 1)) this.ta = this.la; break;
      case 6: this.lb = (this.lb & 0xFF00) | v; break;
      case 7: this.lb = (this.lb & 0xFF) | (v << 8); if (!(this.crb & 1)) this.tb = this.lb; break;
      case 13: if (v & 0x80) this.mask |= v & 0x1F; else this.mask &= ~(v & 0x1F); break;
      case 14: this.cra = v & 0xEF; if (v & 0x10) this.ta = this.la; break;
      case 15: this.crb = v & 0xEF; if (v & 0x10) this.tb = this.lb; break;
    }
  }
}

function buildKernal() {
  const k = new Uint8Array(0x2000).fill(0x60); // RTS everywhere
  const put = (addr, bytes) => bytes.forEach((v, i) => { k[addr - 0xE000 + i] = v; });
  // IRQ entry ($FF48): PHA TXA PHA TYA PHA TSX LDA $0104,X AND #$10 BEQ +3 JMP ($0316) JMP ($0314)
  put(0xFF48, [0x48, 0x8A, 0x48, 0x98, 0x48, 0xBA, 0xBD, 0x04, 0x01, 0x29, 0x10, 0xF0, 0x03, 0x6C, 0x16, 0x03, 0x6C, 0x14, 0x03]);
  // $EA31: LDA $DC0D ; JMP $EA81   |  $EA7E: LDA $DC0D | $EA81: PLA TAY PLA TAX PLA RTI
  put(0xEA31, [0xAD, 0x0D, 0xDC, 0x4C, 0x81, 0xEA]);
  put(0xEA7E, [0xAD, 0x0D, 0xDC, 0x68, 0xA8, 0x68, 0xAA, 0x68, 0x40]);
  // NMI entry ($FE43): SEI JMP ($0318) ; $FE47: RTI ; $FEBC: PLA TAY PLA TAX PLA RTI
  put(0xFE43, [0x78, 0x6C, 0x18, 0x03]);
  put(0xFE47, [0x40]);
  put(0xFEBC, [0x68, 0xA8, 0x68, 0xAA, 0x68, 0x40]);
  put(0xFFFA, [0x43, 0xFE, 0xE2, 0xFC, 0x48, 0xFF]);
  return k;
}
const KERNAL = buildKernal();

export class C64SidMachine {
  constructor(info, { song = info.start, model = info.model, sampleRate = 44100, forceNtsc } = {}) {
    this.info = info;
    this.ntsc = forceNtsc ?? info.ntsc;
    this.clockRate = this.ntsc ? NTSC_CLOCK : PAL_CLOCK;
    this.linesPerFrame = this.ntsc ? 263 : 312;
    this.cyclesPerLine = this.ntsc ? 65 : 63;
    this.frameCycles = this.linesPerFrame * this.cyclesPerLine;
    this.ram = new Uint8Array(65536);
    this.sids = [new SID({ clock: this.clockRate, sampleRate, model })];
    if (info.sid2) this.sids.push(new SID({ clock: this.clockRate, sampleRate, model }));
    if (info.sid3) this.sids.push(new SID({ clock: this.clockRate, sampleRate, model }));
    this.sidAddr = [0xD400, info.sid2, info.sid3].slice(0, this.sids.length);
    this.sidClocked = 0;
    this.cia1 = new CIA(false); this.cia2 = new CIA(true);
    this.vic = { ctrl1: 0x1B, raster: 0, cmp: 0x137, irq: 0, mask: 0 };
    this.cpu = new CPU6502((a) => this.read(a), (a, v) => this.write(a, v));
    this.song = song;
    this.init();
  }

  bankFor(addr) {
    if (addr < 0xA000) return 0x37;
    if (addr < 0xD000) return 0x36;
    if (addr < 0xE000) return 0x34;
    return 0x35;
  }

  read(a) {
    const port = this.ram[1] | (~this.ram[0] & 0x07);
    if (a >= 0xE000) return (port & 2) ? KERNAL[a - 0xE000] : this.ram[a];
    if (a >= 0xD000 && a < 0xE000 && (port & 3) && (port & 4)) return this.ioRead(a);
    return this.ram[a];
  }
  write(a, v) {
    const port = this.ram[1] | (~this.ram[0] & 0x07);
    if (a >= 0xD000 && a < 0xE000 && (port & 3) && (port & 4)) { this.ioWrite(a, v); return; }
    this.ram[a] = v;
  }
  catchUpSid() {
    const now = this.cpu.cycles;
    const dt = now - this.sidClocked;
    if (dt > 0) { for (const s of this.sids) s.clock(dt); this.sidClocked = now; }
  }
  sidIndex(a) {
    for (let i = this.sids.length - 1; i >= 1; i--) if (a >= this.sidAddr[i] && a < this.sidAddr[i] + 32) return i;
    if (a >= 0xD400 && a < 0xD800) return 0;
    return -1;
  }
  ioRead(a) {
    const si = this.sidIndex(a);
    if (si >= 0) { this.catchUpSid(); return this.sids[si].read(a & 31); }
    if (a < 0xD400) {
      const r = a & 0x3F;
      this.updateRaster();
      if (r === 0x11) return (this.vic.ctrl1 & 0x7F) | ((this.vic.raster >> 1) & 0x80);
      if (r === 0x12) return this.vic.raster & 0xFF;
      if (r === 0x19) return this.vic.irq | (this.vic.irq & this.vic.mask ? 0x80 : 0) | 0x70;
      if (r === 0x1A) return this.vic.mask | 0xF0;
      return 0;
    }
    if (a >= 0xDC00 && a < 0xDD00) { this.syncTimers(); return this.cia1.read(a & 15); }
    if (a >= 0xDD00 && a < 0xDE00) { this.syncTimers(); return this.cia2.read(a & 15); }
    return 0;
  }
  ioWrite(a, v) {
    const si = this.sidIndex(a);
    if (si >= 0) { this.catchUpSid(); this.sids[si].write(a & 31, v); return; }
    if (a < 0xD400) {
      const r = a & 0x3F;
      if (r === 0x11) { this.vic.ctrl1 = v; this.vic.cmp = (this.vic.cmp & 0xFF) | ((v & 0x80) << 1); }
      else if (r === 0x12) this.vic.cmp = (this.vic.cmp & 0x100) | v;
      else if (r === 0x19) this.vic.irq &= ~(v & 0x0F);
      else if (r === 0x1A) this.vic.mask = v & 0x0F;
      return;
    }
    if (a >= 0xDC00 && a < 0xDD00) { this.syncTimers(); this.cia1.write(a & 15, v); return; }
    if (a >= 0xDD00 && a < 0xDE00) { this.syncTimers(); this.cia2.write(a & 15, v); return; }
  }
  syncTimers() {
    const dt = this.cpu.cycles - this.timerClocked;
    if (dt > 0) { this.cia1.advance(dt); this.cia2.advance(dt); this.timerClocked = this.cpu.cycles; }
  }
  updateRaster() {
    const line = Math.floor((this.cpu.cycles % this.frameCycles) / this.cyclesPerLine);
    if (line !== this.vic.raster) {
      // check whether compare line was passed
      const from = this.vic.raster, to = line;
      const cmp = this.vic.cmp;
      const passed = from < to ? (cmp > from && cmp <= to) : (cmp > from || cmp <= to);
      if (passed) this.vic.irq |= 1;
      this.vic.raster = line;
    }
  }
  irqLine() { return this.cia1.line() || ((this.vic.irq & this.vic.mask) !== 0); }

  callRoutine(addr, a = 0) {
    const cpu = this.cpu;
    cpu.push((IDLE - 1) >> 8); cpu.push((IDLE - 1) & 0xFF);
    cpu.pc = addr; cpu.a = a; cpu.x = 0; cpu.y = 0;
  }

  init() {
    const info = this.info, ram = this.ram;
    ram.set(info.data.subarray(0, Math.min(info.data.length, 65536 - info.load)), info.load);
    ram[0] = 0x2F; ram[1] = 0x37;
    ram[0x314] = 0x31; ram[0x315] = 0xEA; ram[0x316] = 0x66; ram[0x317] = 0xFE; ram[0x318] = 0x47; ram[0x319] = 0xFE;
    ram[0x2A6] = this.ntsc ? 0 : 1; // PAL/NTSC flag
    this.cpu.cycles = 0; this.sidClocked = 0; this.timerClocked = 0;
    const cia1 = this.cia1;
    const lat = this.ntsc ? 0x4295 : 0x4025;
    cia1.la = lat; cia1.ta = lat; cia1.cra = 1; cia1.mask = 1;
    for (const s of this.sids) s.reset();
    this.irqMode = info.type === 'RSID' || info.play === 0;
    const songIdx = Math.max(0, Math.min(info.songs - 1, (this.song | 0) - 1));
    this.useCiaSpeed = info.type === 'RSID' ? true : !!((info.speed >>> Math.min(songIdx, 31)) & 1);
    if (!this.irqMode) ram[1] = this.bankFor(info.init);
    this.cpu.s = 0xFF;
    this.cpu.p = 0x24;
    this.callRoutine(info.init, songIdx);
    this.idle = false;
    // run init (max ~2 seconds)
    const limit = this.clockRate * 2;
    while (!this.idle && this.cpu.cycles < limit) this.stepCpu();
    if (!this.irqMode) {
      ram[1] = this.bankFor(info.play);
      this.playPeriod = this.useCiaSpeed ? ((cia1.la || lat) + 1) : this.frameCycles;
      if (!this.useCiaSpeed) this.playPeriod = this.frameCycles;
    }
    this.nextPlay = this.cpu.cycles;
    if (this.irqMode) this.cpu.p &= ~0x04; // allow interrupts
  }

  stepCpu() {
    const cpu = this.cpu;
    if (cpu.pc === IDLE) { this.idle = true; return; }
    const before = cpu.cycles;
    cpu.irqLine = this.irqMode && this.irqLine();
    cpu.step();
    const dt = cpu.cycles - before;
    this.timerClocked += 0; // timers synced lazily below
    this.syncTimers();
    this.updateRaster();
    if (this.cia2.line()) { if (!this.nmiHeld) { cpu.nmiPending = true; this.nmiHeld = true; } } else this.nmiHeld = false;
    if (cpu.pc === IDLE) this.idle = true;
    return dt;
  }

  // Run the machine for n cycles.
  run(n) {
    const end = this.cpu.cycles + n;
    const cpu = this.cpu;
    let guard = 0;
    while (cpu.cycles < end) {
      if (!this.irqMode && this.idle && cpu.cycles >= this.nextPlay) {
        this.nextPlay += this.playPeriod;
        this.callRoutine(this.info.play, 0);
        this.idle = false;
      }
      if (this.idle) {
        // fast-forward while parked, checking for interrupts every few cycles
        let stepTo = Math.min(end, cpu.cycles + 32);
        if (!this.irqMode) stepTo = Math.min(stepTo, Math.max(this.nextPlay, cpu.cycles + 1));
        cpu.cycles = stepTo;
        this.syncTimers(); this.updateRaster();
        if (this.irqMode) {
          if (this.cia2.line()) { if (!this.nmiHeld) { cpu.nmiPending = true; this.nmiHeld = true; } } else this.nmiHeld = false;
          if (cpu.nmiPending || (this.irqLine() && !(cpu.p & 4))) {
            cpu.irqLine = this.irqLine();
            this.idle = false;
            cpu.pc = IDLE;
            cpu.step(); // takes the interrupt, pushes IDLE as return address
          }
        }
        continue;
      }
      this.stepCpu();
      if (++guard > 5000000) break;
    }
    this.catchUpSid();
  }

  sidState(i = 0) {
    const s = this.sids[i];
    return { regs: s.regs.slice(0, 25), env: s.envLevels(), freq: s.v.map(v => v.freq) };
  }
}
