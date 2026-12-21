export const I18N = {
  de: {
    subtitle: 'ZX Spectrum PT3 ⇄ C64 GoatTracker SNG',
    open: 'Datei öffnen', dropHint: 'PT3-, MTC-, SNG-, SID- oder AY-Datei hierher ziehen oder öffnen',
    source: 'Original', result: 'Ergebnis', convert: 'Konvertieren', save: 'Speichern …',
    target: 'Ziel', options: 'Optionen', noFile: 'Keine Datei geladen', noResult: 'Noch nichts konvertiert',
    title: 'Titel', author: 'Autor', format: 'Format', length: 'Länge', subtune: 'Subtune', chips: 'AY-Chips', misc: 'Info',
    outVoices: 'Ausgabe', outStereo: 'Stereo – 6 Stimmen (GoatTracker Stereo)', outMono: 'Mono – 3 Stimmen (gemischt)',
    chipSel: 'AY-Chips', chipAll: 'Alle Chips', chip1: 'nur Chip 1', chip2: 'nur Chip 2', chip3: 'nur Chip 3',
    tuning: 'Stimmung', tuneZx: 'wie ZX-Original (GoatTracker mit -G)', tune440: '440 Hz (ohne -G)',
    duration: 'Länge (Sekunden)', sidModel: 'SID-Modell', voices: 'Stimmen → AY-Kanäle',
    songlengths: 'HVSC-Songlängen', slLoad: 'Songlengths.md5 laden …', slEntries: 'Einträge', slNone: 'nicht geladen (Länge per Loop-Erkennung)', slMissing: 'nicht in Songlengths.md5',
    stereo: 'AY-Stereo', abc: 'ABC', acb: 'ACB', mono: 'Mono',
    ab: 'A/B-Vergleich', abHint: 'Umschalten zwischen Original und Ergebnis an derselben Stelle (Taste B)',
    rendering: 'Vorschau wird berechnet …', converting: 'Konvertiere …', done: 'Fertig', saved: 'Gespeichert:',
    warnings: 'Hinweise', stats: 'Details', info: 'Info', help: 'Anleitung', close: 'Schließen', lang: 'English',
    errFormat: 'Unbekanntes Dateiformat. Erlaubt sind .pt3, .mtc, .sng, .sid und .ay.', vol: 'Vorschau-Lautstärke',
    toSng: 'GoatTracker SNG (.sng)', toPt3: 'Pro Tracker 3 (.pt3)', file: 'Datei', size: 'Größe',
    similarity: 'Ähnlichkeit zum Original (0–100)', perChannel: 'Kanäle:', measuring: 'wird gemessen …', tuningHint: 'Stimmung A-4 = % Hz → GoatTracker mit „-G%" starten (auch für den SID-Export).',
    statVoices: 'Stimmen', statSounds: 'Klänge', statInstr: 'Instrumente', statSamples: 'Samples', statOrn: 'Ornamente', statPat: 'Patterns', statPos: 'Positionen', statRows: 'Zeilen', statSpeed: 'Speed', statWave: 'Wavetable-Zeilen', statSpeedTbl: 'Speedtable', statTable: 'Tontabelle', statLoop: 'Loop-Position', statA4: 'A-4 (Hz)',
    infoHtml: `<h2>PT3SNG 0.3.0</h2><p>Konverter zwischen ZX-Spectrum-Musik (Pro Tracker 3 / Vortex Tracker II, auch TurboSound und 3 AY) und C64-GoatTracker-2-Songs, plus SID und AY → PT3.</p>
      <ul><li><b>PT3 → SNG</b>: Der Song wird mit dem PT3-Player (nach Vortex Tracker II) abgespielt; pro Frame werden Note+Ornament, Sample-Tonversatz, Slide, Amplitude vor und nach der Lautstärke, Mixer und Hüllkurve mitgelesen. Daraus entstehen Instrumente (Wavetable + ADSR), echte Effekt-Befehle (Glissando → 1/2, Portamento → 3, Speed → F/E) und Lautstärken pro Note (Befehl 6). Leise Noten bleiben leise: der Pegel wird linear auf das SID-Sustain abgebildet, der Anschlag wird versteckt.</li>
      <li>TurboSound (2 AY) und MTC (3 AY) werden als GoatTracker Stereo (6 Stimmen) oder gemischt auf 3 Stimmen gespeichert.</li>
      <li><b>SNG/SID → PT3</b>: Noten werden erkannt, auf Zeilen gelegt (Speed, auch wechselnde Speeds), Arpeggios werden Ornamente, Klänge werden Samples, Slides werden Glissando, die Lautstärke folgt pro Zeile. Stereo-SNG und 2-SID-Dateien werden TurboSound-PT3.</li>
      <li><b>AY-Dateien</b> (ZXAYEMUL) laufen in einer Z80-Umgebung; enthält die Datei ein PT3-Modul, wird es direkt übernommen.</li></ul>
      <p>IT-DUMMKOPFEN · Lizenz GPL-2.0. Enthält eine Portierung der GoatTracker-2-Playroutine (Lasse Öörni, GPL), die PT3-Wiedergabe folgt dem Vortex-Tracker-II-Player von Sergey Bulba, Z80-Emulator von Lawrence Kesteloot (MIT).</p>`,
    helpHtml: `<h2>Anleitung</h2><ol>
      <li>Datei öffnen oder ins Fenster ziehen (.pt3, .mtc, .sng, .sid, .ay). Das Original lässt sich sofort anhören.</li>
      <li>Das Ziel ergibt sich aus dem Format: PT3/MTC → SNG, SNG/SID → PT3, AY → wählbar.</li>
      <li>Optionen einstellen und <b>Konvertieren</b> klicken. Das Ergebnis erscheint im rechten Player.</li>
      <li>Mit <b>A/B</b> (Taste B) an derselben Stelle zwischen Original und Ergebnis umschalten.</li>
      <li><b>Speichern</b> schreibt die .sng- oder .pt3-Datei.</li></ol>
      <h3>Tipps</h3><ul>
      <li><b>Stimmung:</b> ZX-Songs sind selten auf 440 Hz gestimmt. Bei „wie ZX-Original" GoatTracker mit <code>-G</code>&lt;Wert&gt; starten (z. B. <code>goattrk2 -G445.9</code>); der Wert steht auch im Copyright-Feld der SNG.</li>
      <li><b>SID-Länge:</b> Ohne Angabe sucht die App die Wiederholung im Song. Mit der HVSC-Datei <code>Songlengths.md5</code> wird die offizielle Länge pro Subtune genommen (die Datei wird gemerkt).</li>
      <li><b>SID-Modell</b> 8580/6581 gilt für die Vorschau und für SID → PT3.</li>
      <li>Grenzen: GoatTracker hat 63 Instrumente und 255 Wavetable-Zeilen, PT3 hat 31 Samples, 15 Ornamente und 85 Patterns. Ähnliche Klänge werden dann zusammengelegt (siehe Hinweise). Der AY hat keinen Filter und nur Rechteck/Rauschen; der SID kann einen Ton nicht lauter machen, ohne ihn neu anzuschlagen.</li></ul>`,
  },
  en: {
    subtitle: 'ZX Spectrum PT3 ⇄ C64 GoatTracker SNG',
    open: 'Open file', dropHint: 'Drop a PT3, MTC, SNG, SID or AY file here or open one',
    source: 'Original', result: 'Result', convert: 'Convert', save: 'Save …',
    target: 'Target', options: 'Options', noFile: 'No file loaded', noResult: 'Nothing converted yet',
    title: 'Title', author: 'Author', format: 'Format', length: 'Length', subtune: 'Subtune', chips: 'AY chips', misc: 'Info',
    outVoices: 'Output', outStereo: 'Stereo – 6 voices (GoatTracker Stereo)', outMono: 'Mono – 3 voices (mixed)',
    chipSel: 'AY chips', chipAll: 'All chips', chip1: 'chip 1 only', chip2: 'chip 2 only', chip3: 'chip 3 only',
    tuning: 'Tuning', tuneZx: 'as ZX original (GoatTracker with -G)', tune440: '440 Hz (no -G)',
    duration: 'Length (seconds)', sidModel: 'SID model', voices: 'Voices → AY channels',
    songlengths: 'HVSC song lengths', slLoad: 'Load Songlengths.md5 …', slEntries: 'entries', slNone: 'not loaded (length by loop detection)', slMissing: 'not in Songlengths.md5',
    stereo: 'AY stereo', abc: 'ABC', acb: 'ACB', mono: 'Mono',
    ab: 'A/B compare', abHint: 'Switch between original and result at the same position (key B)',
    rendering: 'Rendering preview …', converting: 'Converting …', done: 'Done', saved: 'Saved:',
    warnings: 'Notes', stats: 'Details', info: 'About', help: 'Guide', close: 'Close', lang: 'Deutsch',
    errFormat: 'Unknown file format. Supported: .pt3, .mtc, .sng, .sid and .ay.', vol: 'Preview volume',
    toSng: 'GoatTracker SNG (.sng)', toPt3: 'Pro Tracker 3 (.pt3)', file: 'File', size: 'Size',
    similarity: 'Similarity to the original (0–100)', perChannel: 'Channels:', measuring: 'measuring …', tuningHint: 'Tuning A-4 = % Hz → start GoatTracker with "-G%" (also for SID export).',
    statVoices: 'Voices', statSounds: 'Sounds', statInstr: 'Instruments', statSamples: 'Samples', statOrn: 'Ornaments', statPat: 'Patterns', statPos: 'Positions', statRows: 'Rows', statSpeed: 'Speed', statWave: 'Wavetable rows', statSpeedTbl: 'Speed table', statTable: 'Tone table', statLoop: 'Loop position', statA4: 'A-4 (Hz)',
    infoHtml: `<h2>PT3SNG 0.3.0</h2><p>Converter between ZX Spectrum music (Pro Tracker 3 / Vortex Tracker II, also TurboSound and 3 AY) and C64 GoatTracker 2 songs, plus SID and AY → PT3.</p>
      <ul><li><b>PT3 → SNG</b>: the song is played with the PT3 player (following Vortex Tracker II); per frame note+ornament, sample tone offset, slide, amplitude before and after the volume, mixer and envelope are read. From this come instruments (wavetable + ADSR), real effect commands (glissando → 1/2, portamento → 3, speed → F/E) and per-note volumes (command 6). Quiet notes stay quiet: the level maps linearly to the SID sustain and the attack is hidden.</li>
      <li>TurboSound (2 AY) and MTC (3 AY) are saved as GoatTracker Stereo (6 voices) or mixed down to 3 voices.</li>
      <li><b>SNG/SID → PT3</b>: notes are detected and placed on rows (speed, also alternating speeds), arpeggios become ornaments, sounds become samples, slides become glissando, the volume follows per row. Stereo SNG and 2-SID files become TurboSound PT3.</li>
      <li><b>AY files</b> (ZXAYEMUL) run in a Z80 environment; if the file contains a PT3 module, it is used directly.</li></ul>
      <p>IT-DUMMKOPFEN · License GPL-2.0. Contains a port of the GoatTracker 2 playroutine (Lasse Öörni, GPL), PT3 playback follows the Vortex Tracker II player by Sergey Bulba, Z80 emulator by Lawrence Kesteloot (MIT).</p>`,
    helpHtml: `<h2>Guide</h2><ol>
      <li>Open a file or drop it onto the window (.pt3, .mtc, .sng, .sid, .ay). You can listen to the original right away.</li>
      <li>The target follows from the format: PT3/MTC → SNG, SNG/SID → PT3, AY → selectable.</li>
      <li>Adjust the options and click <b>Convert</b>. The result appears in the right-hand player.</li>
      <li>Use <b>A/B</b> (key B) to switch between original and result at the same position.</li>
      <li><b>Save</b> writes the .sng or .pt3 file.</li></ol>
      <h3>Tips</h3><ul>
      <li><b>Tuning:</b> ZX songs are rarely tuned to 440 Hz. With “as ZX original” start GoatTracker with <code>-G</code>&lt;value&gt; (e.g. <code>goattrk2 -G445.9</code>); the value is also written to the SNG copyright field.</li>
      <li><b>SID length:</b> without a value the app looks for the repeat in the song. With the HVSC file <code>Songlengths.md5</code> the official length per subtune is used (the file is remembered).</li>
      <li><b>SID model</b> 8580/6581 applies to the preview and to SID → PT3.</li>
      <li>Limits: GoatTracker has 63 instruments and 255 wavetable rows, PT3 has 31 samples, 15 ornaments and 85 patterns. Similar sounds are merged then (see notes). The AY has no filter and only square/noise; the SID cannot make a tone louder without a new attack.</li></ul>`,
  },
};
