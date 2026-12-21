// SNG -> PT3 and SID -> PT3 (via 50 Hz SID register frames)

import { sngSidFrames, sidFileFrames } from '../engine/render.js';
import { sidFramesToAY } from './sid2ay.js';
import { encodePT3 } from './frames2pt3.js';
import { PAL_CLOCK } from '../engine/sid.js';
const W = (de, en) => ({ de, en });

export function sngToPt3(song, { sub = 0, seconds, model = '6581', voiceMap, volumeBoost = 1, filterApprox = true, onProgress } = {}) {
  const maxFrames = seconds ? Math.round(seconds * 50) : 50 * 600;
  const frames = sngSidFrames(song, sub, { maxFrames, stopAtLoop: !seconds, model });
  onProgress && onProgress(0.5);
  const ay = sidFramesToAY(frames, { sidClock: PAL_CLOCK, model, voiceMap, volumeBoost, filterApprox });
  const res = encodePT3(ay, { title: song.name, author: song.author });
  return { ...res, sourceFrames: frames.length, warnings: warningsFor(res) };
}

export function sidToPt3(info, { song, seconds = 180, model, voiceMap, volumeBoost = 1, filterApprox = true, onProgress } = {}) {
  const { frames, clock } = sidFileFrames(info, { song, seconds, model, onProgress: p => onProgress && onProgress(p * 0.8) });
  const ay = sidFramesToAY(frames, { sidClock: clock, model: model || info.model, voiceMap, volumeBoost, filterApprox });
  const res = encodePT3(ay, { title: info.name, author: info.author });
  const w = warningsFor(res);
  if (info.sid2) w.push(W('Die SID-Datei nutzt mehrere SID-Chips – nur der erste wird umgewandelt.', 'The SID file uses several SID chips – only the first one is converted.'));
  if (info.type === 'RSID') w.push(W('RSID-Datei: wird in einer vereinfachten C64-Umgebung abgespielt.', 'RSID file: played in a simplified C64 environment.'));
  return { ...res, sourceFrames: frames.length, warnings: w };
}

function warningsFor(res) {
  const w = [];
  if (res.truncated) w.push(W(`Song zu lang für das PT3-Format – auf ${(res.frames / 50).toFixed(1)} s gekürzt.`, `Song too long for the PT3 format – shortened to ${(res.frames / 50).toFixed(1)} s.`));
  if (res.tolCents > 6) w.push(W(`Damit das PT3 unter 64 KB bleibt, wurden kleine Tonhöhenschwankungen bis ${res.tolCents} Cent geglättet.`, `To keep the PT3 below 64 KB, small pitch variations up to ${res.tolCents} cents were smoothed.`));
  return w;
}
