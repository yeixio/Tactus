// The message protocol between the control side (UI) and the audio engine.
// The engine runs on the audio thread (AudioWorklet) or offline (export worker, tests).
// A native engine (e.g. JUCE) can implement the same protocol later.

import type { AutoParam, AutomationPoint, DrumPad, SynthParams } from '../model/types'

export interface EngineNote {
  step: number
  pitch: number
  len: number
  vel: number
}

export interface EngineClip {
  id: string
  length: number
  notes: EngineNote[] // sorted by step
}

/**
 * A parameter move along the arrangement, played in song mode in place of the fixed value.
 * Points ramp linearly. The result is clamped to min..max after the curve:
 * lin = v + add, exp = mul * 2^v, fader = mul * (clamp01(v + add) / 0.8)^2.
 */
export interface EngineAutomation {
  param: AutoParam
  points: AutomationPoint[] // sorted by step
  curve: 'lin' | 'exp' | 'fader'
  add: number
  mul: number
  min: number
  max: number
}

/** Resolved, ready-to-play sound parameters for one track (smart controls and macros already applied). */
export interface EngineTrackParams {
  id: string
  kind: 'synth' | 'drums'
  synth?: SynthParams
  pads?: DrumPad[]
  volume: number // linear gain, 0..1.2
  pan: number
  sendDelay: number
  sendReverb: number
  drive: number
  tone: number
  duck: number
  humanize: number
  chaos: number
  density: number
  automation?: EngineAutomation[]
}

export interface EngineMaster {
  volume: number
  delayTime: number // 16th steps
  delayFeedback: number
  reverbSize: number
  automation?: EngineAutomation[]
}

export interface EngineSong {
  bpm: number
  swing: number
  tracks: { id: string; clips: EngineClip[] }[]
  scenes: { id: string; slots: Record<string, string | null> }[]
  arrangement: { scene: string; bars: number }[]
}

export type Quantize = 'now' | 'beat' | 'bar'

export type ToEngine =
  | { type: 'song'; song: EngineSong; at: Quantize }
  | { type: 'params'; tracks: EngineTrackParams[]; master: EngineMaster }
  | { type: 'sample'; id: string; channels: Float32Array[]; sampleRate: number }
  | { type: 'play'; mode: 'live' | 'song'; fromBar?: number; countIn?: number } // countIn: bars of click before the start
  | { type: 'stop' }
  | { type: 'launchScene'; scene: string; at: Quantize }
  | { type: 'launchClip'; track: string; clip: string | null; at: Quantize }
  | { type: 'noteOn'; track: string; pitch: number; vel: number }
  | { type: 'noteOff'; track: string; pitch: number }
  | { type: 'preview'; track: string; pitch: number; vel: number; len: number }
  | { type: 'monitor'; events: boolean }
  | { type: 'record'; on: boolean }
  | { type: 'capture'; on: boolean } // report notes played by hand as 'input'
  | { type: 'click'; on: boolean } // metronome (never part of a recording or an export)
  | { type: 'loopBars'; bars: number | null } // live-mode: none; song-mode loop region not used in MVP

export interface PlayedEvent {
  time: number // engine seconds
  track: string
  clip: string
  step: number // step within clip
  pitch: number
  vel: number
  absStep: number
}

/** A note played by hand (noteOn / noteOff), stamped with the engine's own position. */
export interface PlayedInput {
  type: 'input'
  on: boolean
  track: string
  pitch: number
  vel: number
  step: number // absolute transport position in 16ths, with fraction
  clip: string | null // clip playing on the track
  clipStart: number
  next: string | null // clip waiting to start, if nextStart is set
  nextStart: number | null
}

export interface EngineStatus {
  type: 'status'
  playing: boolean
  mode: 'live' | 'song'
  step: number // absolute transport position in 16ths (negative while counting in)
  time: number
  playingClips: Record<string, string | null>
  clipStart: Record<string, number> // absolute step the playing clip started
  queued: Record<string, string | null> // pending launches
  songBlock: number // index into arrangement (song mode)
  voices: number
  load: number // 0..1 approximate DSP load
  meters: Record<string, number> // peak per track, plus "master"
  songPending: boolean
}

export type FromEngine =
  | EngineStatus
  | { type: 'events'; events: PlayedEvent[] }
  | PlayedInput
  | { type: 'recorded'; channels: Float32Array[] }
  | { type: 'songEnded' }
