# Architecture

Tactus is built around one idea: there is exactly one song, and every view edits it.

```mermaid
flowchart LR
  UI["Studio · Code · Lab · Perform<br/>(React)"] -- edits --> IR["Project<br/>(one canonical song)"]
  DSL["Music language<br/>parser / printer"] <--> IR
  IR -- "compiled song + parameters<br/>(message protocol)" --> ENG["Audio engine<br/>(AudioWorklet thread)"]
  MIDI["MIDI controllers"] --> UI
  IR --> EXP["Offline render<br/>(WAV export)"]
  IR <--> MID["MIDI files<br/>(midifile.ts)"]
```

## Source layout

```
src/model/     the canonical song (types.ts), presets, music theory, generators,
               smart-control mappings and macros (sound.ts), templates (project.ts),
               MIDI file export and import (midifile.ts)
src/dsl/       the music language: lexer, parser, builder (code -> song), printer (song -> code)
src/engine/    the audio engine core (pure TypeScript), its message protocol, the
               AudioWorklet wrapper, and offline rendering for export
src/audio/     the bridge between app state and the engine, and Web MIDI
src/state/     the zustand store, with undo/redo and autosave
src/ui/        React workspaces: Home, Studio, Code, Instrument Lab, Perform, Export
src/share/     share links, loading songs from GitHub, and safety checks for shared songs
src/play/      the web player that share links open (see sharing.md)
electron/      the desktop shell: file system, dialogs, MIDI permission
tests/         vitest tests for the engine, language, generators and projects
```

## The song model

`Project` in [`src/model/types.ts`](../src/model/types.ts) is the source of truth. It holds tracks, clips (notes on a 16th-step grid), scenes, the arrangement, smart-control values, performance macros, MIDI mappings and master settings.

- **Studio, Lab and Perform** change the project through actions in the store.
- **Code** prints the project as text with [`print.ts`](../src/dsl/print.ts) and parses text back into it with [`parser.ts`](../src/dsl/parser.ts) and [`build.ts`](../src/dsl/build.ts). Tracks and clips are matched by name, so their ids stay the same and the music doesn't restart when you run code.
- **Automation lanes** are breakpoints in song time, kept next to the arrangement ([`automation.ts`](../src/model/automation.ts)). The recorder there compares the project before and after each edit, so knobs, MIDI controllers and touch controls are all recorded the same way.
- **Smart controls and macros** never change the stored synth settings. [`sound.ts`](../src/model/sound.ts) resolves them on top of the base sound each time parameters are sent to the engine, so turning Warmth back to its starting value gives you exactly the sound you started with.

## MIDI files

[`midifile.ts`](../src/model/midifile.ts) writes and reads Standard MIDI Files. Export writes type 1: a tempo track with the scene names as markers, then one track per Tactus track, with drums on channel 10 as General MIDI notes. Import reads type 0 and 1. It makes a track per part, picks the closest preset from the General MIDI program or the track name, snaps notes to the 16th grid (and recognizes swing), cuts the song into sections at the markers or every 8 bars, and reuses clips and scenes that repeat. A song exported from Tactus comes back with the same notes, tempo and swing.

Clips have a 16th-note grid and songs have one tempo in 4/4, so triplets move to the nearest 16th, a changing tempo becomes the one that lasts longest, and other time signatures keep their notes but not their bar lines. The import dialog says when any of this happened. Sustain pedal, pitch bend and controller moves are ignored.

## The engine

The engine core in [`src/engine/core/engine.ts`](../src/engine/core/engine.ts) is plain TypeScript with no browser APIs. The same code runs in three places:

1. on the real-time audio thread, inside an AudioWorklet ([`worklet.ts`](../src/engine/worklet.ts)),
2. in a worker for offline WAV export ([`render.ts`](../src/engine/render.ts), [`export.worker.ts`](../src/engine/export.worker.ts)),
3. in the tests.

It schedules notes with sample accuracy. Song changes, scene launches and clip launches are quantized to `now`, `beat` or `bar`. The UI thread never times notes.

Instruments are a polyBLEP synth (two oscillators, sub, noise, unison, FM, a state-variable filter, two envelopes, an LFO, glide, slow analog drift and a stereo chorus) and an 8-pad drum sampler. Oscillator 1 can also play a sampled instrument (the grand piano): the engine picks the nearest recorded note and repitches it, and the rest of the synth (filter, envelopes, chorus) still applies.

There are two kinds of factory sounds. Four kits (`808`, `punchy`, `lofi`, `industrial`) are synthesized at startup in [`samples.ts`](../src/engine/core/samples.ts). The recorded kits and the piano are FLAC files in [`public/sounds`](../public/sounds), all public domain or CC0 (see [CREDITS.md](../public/sounds/CREDITS.md)), listed in [`soundpack.ts`](../src/model/soundpack.ts) and rebuilt with `scripts/build-sound-pack.py`. The audio bridge decodes them and sends them to the engine as `sample` messages, so the engine itself never touches files.

Effects are per-track drive, DJ filter, sidechain duck and sends, then a master ping-pong delay, a feedback-delay-network reverb, glue compressor and limiter.

## The message protocol

The UI talks to the engine only through messages defined in [`src/engine/protocol.ts`](../src/engine/protocol.ts):

- `song`: a compiled song (clips, scenes, arrangement), applied at a quantize point.
- `params`: resolved sound parameters for every track and the master, with their automation lanes. The engine plays the lanes itself in song mode, so live playback and export match.
- `sample`, `play`, `stop`, `launchScene`, `launchClip`, `noteOn`, `noteOff`, `preview`, `monitor`, `record`.

The engine replies with status (position, DSP load, voices), played events for the event monitor, and recorded audio.

Because the boundary is this small, a native engine (for example JUCE) can replace the TypeScript one later by implementing the same messages. That is also the path to VST3 and CLAP hosting.

## Project folders

A project saves as a folder that works well with git:

```
My Song.tactus/
  project.json     the song (source of truth, versioned schema)
  manifest.json
  src/             the song as code, one file per track (for reading and version control)
  samples/         audio files used by drum pads
  exports/
```

`project.json` carries a schema version, and `migrateProject` in [`src/model/project.ts`](../src/model/project.ts) upgrades older files.

## Known limits

- The audio engine is TypeScript on the Web Audio real-time thread rather than native C++. The operating system chooses the buffer size (typically 128 frames plus device latency), and there is no audio device picker yet.
- No plugin hosting (VST3 or CLAP), audio tracks or audio recording into clips.
- No MIDI clock, OSC or Ableton Link yet.
- Code comments are not kept when the Studio re-prints the code after a visual edit.
