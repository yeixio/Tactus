// Turns a song file from a stranger (a link or a public repository) into a Project that is safe to
// load. A song is data only: nothing in it is ever run. This checks shapes, ranges and sizes, so a
// broken or hostile file can't freeze the page, reach outside the song or inject styles.
//
// Fields it doesn't know are kept (as plain data within the size limits), so a new song feature
// doesn't have to be listed here to survive sharing. Add a check here if the engine relies on a
// range for it.

import { drumKit, synthPreset, PAD_NAMES } from '../model/presets'
import { migrateProject, TRACK_COLORS } from '../model/project'
import { isInstrument } from '../model/soundpack'
import { SCALES, SMART_CONTROLS, type Clip, type DrumPad, type Note, type Project, type SynthParams, type Track } from '../model/types'

export const LIMITS = { depth: 12, nodes: 400_000, text: 4000, tracks: 64, clips: 256, scenes: 256, blocks: 512, steps: 1024, notes: 8192, bars: 512, points: 16_384 }

const NOT_A_SONG = 'This is not a Tactus song.'
const TOO_BIG = 'This song is too big to load from a link.'
const BLOCKED = new Set(['__proto__', 'constructor', 'prototype'])
const WAVES = ['saw', 'square', 'triangle', 'sine']

/** A deep copy holding only plain, bounded JSON data. */
function plain(raw: unknown): unknown {
  let nodes = 0
  const walk = (v: unknown, depth: number): unknown => {
    if (++nodes > LIMITS.nodes || depth > LIMITS.depth) throw new Error(TOO_BIG)
    if (typeof v === 'string') return v.slice(0, LIMITS.text).replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ')
    if (typeof v === 'number') return Number.isFinite(v) ? v : 0
    if (Array.isArray(v)) return v.map((x) => walk(x, depth + 1))
    if (v && typeof v === 'object') {
      const out: Record<string, unknown> = {}
      for (const [k, x] of Object.entries(v)) if (!BLOCKED.has(k)) out[k] = walk(x, depth + 1)
      return out
    }
    return typeof v === 'boolean' ? v : null
  }
  return walk(raw, 0)
}

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => !!v && typeof v === 'object' && !Array.isArray(v)
const objects = (v: unknown, max: number): Obj[] => (Array.isArray(v) ? v.filter(isObj).slice(0, max) : [])
const num = (v: unknown, min: number, max: number, def: number) => (typeof v === 'number' ? Math.min(max, Math.max(min, v)) : def)
const int = (v: unknown, min: number, max: number, def: number) => Math.round(num(v, min, max, def))
const text = (v: unknown, def: string) => (typeof v === 'string' && v.trim() ? v.slice(0, 120) : def)
const own = (o: object, k: unknown) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k)

/** Sample ids the player can resolve. User samples are plain file names, never paths. */
function sampleId(v: unknown): string {
  if (typeof v !== 'string') return ''
  if (/^(factory|sound):[\w-]+(\/[\w-]+)*$/.test(v)) return v
  return /^user:[^/\\]{1,200}$/.test(v) && !/^user:\.+$/.test(v) ? v : ''
}

/** Keep the values that have the same type as the defaults, and fall back to the default otherwise. */
function like<T extends object>(v: unknown, base: T, min: number, max: number): T {
  const src = isObj(v) ? v : {}
  const out: Obj = { ...src }
  for (const [k, b] of Object.entries(base)) {
    if (typeof b === 'number') out[k] = num(src[k], min, max, b)
    else out[k] = typeof src[k] === typeof b ? src[k] : b
  }
  return out as T
}

function safeSynth(v: unknown, preset: string): SynthParams {
  const base = synthPreset(preset)
  const s = like(v, base, -20000, 20000)
  if (!WAVES.includes(s.osc1) && s.osc1 !== 'sampler' && !(own({ piano: 1 }, s.osc1) && isInstrument(s.osc1))) s.osc1 = base.osc1
  if (!WAVES.includes(s.osc2)) s.osc2 = base.osc2
  for (const k of ['ampA', 'ampD', 'ampR', 'fltA', 'fltD', 'fltR'] as const) s[k] = num(s[k], 0.0005, 20, base[k])
  for (const k of ['ampS', 'fltS', 'keyTrack', 'oscMix'] as const) s[k] = num(s[k], 0, 1, base[k])
  s.glide = num(s.glide, 0, 10, base.glide)
  s.osc2Semi = num(s.osc2Semi, -60, 60, base.osc2Semi)
  s.osc2Detune = num(s.osc2Detune, -1200, 1200, base.osc2Detune)
  s.sampleRoot = num(s.sampleRoot, 0, 127, 60)
  s.sample = sampleId(s.sample)
  return s
}

function safePads(v: unknown, preset: string): DrumPad[] {
  const given = objects(v, PAD_NAMES.length)
  return drumKit(preset).map((base, i) => {
    const g = given[i]
    if (!g) return { ...base, sample: sampleId(base.sample) }
    return {
      ...g, name: base.name, sample: sampleId(g.sample),
      tune: num(g.tune, -24, 24, 0), decay: num(g.decay, 0.02, 1, 1), gain: num(g.gain, 0, 1.5, base.gain), pan: num(g.pan, -1, 1, base.pan),
      choke: typeof g.choke === 'number' ? int(g.choke, 0, 16, 1) : undefined,
    }
  })
}

function safeClip(c: Obj, i: number, kind: Track['kind']): Clip {
  const length = int(c.length, 1, LIMITS.steps, 16)
  const maxPitch = kind === 'drums' ? PAD_NAMES.length - 1 : 127
  const notes = objects(c.notes, LIMITS.notes)
    .filter((n) => typeof n.step === 'number' && n.step >= 0 && n.step < length && typeof n.pitch === 'number')
    .map((n): Note => ({ ...n, step: n.step as number, pitch: int(n.pitch, 0, maxPitch, 0), len: num(n.len, 0.05, LIMITS.steps, 1), vel: num(n.vel, 0, 1, 0.8) }))
  const clip: Clip = { ...c, id: text(c.id, `clip-${i}`), name: text(c.name, `Clip ${i + 1}`), length, notes }
  if (typeof c.gen !== 'string') delete clip.gen
  return clip
}

/** Check a parsed song file and return a Project that can be loaded. Throws a readable error if it isn't one. */
export function safeProject(raw: unknown): Project {
  const data = plain(raw)
  if (!isObj(data) || !Array.isArray(data.tracks)) throw new Error(NOT_A_SONG)
  if (typeof data.schema !== 'number') data.schema = 1
  const seen = new Set<string>()
  data.tracks = objects(data.tracks, LIMITS.tracks)
    .filter((t) => (t.kind === 'synth' || t.kind === 'drums') && typeof t.id === 'string' && !seen.has(t.id) && !!seen.add(t.id))
    .map((t, i) => {
      const kind = t.kind as Track['kind']
      const preset = text(t.preset, kind === 'drums' ? 'punchy' : 'e-piano').replace(/[^\w-]/g, '-')
      return {
        ...t, preset, name: text(t.name, `Track ${i + 1}`),
        color: typeof t.color === 'string' && /^#[0-9a-f]{3,8}$/i.test(t.color) ? t.color : TRACK_COLORS[i % TRACK_COLORS.length],
        synth: kind === 'synth' ? safeSynth(t.synth, preset) : undefined,
        pads: kind === 'drums' ? safePads(t.pads, preset) : undefined,
        smart: isObj(t.smart) ? t.smart : {}, mix: isObj(t.mix) ? t.mix : {},
        clips: objects(t.clips, LIMITS.clips).map((c, j) => safeClip(c, j, kind)),
      }
    })
  data.macros = objects(data.macros, 32).map((m, i) => ({
    ...m, id: text(m.id, `macro-${i}`), name: text(m.name, `Macro ${i + 1}`), value: num(m.value, 0, 1, 0),
    targets: objects(m.targets, 64).filter((g) => typeof g.track === 'string' && typeof g.param === 'string').map((g) => ({ ...g, amount: num(g.amount, -1, 1, 0) })),
  }))
  data.midi = objects(data.midi, 256).filter((m) => typeof m.target === 'string')
  // migrateProject checks each lane's parameter and range
  data.automation = objects(data.automation, 1024).map((l) => ({ ...l, points: objects(l.points, LIMITS.points) }))
  if (!isObj(data.master)) data.master = {}

  const p = migrateProject(data)
  p.id = text(p.id, 'song')
  p.name = text(p.name, 'Untitled')
  p.bpm = num(p.bpm, 20, 300, 120)
  p.swing = num(p.swing, 0, 0.5, 0)
  p.guardrails = p.guardrails !== false
  p.key = isObj(p.key) && own(SCALES, p.key.scale) ? { root: int(p.key.root, 0, 11, 9), scale: p.key.scale } : { root: 9, scale: 'minor' }
  p.master.volume = num(p.master.volume, 0, 1.2, 0.85)
  p.master.delayTime = num(p.master.delayTime, 0.25, 16, 3)
  p.master.delayFeedback = num(p.master.delayFeedback, 0, 0.97, 0.35)
  p.master.reverbSize = num(p.master.reverbSize, 0, 1, 0.6)
  for (const t of p.tracks) {
    for (const s of SMART_CONTROLS) t.smart[s] = num(t.smart[s], 0, 1, 0.5)
    const m = t.mix
    m.volume = num(m.volume, 0, 1, 0.8)
    m.pan = num(m.pan, -1, 1, 0)
    m.tone = num(m.tone, -1, 1, 0)
    for (const k of ['sendDelay', 'sendReverb', 'drive', 'duck'] as const) m[k] = num(m[k], 0, 1, 0)
    m.mute = m.mute === true
    m.solo = m.solo === true
  }
  const clipIds = new Map(p.tracks.map((t) => [t.id, new Set(t.clips.map((c) => c.id))]))
  p.scenes = objects(p.scenes, LIMITS.scenes).filter((s) => typeof s.id === 'string').map((s, i) => ({
    ...s, id: s.id as string, name: text(s.name, `Scene ${i + 1}`),
    slots: Object.fromEntries(p.tracks.map((t) => {
      const c = isObj(s.slots) ? s.slots[t.id] : null
      return [t.id, typeof c === 'string' && clipIds.get(t.id)!.has(c) ? c : null]
    })),
  }))
  p.arrangement = objects(p.arrangement, LIMITS.blocks)
    .filter((a) => p.scenes.some((s) => s.id === a.scene))
    .map((a) => ({ ...a, scene: a.scene as string, bars: int(a.bars, 1, LIMITS.bars, 4) }))
  for (const k of ['createdAt', 'updatedAt'] as const) if (typeof p[k] !== 'string' || Number.isNaN(Date.parse(p[k]))) p[k] = new Date().toISOString()
  return p
}

/** File names of the author's own recordings that a song plays. */
export function userSamples(p: Project): string[] {
  const names = new Set<string>()
  for (const t of p.tracks) {
    for (const pad of t.pads ?? []) if (pad.sample.startsWith('user:')) names.add(pad.sample.slice(5))
    if (t.synth?.osc1 === 'sampler' && t.synth.sample.startsWith('user:')) names.add(t.synth.sample.slice(5))
  }
  return [...names]
}
