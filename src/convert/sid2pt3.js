// SNG -> PT3 and SID -> PT3 (structured, v0.3)

import { sngCapture, sidFileFrames } from '../engine/render.js';
import { sidFramesToVoices, detectLoop } from './sidvoices.js';
import { voicesToPT3 } from './voices2pt3.js';
import { PAL_CLOCK } from '../engine/sid.js';
const W = (de, en) => ({ de, en });

export function sngToPt3(song, { sub = 0, model = '8580', voiceMap, onProgress } = {}) {
  const cap = sngCapture(song, sub, { model });
  onProgress && onProgress(0.5);
  // GoatTracker starts with a few setup frames: the first row starts at frame 0 in the PT3
  const off = cap.rowStarts[0] || 0;
  if (off) { cap.frames = cap.frames.slice(off); cap.rowStarts = cap.rowStarts.map(x => x - off); }
  let voices = sidFramesToVoices(cap.frames, { clock: PAL_CLOCK, model, nsid: cap.nsid });
  if (voiceMap && cap.nsid === 1) voices = voiceMap.map(i => voices[i]);
  const res = voicesToPT3(voices, { title: song.name, author: song.author, rowStarts: cap.rowStarts, loopRow: cap.loopRow, bounds: cap.bounds });
  if (cap.nsid > 1) res.warnings.push(W('Stereo-SNG (2 SIDs): als TurboSound-PT3 (2 AY) gespeichert.', 'Stereo SNG (2 SIDs): saved as TurboSound PT3 (2 AY).'));
  return { ...res, frames: cap.frames.length };
}

// length: {seconds} fixed, or auto: loop detection on the first `maxSeconds`
export function sidToPt3(info, { song, seconds, model, voiceMap, maxSeconds = 360, onProgress } = {}) {
  const secs = seconds || maxSeconds;
  const { frames, clock, nsid } = sidFileFrames(info, { song, seconds: secs, model, onProgress: p => onProgress && onProgress(p * 0.8) });
  let voices = sidFramesToVoices(frames, { clock, model: model || info.model, nsid: Math.min(2, nsid) });
  if (voiceMap && voices.length === 3) voices = voiceMap.map(i => voices[i]);
  const warnings = [];
  let loopFrame = -1;
  if (!seconds) {
    const lp = detectLoop(voices);
    if (lp) {
      const end = lp.start + lp.length;
      voices = voices.map(v => v.slice(0, end));
      loopFrame = lp.start;
      warnings.push(W(`Wiederholung erkannt: Länge ${(end / 50).toFixed(1)} s, Loop ab ${(lp.start / 50).toFixed(1)} s.`, `Repeat found: length ${(end / 50).toFixed(1)} s, loop from ${(lp.start / 50).toFixed(1)} s.`));
    } else {
      voices = voices.map(v => v.slice(0, 180 * 50));
      warnings.push(W('Keine Wiederholung gefunden – 3:00 umgewandelt. Für die genaue Länge die HVSC-Datei Songlengths.md5 laden oder die Länge eingeben.', 'No repeat found – 3:00 converted. Load the HVSC file Songlengths.md5 or enter the length for the exact duration.'));
    }
  }
  const res = voicesToPT3(voices, { title: info.name, author: info.author, loopFrame });
  if (nsid > 2) warnings.push(W('3-SID-Datei: nur die ersten zwei SIDs werden umgewandelt.', '3-SID file: only the first two SIDs are converted.'));
  if (nsid === 2) warnings.push(W('2-SID-Datei: als TurboSound-PT3 (2 AY) gespeichert.', '2-SID file: saved as TurboSound PT3 (2 AY).'));
  if (info.type === 'RSID') warnings.push(W('RSID-Datei: wird in einer vereinfachten C64-Umgebung abgespielt.', 'RSID file: played in a simplified C64 environment.'));
  return { ...res, warnings: [...warnings, ...res.warnings], frames: voices[0].length };
}
