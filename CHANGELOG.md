# Changelog

All notable changes to Tactus are listed here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- README with screenshots and a demo, docs for the language and the architecture, contributing guide, code of conduct, security policy, issue and pull request templates, and an app icon.
- A Release workflow: one button tags `main`, builds the installers and publishes the GitHub Release.
- Branches are deleted automatically when their pull request closes.
- Recorded sounds: five drum kits (`studio`, `house`, `boom-bap`, `electro`, `trap`) and a sampled grand piano with `grand-piano`, `soft-piano` and `lofi-piano` presets. All public domain or CC0.
- A stereo chorus on the synth (the Chorus knob), used by the keys and pad presets.
- Record your own sounds with the microphone: press **Rec** on a drum pad, or pick the `sampler` preset (or set oscillator 1 to *your sound*) and record a note to play across the keyboard. Takes are trimmed, normalized and pitch-detected automatically, and saved with the project (#50).
- Record what you play into a clip: press **Record** in the clip editor (or R) and play the pads, the computer keyboard or a MIDI keyboard. Notes land on the nearest 16th in the clip as it loops, on top of what is there, and one undo removes the whole take. Recording from a stop counts in one bar.
- A metronome click while recording notes.
- Automation lanes: draw filter sweeps, fades and other mix moves under any track in the Timeline, or press **Record automation** and move the knobs while the song plays. Lanes are saved in the song, play in exports, and can be written in code with `automate`.
- Share a song as a link that plays it in a web browser, with its notes, scenes and code. The song travels inside the link, or the link can point at a public GitHub repository. See [sharing](docs/sharing.md) (#33).
- Open link on the home screen opens a song someone shared with you.
- MIDI export: the whole song, a scene or a single clip as a `.mid` file for any DAW, with track names, tempo, swing and scene markers (#16).
- MIDI import: open a `.mid` file as a new song or add it to the current one, from the Home screen, the Add track menu or by dropping it on the window (#15).

### Changed

- On the Mac, closing the window keeps the song open, and **Window > Show Main Window** or the Dock icon brings it back.
- A smoother, less metallic reverb (a feedback delay network in place of Freeverb).
- Synth notes drift very slightly in pitch and start at free-running phases, and drum hits vary a little from hit to hit, so repeated notes sound less mechanical.
- The deep house, lo-fi and drum and bass templates use the recorded kits, and lo-fi uses the piano.

## [0.1.0] - 2026-11-25

The first version: the whole creative loop works end to end.

### Added

- Real-time audio engine on the AudioWorklet thread with sample-accurate scheduling, a subtractive and FM synth, an 8-pad drum sampler with four factory kits, per-track effects and a master bus.
- Studio with clips and scenes, a piano roll, a drum step sequencer, a timeline and a mixer.
- Code workspace with the Tactus language, live updates on the next beat or bar, inline errors and an event monitor.
- Instrument Lab with smart controls and the full synth.
- Perform view with scene launchers, faders, performance macros and recording to WAV.
- Inspiration engine: generators for drums, euclidean rhythms, basslines, chords, arpeggios, melodies and variations.
- MIDI input and MIDI learn.
- Project folders with autosave and undo/redo.
- WAV export at 16 or 24-bit and 44.1 or 48 kHz.
- Installers for macOS, Windows and Linux built in CI.

[Unreleased]: https://github.com/yeixio/Tactus/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/yeixio/Tactus/releases/tag/v0.1.0
