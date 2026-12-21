// NMOS 6502 / 6510 CPU core (documented + common undocumented opcodes, decimal mode, IRQ/NMI)

const T = `
BRK imp 7|ORA izx 6|JAM imp 2|SLO izx 8|NOP zp 3|ORA zp 3|ASL zp 5|SLO zp 5|PHP imp 3|ORA imm 2|ASL acc 2|ANC imm 2|NOP abs 4|ORA abs 4|ASL abs 6|SLO abs 6
BPL rel 2|ORA izy 5|JAM imp 2|SLO izy 8|NOP zpx 4|ORA zpx 4|ASL zpx 6|SLO zpx 6|CLC imp 2|ORA aby 4|NOP imp 2|SLO aby 7|NOP abx 4|ORA abx 4|ASL abx 7|SLO abx 7
JSR abs 6|AND izx 6|JAM imp 2|RLA izx 8|BIT zp 3|AND zp 3|ROL zp 5|RLA zp 5|PLP imp 4|AND imm 2|ROL acc 2|ANC imm 2|BIT abs 4|AND abs 4|ROL abs 6|RLA abs 6
BMI rel 2|AND izy 5|JAM imp 2|RLA izy 8|NOP zpx 4|AND zpx 4|ROL zpx 6|RLA zpx 6|SEC imp 2|AND aby 4|NOP imp 2|RLA aby 7|NOP abx 4|AND abx 4|ROL abx 7|RLA abx 7
RTI imp 6|EOR izx 6|JAM imp 2|SRE izx 8|NOP zp 3|EOR zp 3|LSR zp 5|SRE zp 5|PHA imp 3|EOR imm 2|LSR acc 2|ALR imm 2|JMP abs 3|EOR abs 4|LSR abs 6|SRE abs 6
BVC rel 2|EOR izy 5|JAM imp 2|SRE izy 8|NOP zpx 4|EOR zpx 4|LSR zpx 6|SRE zpx 6|CLI imp 2|EOR aby 4|NOP imp 2|SRE aby 7|NOP abx 4|EOR abx 4|LSR abx 7|SRE abx 7
RTS imp 6|ADC izx 6|JAM imp 2|RRA izx 8|NOP zp 3|ADC zp 3|ROR zp 5|RRA zp 5|PLA imp 4|ADC imm 2|ROR acc 2|ARR imm 2|JMP ind 5|ADC abs 4|ROR abs 6|RRA abs 6
BVS rel 2|ADC izy 5|JAM imp 2|RRA izy 8|NOP zpx 4|ADC zpx 4|ROR zpx 6|RRA zpx 6|SEI imp 2|ADC aby 4|NOP imp 2|RRA aby 7|NOP abx 4|ADC abx 4|ROR abx 7|RRA abx 7
NOP imm 2|STA izx 6|NOP imm 2|SAX izx 6|STY zp 3|STA zp 3|STX zp 3|SAX zp 3|DEY imp 2|NOP imm 2|TXA imp 2|XAA imm 2|STY abs 4|STA abs 4|STX abs 4|SAX abs 4
BCC rel 2|STA izyw 6|JAM imp 2|SHA izyw 6|STY zpx 4|STA zpx 4|STX zpy 4|SAX zpy 4|TYA imp 2|STA abyw 5|TXS imp 2|TAS abyw 5|SHY abxw 5|STA abxw 5|SHX abyw 5|SHA abyw 5
LDY imm 2|LDA izx 6|LDX imm 2|LAX izx 6|LDY zp 3|LDA zp 3|LDX zp 3|LAX zp 3|TAY imp 2|LDA imm 2|TAX imp 2|LXA imm 2|LDY abs 4|LDA abs 4|LDX abs 4|LAX abs 4
BCS rel 2|LDA izy 5|JAM imp 2|LAX izy 5|LDY zpx 4|LDA zpx 4|LDX zpy 4|LAX zpy 4|CLV imp 2|LDA aby 4|TSX imp 2|LAS aby 4|LDY abx 4|LDA abx 4|LDX aby 4|LAX aby 4
CPY imm 2|CMP izx 6|NOP imm 2|DCP izx 8|CPY zp 3|CMP zp 3|DEC zp 5|DCP zp 5|INY imp 2|CMP imm 2|DEX imp 2|SBX imm 2|CPY abs 4|CMP abs 4|DEC abs 6|DCP abs 6
BNE rel 2|CMP izy 5|JAM imp 2|DCP izyw 8|NOP zpx 4|CMP zpx 4|DEC zpx 6|DCP zpx 6|CLD imp 2|CMP aby 4|NOP imp 2|DCP abyw 7|NOP abx 4|CMP abx 4|DEC abxw 7|DCP abxw 7
CPX imm 2|SBC izx 6|NOP imm 2|ISC izx 8|CPX zp 3|SBC zp 3|INC zp 5|ISC zp 5|INX imp 2|SBC imm 2|NOP imp 2|SBC imm 2|CPX abs 4|SBC abs 4|INC abs 6|ISC abs 6
BEQ rel 2|SBC izy 5|JAM imp 2|ISC izyw 8|NOP zpx 4|SBC zpx 4|INC zpx 6|ISC zpx 6|SED imp 2|SBC aby 4|NOP imp 2|ISC abyw 7|NOP abx 4|SBC abx 4|INC abxw 7|ISC abxw 7`;

const OPS = [];
T.trim().split('\n').forEach(line => line.split('|').forEach(e => {
  const [m, mode, cyc] = e.trim().split(' ');
  OPS.push({ m, mode, cyc: +cyc });
}));

const FC = 1, FZ = 2, FI = 4, FD = 8, FB = 16, FU = 32, FV = 64, FN = 128;

export class CPU6502 {
  constructor(read, write) {
    this.read = read; this.write = write;
    this.a = 0; this.x = 0; this.y = 0; this.s = 0xFD; this.p = FI | FU; this.pc = 0;
    this.cycles = 0; this.irqLine = false; this.nmiPending = false; this.jammed = false;
  }
  push(v) { this.write(0x100 | this.s, v & 0xFF); this.s = (this.s - 1) & 0xFF; }
  pop() { this.s = (this.s + 1) & 0xFF; return this.read(0x100 | this.s); }
  nz(v) { this.p = (this.p & ~(FZ | FN)) | (v & 0x80) | ((v & 0xFF) ? 0 : FZ); return v & 0xFF; }
  rd16(a) { return this.read(a) | (this.read((a + 1) & 0xFFFF) << 8); }
  interrupt(vec, brk) {
    this.push(this.pc >> 8); this.push(this.pc);
    this.push((this.p | FU | (brk ? FB : 0)) & ~(brk ? 0 : FB));
    this.p |= FI;
    this.pc = this.rd16(vec);
    this.cycles += 7;
  }
  adc(v) {
    const c = this.p & FC;
    if (this.p & FD) {
      let lo = (this.a & 15) + (v & 15) + c;
      let hi = (this.a >> 4) + (v >> 4);
      if (lo > 9) { lo += 6; hi++; }
      const z = ((this.a + v + c) & 0xFF) === 0;
      const n = hi & 8;
      const ov = (~(this.a ^ v) & (this.a ^ (hi << 4)) & 0x80);
      if (hi > 9) hi += 6;
      this.p = (this.p & ~(FC | FZ | FN | FV)) | (hi > 15 ? FC : 0) | (z ? FZ : 0) | (n ? FN : 0) | (ov ? FV : 0);
      this.a = ((hi << 4) | (lo & 15)) & 0xFF;
    } else {
      const r = this.a + v + c;
      this.p = (this.p & ~(FC | FV)) | (r > 255 ? FC : 0) | ((~(this.a ^ v) & (this.a ^ r) & 0x80) ? FV : 0);
      this.a = this.nz(r);
    }
  }
  sbc(v) {
    const c = this.p & FC;
    const r = this.a - v - (1 - c);
    const ov = ((this.a ^ v) & (this.a ^ r) & 0x80);
    if (this.p & FD) {
      let lo = (this.a & 15) - (v & 15) - (1 - c);
      let hi = (this.a >> 4) - (v >> 4);
      if (lo < 0) { lo -= 6; hi--; }
      if (hi < 0) hi -= 6;
      this.p = (this.p & ~(FC | FV)) | (r >= 0 ? FC : 0) | (ov ? FV : 0);
      this.nz(r);
      this.a = ((hi << 4) | (lo & 15)) & 0xFF;
    } else {
      this.p = (this.p & ~(FC | FV)) | (r >= 0 ? FC : 0) | (ov ? FV : 0);
      this.a = this.nz(r);
    }
  }
  cmp(r, v) { const t = r - v; this.p = (this.p & ~FC) | (t >= 0 ? FC : 0); this.nz(t); }

  // Execute one instruction (handles pending interrupts first). Returns cycles used.
  step() {
    const start = this.cycles;
    if (this.nmiPending) { this.nmiPending = false; this.interrupt(0xFFFA, false); return this.cycles - start; }
    if (this.irqLine && !(this.p & FI)) { this.interrupt(0xFFFE, false); return this.cycles - start; }
    if (this.jammed) { this.cycles += 2; return 2; }
    const op = this.read(this.pc);
    this.pc = (this.pc + 1) & 0xFFFF;
    const o = OPS[op];
    let addr = 0, extra = 0;
    const rd = this.read;
    switch (o.mode) {
      case 'imp': case 'acc': break;
      case 'imm': addr = this.pc; this.pc = (this.pc + 1) & 0xFFFF; break;
      case 'zp': addr = rd(this.pc); this.pc = (this.pc + 1) & 0xFFFF; break;
      case 'zpx': addr = (rd(this.pc) + this.x) & 0xFF; this.pc = (this.pc + 1) & 0xFFFF; break;
      case 'zpy': addr = (rd(this.pc) + this.y) & 0xFF; this.pc = (this.pc + 1) & 0xFFFF; break;
      case 'abs': addr = this.rd16(this.pc); this.pc = (this.pc + 2) & 0xFFFF; break;
      case 'abx': case 'abxw': { const b = this.rd16(this.pc); this.pc = (this.pc + 2) & 0xFFFF; addr = (b + this.x) & 0xFFFF; if (o.mode === 'abx' && ((b ^ addr) & 0xFF00)) extra = 1; break; }
      case 'aby': case 'abyw': { const b = this.rd16(this.pc); this.pc = (this.pc + 2) & 0xFFFF; addr = (b + this.y) & 0xFFFF; if (o.mode === 'aby' && ((b ^ addr) & 0xFF00)) extra = 1; break; }
      case 'ind': { const p = this.rd16(this.pc); this.pc = (this.pc + 2) & 0xFFFF; addr = rd(p) | (rd((p & 0xFF00) | ((p + 1) & 0xFF)) << 8); break; }
      case 'izx': { const z = (rd(this.pc) + this.x) & 0xFF; this.pc = (this.pc + 1) & 0xFFFF; addr = rd(z) | (rd((z + 1) & 0xFF) << 8); break; }
      case 'izy': case 'izyw': { const z = rd(this.pc); this.pc = (this.pc + 1) & 0xFFFF; const b = rd(z) | (rd((z + 1) & 0xFF) << 8); addr = (b + this.y) & 0xFFFF; if (o.mode === 'izy' && ((b ^ addr) & 0xFF00)) extra = 1; break; }
      case 'rel': { let off = rd(this.pc); this.pc = (this.pc + 1) & 0xFFFF; if (off & 0x80) off -= 256; addr = (this.pc + off) & 0xFFFF; break; }
    }
    this.cycles += o.cyc;
    const br = (cond) => { if (cond) { this.cycles += ((this.pc ^ addr) & 0xFF00) ? 2 : 1; this.pc = addr; } };
    switch (o.m) {
      case 'LDA': this.a = this.nz(rd(addr)); this.cycles += extra; break;
      case 'LDX': this.x = this.nz(rd(addr)); this.cycles += extra; break;
      case 'LDY': this.y = this.nz(rd(addr)); this.cycles += extra; break;
      case 'LAX': this.a = this.x = this.nz(rd(addr)); this.cycles += extra; break;
      case 'LXA': this.a = this.x = this.nz((this.a | 0xEE) & rd(addr)); break;
      case 'LAS': { const v = rd(addr) & this.s; this.a = this.x = this.s = v; this.nz(v); this.cycles += extra; break; }
      case 'STA': this.write(addr, this.a); break;
      case 'STX': this.write(addr, this.x); break;
      case 'STY': this.write(addr, this.y); break;
      case 'SAX': this.write(addr, this.a & this.x); break;
      case 'SHA': this.write(addr, this.a & this.x & (((addr >> 8) + 1) & 0xFF)); break;
      case 'SHX': this.write(addr, this.x & (((addr >> 8) + 1) & 0xFF)); break;
      case 'SHY': this.write(addr, this.y & (((addr >> 8) + 1) & 0xFF)); break;
      case 'TAS': this.s = this.a & this.x; this.write(addr, this.s & (((addr >> 8) + 1) & 0xFF)); break;
      case 'TAX': this.x = this.nz(this.a); break;
      case 'TAY': this.y = this.nz(this.a); break;
      case 'TXA': this.a = this.nz(this.x); break;
      case 'TYA': this.a = this.nz(this.y); break;
      case 'TSX': this.x = this.nz(this.s); break;
      case 'TXS': this.s = this.x; break;
      case 'PHA': this.push(this.a); break;
      case 'PHP': this.push(this.p | FB | FU); break;
      case 'PLA': this.a = this.nz(this.pop()); break;
      case 'PLP': this.p = (this.pop() & ~FB) | FU; break;
      case 'AND': this.a = this.nz(this.a & rd(addr)); this.cycles += extra; break;
      case 'ORA': this.a = this.nz(this.a | rd(addr)); this.cycles += extra; break;
      case 'EOR': this.a = this.nz(this.a ^ rd(addr)); this.cycles += extra; break;
      case 'ADC': this.adc(rd(addr)); this.cycles += extra; break;
      case 'SBC': this.sbc(rd(addr)); this.cycles += extra; break;
      case 'CMP': this.cmp(this.a, rd(addr)); this.cycles += extra; break;
      case 'CPX': this.cmp(this.x, rd(addr)); break;
      case 'CPY': this.cmp(this.y, rd(addr)); break;
      case 'BIT': { const v = rd(addr); this.p = (this.p & ~(FZ | FV | FN)) | (v & 0xC0) | ((this.a & v) ? 0 : FZ); break; }
      case 'INC': { const v = (rd(addr) + 1) & 0xFF; this.write(addr, v); this.nz(v); break; }
      case 'DEC': { const v = (rd(addr) - 1) & 0xFF; this.write(addr, v); this.nz(v); break; }
      case 'INX': this.x = this.nz(this.x + 1); break;
      case 'INY': this.y = this.nz(this.y + 1); break;
      case 'DEX': this.x = this.nz(this.x - 1); break;
      case 'DEY': this.y = this.nz(this.y - 1); break;
      case 'ASL': case 'LSR': case 'ROL': case 'ROR': {
        let v = o.mode === 'acc' ? this.a : rd(addr);
        const c = this.p & FC;
        let nc;
        if (o.m === 'ASL') { nc = v >> 7; v = (v << 1) & 0xFF; }
        else if (o.m === 'LSR') { nc = v & 1; v >>= 1; }
        else if (o.m === 'ROL') { nc = v >> 7; v = ((v << 1) | c) & 0xFF; }
        else { nc = v & 1; v = (v >> 1) | (c << 7); }
        this.p = (this.p & ~FC) | nc;
        this.nz(v);
        if (o.mode === 'acc') this.a = v; else this.write(addr, v);
        break;
      }
      case 'SLO': { let v = rd(addr); this.p = (this.p & ~FC) | (v >> 7); v = (v << 1) & 0xFF; this.write(addr, v); this.a = this.nz(this.a | v); break; }
      case 'RLA': { let v = rd(addr); const c = this.p & FC; this.p = (this.p & ~FC) | (v >> 7); v = ((v << 1) | c) & 0xFF; this.write(addr, v); this.a = this.nz(this.a & v); break; }
      case 'SRE': { let v = rd(addr); this.p = (this.p & ~FC) | (v & 1); v >>= 1; this.write(addr, v); this.a = this.nz(this.a ^ v); break; }
      case 'RRA': { let v = rd(addr); const c = this.p & FC; this.p = (this.p & ~FC) | (v & 1); v = (v >> 1) | (c << 7); this.write(addr, v); this.adc(v); break; }
      case 'DCP': { const v = (rd(addr) - 1) & 0xFF; this.write(addr, v); this.cmp(this.a, v); break; }
      case 'ISC': { const v = (rd(addr) + 1) & 0xFF; this.write(addr, v); this.sbc(v); break; }
      case 'ANC': this.a = this.nz(this.a & rd(addr)); this.p = (this.p & ~FC) | ((this.a >> 7) & 1); break;
      case 'ALR': { let v = this.a & rd(addr); this.p = (this.p & ~FC) | (v & 1); this.a = this.nz(v >> 1); break; }
      case 'ARR': { const v = this.a & rd(addr); const r = (v >> 1) | ((this.p & FC) << 7); this.a = this.nz(r); this.p = (this.p & ~(FC | FV)) | ((r >> 6) & 1) | (((r >> 6) ^ (r >> 5)) & 1 ? FV : 0); break; }
      case 'SBX': { const t = (this.a & this.x) - rd(addr); this.p = (this.p & ~FC) | (t >= 0 ? FC : 0); this.x = this.nz(t); break; }
      case 'XAA': this.a = this.nz((this.a | 0xEE) & this.x & rd(addr)); break;
      case 'JMP': this.pc = addr; break;
      case 'JSR': { const r = (this.pc - 1) & 0xFFFF; this.push(r >> 8); this.push(r); this.pc = addr; break; }
      case 'RTS': this.pc = ((this.pop() | (this.pop() << 8)) + 1) & 0xFFFF; break;
      case 'RTI': this.p = (this.pop() & ~FB) | FU; this.pc = this.pop() | (this.pop() << 8); break;
      case 'BRK': this.pc = (this.pc + 1) & 0xFFFF; this.push(this.pc >> 8); this.push(this.pc); this.push(this.p | FB | FU); this.p |= FI; this.pc = this.rd16(0xFFFE); break;
      case 'BPL': br(!(this.p & FN)); break;
      case 'BMI': br(this.p & FN); break;
      case 'BVC': br(!(this.p & FV)); break;
      case 'BVS': br(this.p & FV); break;
      case 'BCC': br(!(this.p & FC)); break;
      case 'BCS': br(this.p & FC); break;
      case 'BNE': br(!(this.p & FZ)); break;
      case 'BEQ': br(this.p & FZ); break;
      case 'CLC': this.p &= ~FC; break;
      case 'SEC': this.p |= FC; break;
      case 'CLI': this.p &= ~FI; break;
      case 'SEI': this.p |= FI; break;
      case 'CLD': this.p &= ~FD; break;
      case 'SED': this.p |= FD; break;
      case 'CLV': this.p &= ~FV; break;
      case 'NOP': if (o.mode !== 'imp' && o.mode !== 'imm') { rd(addr); this.cycles += extra; } break;
      case 'JAM': this.jammed = true; this.pc = (this.pc - 1) & 0xFFFF; break;
    }
    return this.cycles - start;
  }
}
