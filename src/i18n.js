export const I18N = {
  de: {
    subtitle: 'ZX Spectrum PT3 ⇄ C64 GoatTracker SNG',
    open: 'Datei öffnen', dropHint: 'PT3-, SNG- oder SID-Datei hierher ziehen oder öffnen',
    source: 'Original', result: 'Ergebnis', convert: 'Konvertieren', save: 'Speichern …',
    target: 'Ziel', options: 'Optionen', noFile: 'Keine Datei geladen', noResult: 'Noch nichts konvertiert',
    title: 'Titel', author: 'Autor', format: 'Format', length: 'Länge', subtune: 'Subtune', chips: 'AY-Chips',
    chipSel: 'TurboSound-Chip', chip1: 'Chip 1', chip2: 'Chip 2',
    retrigger: 'Notenanschlag', retrigSoft: 'Weich (1 Frame, originalgetreu)', retrigHr1: 'Hard-Restart 1 Frame', retrigHr2: 'Hard-Restart 2 Frames (GT-Standard)',
    duration: 'Länge (Sekunden)', auto: 'automatisch', sidModel: 'SID-Modell', voices: 'Stimmen → AY-Kanäle',
    boost: 'Lautstärke', filter: 'SID-Filter nachbilden', stereo: 'AY-Stereo', abc: 'ABC', acb: 'ACB', mono: 'Mono',
    play: 'Abspielen', pause: 'Pause', stop: 'Stopp', ab: 'A/B-Vergleich', abHint: 'Umschalten zwischen Original und Ergebnis an derselben Stelle',
    rendering: 'Vorschau wird berechnet …', converting: 'Konvertiere …', done: 'Fertig', saved: 'Gespeichert:',
    warnings: 'Hinweise', stats: 'Details', info: 'Info', help: 'Anleitung', close: 'Schließen', lang: 'English',
    errFormat: 'Unbekanntes Dateiformat. Erlaubt sind .pt3, .sng und .sid.', vol: 'Vorschau-Lautstärke',
    toSng: 'GoatTracker SNG (.sng)', toPt3: 'Pro Tracker 3 (.pt3)', file: 'Datei', size: 'Größe', listen: 'Probehören (beste Qualität)', listenHint: 'Für jeden Klang werden mehrere SID-Varianten gerendert und mit dem AY-Original verglichen; die ähnlichste wird genommen.',
    similarity: 'Ähnlichkeit zum Original (0–100)', perChannel: 'Kanäle:', measuring: 'wird gemessen …', tuningHint: 'Stimmung A-4 = % Hz → GoatTracker mit „-G%" starten (auch für den SID-Export).',
    statSounds: 'Klänge', statListened: 'probegehört', statA4: 'A-4 (Hz)', statOptimized: 'Song-Optimierung',
    thorough: 'Gründlich (ca. 1 Min.)', thoroughHint: 'Passt die gelernten Einstellungen speziell an diesen Song an: viele Probe-Konvertierungen werden gemessen, die beste gewinnt.', optimizing: 'Optimiere für diesen Song …',
    statInstr: 'Instrumente', statPat: 'Patterns', statWave: 'Wavetable-Zeilen', statOrder: 'Orderlist', statPos: 'Positionen', statPatLen: 'Zeilen/Pattern', statTable: 'Tontabelle', statFrames: 'Frames', statTol: 'Toleranz (Cent)', statVolMode: 'Lautstärke-Modus', statDetune: 'Verstimmung (Cent)', volVariants: 'Instrument je Lautstärke', volSustain: 'Sustain-Befehl je Note',
    infoHtml: `<h2>PT3SNG 0.2</h2><p>Konverter zwischen ZX-Spectrum-Musik im Pro-Tracker-3-Format (Vortex Tracker II) und C64-GoatTracker-2-Songs, plus SID → PT3.</p>
      <ul><li><b>PT3 → SNG</b> arbeitet nach dem Prinzip „Analyse durch Synthese": Jede Note wird mit dem echten PT3-Player Frame für Frame nachgerechnet (Tonhöhe, Wellenform, Pegel, Hüllkurve). Buzzer werden per Obertonvergleich auf Sägezahn/Dreieck/Puls abgebildet, und für jeden Klang werden mehrere SID-Varianten probegehört – die ähnlichste gewinnt.</li>
      <li>Die globalen Einstellungen wurden auf einer Sammlung von 49 PT3-Songs trainiert (Trainings- und Testhälfte). Nach der Konvertierung zeigt die App die gemessene Ähnlichkeit zum Original.</li>
      <li><b>SNG → PT3</b> und <b>SID → PT3</b>: Frame-genaue Umsetzung (50 Hz), Tonhöhe exakt über Note + Glissando.</li>
      <li>Wiedergabe von PT3 (inkl. TurboSound), SNG und SID (PSID/RSID) mit eigener AY-, SID- und 6502-Emulation.</li></ul>
      <p>IT-DUMMKOPFEN · Lizenz GPL-2.0 (enthält eine Portierung der GoatTracker-2-Playroutine von Lasse Öörni; PT3-Wiedergabe nach dem Vortex-Tracker-/AY_Emul-Player von Sergey Bulba).</p>`,
    helpHtml: `<h2>Anleitung</h2><ol>
      <li>Datei öffnen oder in das Fenster ziehen (.pt3, .sng, .sid). Das Original lässt sich sofort anhören.</li>
      <li>Ziel wird automatisch gewählt: PT3 → SNG, SNG/SID → PT3.</li>
      <li>Optionen einstellen und <b>Konvertieren</b> klicken. Danach erscheint das Ergebnis im rechten Player.</li>
      <li>Mit <b>A/B</b> an derselben Stelle zwischen Original und Ergebnis umschalten.</li>
      <li><b>Speichern</b> schreibt die .sng- oder .pt3-Datei.</li></ol>
      <h3>Tipps</h3><ul>
      <li><b>Notenanschlag „weich"</b> klingt dem PT3 am nächsten. Wer das typische GoatTracker-Verhalten will, wählt Hard-Restart.</li>
      <li>Bei SID/SNG → PT3 lassen sich die Stimmen den AY-Kanälen frei zuordnen; „SID-Filter nachbilden" dämpft gefilterte Stimmen passend.</li>
      <li><b>Stimmung:</b> ZX-Songs sind oft nicht auf 440 Hz gestimmt. Die App berechnet den passenden Wert – GoatTracker dann mit <code>-G</code>&lt;Wert&gt; starten (z. B. <code>goattrk2 -G445.9</code>); das gilt auch für den SID-Export.</li>
      <li>Grenzen: Der AY hat keinen Filter und keine ADSR-Hüllkurve, der SID keine direkte Lautstärke pro Stimme und nur 3 Stimmen. Diese Unterschiede werden bestmöglich angenähert. GoatTracker nutzt A = 440 Hz; ZX-Stimmungen werden auf den nächsten Halbton gelegt.</li>
      <li>Ein PT3 darf höchstens 64 KB groß sein; sehr lange Songs werden notfalls leicht geglättet oder gekürzt.</li></ul>`,
  },
  en: {
    subtitle: 'ZX Spectrum PT3 ⇄ C64 GoatTracker SNG',
    open: 'Open file', dropHint: 'Drop a PT3, SNG or SID file here or open one',
    source: 'Original', result: 'Result', convert: 'Convert', save: 'Save …',
    target: 'Target', options: 'Options', noFile: 'No file loaded', noResult: 'Nothing converted yet',
    title: 'Title', author: 'Author', format: 'Format', length: 'Length', subtune: 'Subtune', chips: 'AY chips',
    chipSel: 'TurboSound chip', chip1: 'Chip 1', chip2: 'Chip 2',
    retrigger: 'Note attack', retrigSoft: 'Soft (1 frame, closest to PT3)', retrigHr1: 'Hard restart 1 frame', retrigHr2: 'Hard restart 2 frames (GT default)',
    duration: 'Length (seconds)', auto: 'automatic', sidModel: 'SID model', voices: 'Voices → AY channels',
    boost: 'Volume', filter: 'Emulate SID filter', stereo: 'AY stereo', abc: 'ABC', acb: 'ACB', mono: 'Mono',
    play: 'Play', pause: 'Pause', stop: 'Stop', ab: 'A/B compare', abHint: 'Switch between original and result at the same position',
    rendering: 'Rendering preview …', converting: 'Converting …', done: 'Done', saved: 'Saved:',
    warnings: 'Notes', stats: 'Details', info: 'About', help: 'Guide', close: 'Close', lang: 'Deutsch',
    errFormat: 'Unknown file format. Supported: .pt3, .sng and .sid.', vol: 'Preview volume',
    toSng: 'GoatTracker SNG (.sng)', toPt3: 'Pro Tracker 3 (.pt3)', file: 'File', size: 'Size', listen: 'Listening tests (best quality)', listenHint: 'For every sound several SID variants are rendered and compared with the AY original; the closest one is used.',
    similarity: 'Similarity to the original (0–100)', perChannel: 'Channels:', measuring: 'measuring …', tuningHint: 'Tuning A-4 = % Hz → start GoatTracker with "-G%" (also for SID export).',
    statSounds: 'Sounds', statListened: 'listened', statA4: 'A-4 (Hz)', statOptimized: 'Song optimisation',
    thorough: 'Thorough (about 1 min)', thoroughHint: 'Adapts the learned settings to this song: many trial conversions are measured and the best one wins.', optimizing: 'Optimising for this song …',
    statInstr: 'Instruments', statPat: 'Patterns', statWave: 'Wavetable rows', statOrder: 'Orderlist', statPos: 'Positions', statPatLen: 'Rows/pattern', statTable: 'Tone table', statFrames: 'Frames', statTol: 'Tolerance (cents)', statVolMode: 'Volume mode', statDetune: 'Detune (cents)', volVariants: 'instrument per volume', volSustain: 'sustain command per note',
    infoHtml: `<h2>PT3SNG 0.2</h2><p>Converter between ZX Spectrum music in Pro Tracker 3 format (Vortex Tracker II) and C64 GoatTracker 2 songs, plus SID → PT3.</p>
      <ul><li><b>PT3 → SNG</b> works by "analysis by synthesis": every note is recomputed frame by frame with the real PT3 player (pitch, waveform, level, envelope). Buzzers are mapped to sawtooth/triangle/pulse by comparing harmonics, and for every sound several SID variants are rendered and compared – the closest one wins.</li>
      <li>The global settings were trained on a collection of 49 PT3 songs (training and test half). After converting, the app shows the measured similarity to the original.</li>
      <li><b>SNG → PT3</b> and <b>SID → PT3</b>: frame-exact conversion (50 Hz), exact pitch via note + glissando.</li>
      <li>Playback of PT3 (incl. TurboSound), SNG and SID (PSID/RSID) with built-in AY, SID and 6502 emulation.</li></ul>
      <p>IT-DUMMKOPFEN · License GPL-2.0 (contains a port of the GoatTracker 2 playroutine by Lasse Öörni; PT3 playback follows the Vortex Tracker / AY_Emul player by Sergey Bulba).</p>`,
    helpHtml: `<h2>Guide</h2><ol>
      <li>Open a file or drop it onto the window (.pt3, .sng, .sid). You can listen to the original right away.</li>
      <li>The target is chosen automatically: PT3 → SNG, SNG/SID → PT3.</li>
      <li>Adjust the options and click <b>Convert</b>. The result appears in the right-hand player.</li>
      <li>Use <b>A/B</b> to switch between original and result at the same position.</li>
      <li><b>Save</b> writes the .sng or .pt3 file.</li></ol>
      <h3>Tips</h3><ul>
      <li><b>Soft note attack</b> sounds closest to the PT3. Choose hard restart for typical GoatTracker behaviour.</li>
      <li>For SID/SNG → PT3 you can map the voices to the AY channels; “Emulate SID filter” attenuates filtered voices accordingly.</li>
      <li><b>Tuning:</b> ZX songs are often not tuned to 440 Hz. The app computes the right value – start GoatTracker with <code>-G</code>&lt;value&gt; (e.g. <code>goattrk2 -G445.9</code>); this also applies to SID export.</li>
      <li>Limits: the AY has no filter and no ADSR, the SID has no direct per-voice volume and only 3 voices. These differences are approximated as closely as possible. GoatTracker uses A = 440 Hz; ZX tunings are mapped to the nearest semitone.</li>
      <li>A PT3 can be at most 64 KB; very long songs are slightly smoothed or shortened if necessary.</li></ul>`,
  },
};
