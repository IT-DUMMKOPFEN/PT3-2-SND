# PT3-2-SND · PT3SNG

**ZX Spectrum Pro Tracker 3 (PT3) → C64 GoatTracker 2 (SNG) – plus SNG/SID → PT3**
Tauri-App für macOS (Apple Silicon). Oberfläche Deutsch/Englisch.

![Icon](app-icon.png)

## Was die App macht

| Richtung | Verfahren |
|---|---|
| **PT3 → SNG** | Echte, editierbare GoatTracker-Struktur (Patterns, Orderlist mit Loop und Transponierung, Instrumente, Wave-/Pulse-/Speedtable). Konvertiert wird per **Analyse durch Synthese** (siehe unten). |
| **SNG → PT3** | Der Song wird mit einer Portierung der GoatTracker-Playroutine abgespielt, die SID-Register werden mit 50 Hz abgetastet und frame-genau ins PT3 geschrieben (Tonhöhe exakt per Note + Glissando, Lautstärke über die AY-Pegelkurve). |
| **SID → PT3** | Wie SNG → PT3; die SID-Datei (PSID/RSID) läuft in einer eingebauten C64-Umgebung (6502, CIA, VIC-Raster). |

Dazu: Wiedergabe von PT3 (inkl. TurboSound), SNG und SID, Vorschau von Original und Ergebnis, **A/B-Vergleich** an derselben Stelle (Taste `B`) und eine **gemessene Ähnlichkeit (0–100)** nach jeder PT3→SNG-Konvertierung.

## Wie PT3 → SNG funktioniert (v0.2)

1. **Trace**: Das PT3 wird mit dem Referenz-Player abgespielt; jede Note wird mit Start, Dauer, Sample, Ornament, Lautstärke und Hüllkurve erfasst.
2. **Klanganalyse**: Für jeden Klang (Sample + Ornament + Hüllkurvenart) wird die echte AY-Ausgabe Frame für Frame nachgerechnet – Tonhöhe pro Frame relativ oder absolut (z. B. Drums mit Ornament −96), Wellenform, Pegel.
3. **Buzzer**: AY-Hüllkurven-Buzzer (auch „Sync-Buzz" aus Ton + Hüllkurve) werden per Obertonvergleich auf die passende SID-Wellenform, Pulsbreite und Oktave abgebildet.
4. **Probehören**: Für die wichtigsten Klänge werden mehrere SID-Varianten (Puls / Rauschen / abwechselnd, verschiedene Buzzer-Wellen) wirklich gerendert und mit dem AY-Original verglichen; die ähnlichste gewinnt (mit Kosten für Wavetable-Platz).
5. **ADSR**: wird gegen die simulierte SID-Hüllkurve gefittet (in dB, gewichtet nach echter Notendauer).
6. **Budget**: Instrumente (63) und Wavetable (255 Zeilen) werden nach Nutzung vergeben; Ornament-Varianten laufen über Befehl 8 (Wavetable-Zeiger), Lautstärken über Befehl 6 oder eigene Instrumente; Patterns werden dedupliziert, auch transponiert.
7. **Stimmung**: ZX-Notentabellen sind selten auf 440 Hz gestimmt. Die App berechnet den Wert für GoatTrackers Option `-G` (z. B. `goattrk2 -G445.9`), der auch für den SID-Export gilt. Die Vorschau nutzt ihn bereits.

### Lernen
* **Global** (`tools/train.mjs`): Die Stellschrauben des Konverters wurden auf 49 PT3-Songs trainiert (Trainingshälfte entscheidet, Testhälfte kontrolliert). Ergebnis: `src/convert/learned-params.js`, Protokoll: `tools/training-report.json`.
* **Pro Song** (Option „Gründlich"): ca. 30 Probe-Konvertierungen, gemessen an zwei Ausschnitten; die beste gewinnt.

Eigene Sammlung trainieren: `node tools/train.mjs /pfad/zu/pt3-ordner --passes 2 --seconds 30`

### Grenzen (Hardware)
* SID-Lautstärke geht nur über das ADSR (16 Sustain-Stufen, linear): sehr leise AY-Passagen (unter etwa −24 dB) werden lauter als im Original.
* AY „Ton + Rauschen gleichzeitig" gibt es auf dem SID nicht – wird je Klang durch Puls, Rauschen oder Wechsel angenähert.
* GoatTracker-Limits: 63 Instrumente, 208 Patterns, 255 Tabellenzeilen. Sehr klangreiche Songs werden priorisiert vereinfacht (siehe „Hinweise" in der App).

## Bauen (macOS Apple Silicon)

Voraussetzungen: Xcode-Kommandozeilentools (`xcode-select --install`), [Rust](https://rustup.rs) und Node.js (`brew install node`).

```bash
./build-macos.sh
```

Ergebnis: `src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/PT3SNG_0.2.0_aarch64.dmg`
Nicht signiert: beim ersten Start Rechtsklick → **Öffnen**.

Alternativ baut der GitHub-Workflow `.github/workflows/build-macos.yml` die DMG (manuell starten oder Tag `v*` pushen).

Entwicklung: `npm install && npx tauri dev` · Tests: `npm test`

## Aufbau

```
src/engine/   pt3.js (PT3-Player), ay.js, sid.js, cpu6502.js, c64sid.js, sng.js, gtplay.js (GT2-Playroutine), render.js
src/convert/  pt3tosng.js (v2), timbre.js (Buzzer-Klangvergleich), soundlab.js (Probehören), optimize.js (Song-Optimierung),
              learned-params.js, sid2ay.js, frames2pt3.js, sid2pt3.js
src/eval/     compare.js (Ähnlichkeitsmessung: Lautstärke + Mel-Spektrum pro Kanal)
tools/        train.mjs (Lernen auf einer PT3-Sammlung), training-report.json
src/          index.html, app.js, core.js, worker.js, i18n.js, styles.css
src-tauri/    Rust-Hülle (Dialoge, Datei lesen/schreiben)
```

---

## English

PT3SNG converts ZX Spectrum Pro Tracker 3 modules into real, editable GoatTracker 2 songs using analysis by synthesis (per-frame re-computation of every note, harmonic matching of AY buzzers, listening tests that render AY and SID variants and keep the closest, ADSR fitting, budget allocation, automatic `-G` tuning). Global settings are learned on a PT3 corpus (`tools/train.mjs`); the optional “thorough” mode refines them per song. GoatTracker songs and SID files can be converted to PT3 frame-exactly. Build with `./build-macos.sh`.

## Lizenz / License

GPL-2.0 – siehe `LICENSE`. Enthält eine Portierung der GoatTracker-2-Playroutine (`gplay.c`, © Lasse Öörni, GPL). Die PT3-Wiedergabe folgt dem Vortex-Tracker-II-/AY_Emul-Player von Sergey Bulba.
© IT-DUMMKOPFEN
