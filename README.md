# PT3-2-SND · PT3SNG 0.3.0

**ZX Spectrum Pro Tracker 3 (PT3, auch TurboSound und MTC/3 AY) → C64 GoatTracker 2 (SNG, auch GoatTracker Stereo) – plus SNG / SID / AY → PT3**
Tauri-App für macOS (Apple Silicon), Windows 11 (x64) und Linux (x64: .deb, AppImage, .rpm). Oberfläche Deutsch/Englisch.

![Icon](app-icon.png)

## Was die App macht

| Richtung | Verfahren |
|---|---|
| **PT3 → SNG** | Echte, editierbare GoatTracker-Struktur: Patterns pro Position (Patternlänge wie im PT3), Orderlist mit Loop, Instrumente (Wavetable + ADSR), **echte Effekt-Befehle**. |
| **TurboSound / MTC → SNG** | 2 bzw. 3 AY-Chips → **GoatTracker Stereo** (6 Stimmen, `GTS!`) oder gemischt auf 3 Stimmen. Einzelne Chips sind wählbar. |
| **SNG → PT3** | Strukturiert: Zeilen exakt wie in GoatTracker, Patterngrenzen wie Kanal 1, Loop wie die Orderlist. Stereo-SNG → TurboSound-PT3. |
| **SID → PT3** | Die SID läuft in einer C64-Umgebung (6502, CIA, VIC, 1–2 SIDs). Noten, Speed (auch wechselnde Speeds), Ornamente, Samples, Glissando und Lautstärke pro Zeile werden erkannt. Länge: Loop-Erkennung, eigene Angabe oder **HVSC `Songlengths.md5`**. |
| **AY → PT3 / SNG** | `.ay`-Dateien (ZXAYEMUL) laufen in einer Z80-Umgebung (AY an FFFD/BFFD, Beeper an FE). Steckt ein PT3-Modul in der Datei, wird es direkt übernommen. Beeper-/Digi-Musik: nur Abspielen. |

Dazu: Wiedergabe aller Formate, Vorschau von Original und Ergebnis, **A/B-Vergleich** an derselben Stelle (Taste `B`), SID-Modell **8580/6581** umschaltbar, gemessene Ähnlichkeit (0–100) nach PT3 → SNG.

## PT3 → SNG (v0.3)

1. **Trace**: Das PT3 wird mit dem PT3-Player (Logik nach Vortex Tracker II, alle Versionen 3.0–3.7+: Notentabellen, Lautstärketabellen 3.3/3.5, Glissando- und Portamento-Eigenheiten, TurboSound) abgespielt. Pro Frame werden die **inneren** Werte gelesen: Note+Ornament, Sample-Tonversatz, Slide, Amplitude *vor* und *nach* der Lautstärke, Mixer, Hüllkurve, Rauschen.
2. **Effekte** werden aus dem echten Verlauf übersetzt: Glissando (PT3 1/2) und Hüllkurven-Slide (9/A) → GT `1`/`2`, Portamento (PT3 3) → GT `3`, Speed (B) → GT `F` (Speed 2 → Funktempo `E`), Note aus → Key-off. Ornamente, Sample-Offsets und On/Off landen in der Wavetable.
3. **Lautstärke**: Der AY-Pegel wird **linear** auf das SID-Sustain abgebildet (das passte im Test am besten). Die Lautstärke jeder Note kommt per Befehl `6`, Lautstärke-Absenkungen mitten in der Note ebenfalls. Der Anschlag wird hinter einem Testbit-Frame versteckt, damit leise Noten nicht mit voller Lautstärke „anklicken“.
4. **Instrumente**: pro Klang (Sample + Ornament + Hüllkurve) eine Wavetable (Wellenform, relative Noten, absolute Rauschhöhen, Gate an/aus) mit Loop-Erkennung, ADSR mit angepasster Haltezeit/Release. Leise Klänge: 1 Frame Hard-Restart + versteckter Anschlag; laute Klänge ohne Release: ohne Hard-Restart (nur 1 stiller Frame).
5. **Grenzen**: 63 Instrumente, 255 Wavetable-Zeilen, 208 Patterns, 128 Zeilen/Pattern. Ähnliche Klänge werden nach Nutzung zusammengelegt, lange Verläufe selten genutzter Klänge gekürzt (steht in „Hinweise“).
6. **Stimmung**: ZX-Notentabellen sind selten auf 440 Hz gestimmt. Die App wählt den Halbton-Versatz und berechnet den Wert für GoatTrackers Option `-G` (z. B. `goattrk2 -G445.9`, steht auch im Copyright-Feld der SNG). Alternativ: „440 Hz (ohne -G)“.

## SNG / SID / AY → PT3 (v0.3)

* **Noten**: Gate-Flanken (SID) bzw. Pegel-Anstiege (AY) plus Legato-Sprünge; langsame Tonhöhenänderungen bleiben Teil der Note (Glissando).
* **Raster**: bei SNG die echten Zeilen, sonst erkannte Speed (auch wechselnde Speeds wie 4/6).
* **Pro Note**: Note in der passendsten PT3-Tontabelle, Ornament (Halbton-Sprünge pro Frame, mit Loop), Sample (Ton/Rauschen + Lautstärkeverlauf), Lautstärke der Note und pro Zeile, Glissando für Slides/Portamento, Rauschhöhe über die Pattern-Rauschspalte, Note-aus beim Verklingen.
* **Grenzen**: 31 Samples, 15 Ornamente, 85 Patterns. Gleich beginnende Klänge teilen sich ein Sample.

### Getestet

* 49 PT3 + 3 MTC aus `pt3.zip`: alle konvertieren in beide Richtungen; die Länge stimmt (Ausnahmen mit Hinweis: Speed 1 und Speed > 127 gibt es in GoatTracker nicht).
* Die Z80-Umgebung wurde gegen den Original-PT3-Player aus Vortex Tracker geprüft: identische AY-Register Frame für Frame.
* `npm test`: eigenständige Tests (SNG/PT3-Schreiben und Lesen, Effekte, TurboSound, MTC, Z80, MD5, Songlängen, Loop-Erkennung).

## Bauen (macOS Apple Silicon)

Voraussetzungen: Xcode-Kommandozeilentools (`xcode-select --install`), [Rust](https://rustup.rs) und Node.js (`brew install node`).

```bash
./build-macos.sh
```

Ergebnis: `src-tauri/target/aarch64-apple-darwin/release/bundle/dmg/PT3SNG_0.3.0_aarch64.dmg`
Nicht signiert: beim ersten Start Rechtsklick → **Öffnen**.

Der GitHub-Workflow `.github/workflows/build.yml` baut macOS (DMG), Windows 11 (Setup-EXE und MSI) und Linux (.deb, AppImage, .rpm) – manuell starten oder Tag `v*` pushen; bei einem Tag landen alle Pakete im Release.

**Windows:** `PT3SNG_0.3.0_x64-setup.exe` (Installation ohne Admin-Rechte) oder `.msi`. Nicht signiert: SmartScreen → „Weitere Informationen“ → „Trotzdem ausführen“. WebView2 ist in Windows 11 enthalten.
**Linux:** `.deb` für Debian/Ubuntu/Linux Mint (`sudo apt install ./PT3SNG_0.3.0_amd64.deb`), AppImage zum direkten Start (`chmod +x`), `.rpm` für Fedora/openSUSE.

Entwicklung: `npm install && npx tauri dev` · Tests: `npm test`

## Aufbau

```
src/engine/   pt3.js (PT3/MTC-Player), ay.js, sid.js, cpu6502.js, c64sid.js, zxay.js (.ay + Z80), sng.js (GTS5/GTS!),
              gtplay.js (GT2-Playroutine, 3 oder 6 Stimmen), render.js
src/convert/  pt3ir.js (PT3-Trace → Zwischendarstellung), ir2sng.js (→ GoatTracker), sidenv.js (ADSR-Simulation),
              sidvoices.js (SID/AY-Register → Stimmen, Loop-Erkennung, Songlengths), voices2pt3.js (→ PT3-Struktur),
              pt3write.js (PT3-Writer, TurboSound), sid2pt3.js
src/vendor/   z80 (Z80-Emulator, MIT)
src/eval/     compare.js (Ähnlichkeitsmessung)
src/          index.html, app.js, core.js, worker.js, i18n.js, styles.css
src-tauri/    Rust-Hülle (Dialoge, Datei lesen/schreiben)
```

---

## English

PT3SNG converts ZX Spectrum Pro Tracker 3 modules (also TurboSound and MTC with 3 AY chips) into real, editable GoatTracker 2 songs (mono or GoatTracker Stereo): the PT3 is traced with the player's internal values per frame, effects become GoatTracker commands (glissando/envelope slide → 1/2, portamento → 3, speed → F/E), volume maps linearly to the SID sustain per note, instruments become wavetables with ADSR. SNG, SID and AY files are converted to structured PT3 (notes on rows, detected speed, ornaments, samples, glissando, per-row volume, TurboSound for 2 SIDs / stereo SNG), with loop detection or HVSC Songlengths.md5 for the length. Build with `./build-macos.sh`.

## Lizenz / License

GPL-2.0 – siehe `LICENSE`. Enthält eine Portierung der GoatTracker-2-Playroutine (`gplay.c`, © Lasse Öörni, GPL). Die PT3-Wiedergabe folgt dem Vortex-Tracker-II-/AY_Emul-Player von Sergey Bulba. Z80-Emulator: `z80-emulator`/`z80-base` von Lawrence Kesteloot (MIT, `src/vendor/z80`).
© IT-DUMMKOPFEN
