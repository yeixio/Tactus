// Standard MIDI Files (.mid): write a song, scene or clip, and read a file into a project.
// Pure data in, pure data out: no browser or desktop APIs, so every app can share it.

import { emptyProject, makeClip, makeTrack, uid } from './project'
import type { ArrangeBlock, Key, Note, Project, Scene, Track } from './types'
import { STEPS_PER_BAR } from './types'

/** Ticks per quarter note, and per 16th step, in the files we write. */
const PPQ = 480
const STEP_TICKS = PPQ / 4
const DRUM_CHANNEL = 9
/** Longest song we import. Anything past this is a broken file rather than music. */
const MAX_BARS = 999

/** General MIDI drum note for each pad, in PAD_NAMES order: kick, snare, clap, hat, openhat, tom, rim, perc. */
const PAD_TO_GM = [36, 38, 39, 42, 46, 45, 37, 56]
const GM_TO_PAD: Record<number, number> = {
  35: 0, 36: 0, 38: 1, 40: 1, 39: 2, 42: 3, 44: 3, 46: 4, 37: 6,
  41: 5, 43: 5, 45: 5, 47: 5, 48: 5, 50: 5,
  51: 3, 53: 3, 59: 3, // rides keep time, like a closed hat
  49: 4, 52: 4, 55: 4, 57: 4, // crashes ring, like an open hat
}
const OTHER_PAD = 7

/** The General MIDI program that sounds closest to each preset, so other apps start from a similar instrument. */
const PRESET_TO_PROGRAM: Record<string, number> = {
  'grand-piano': 0, 'soft-piano': 1, 'lofi-piano': 3, 'e-piano': 4, bell: 9, organ: 16,
  reese: 36, 'analog-bass': 38, 'sub-bass': 39, pluck: 45, 'chord-stab': 62,
  'square-lead': 80, supersaw: 81, acid: 87, 'warm-pad': 89, 'glass-pad': 92, 'noise-riser': 122,
}
const PROGRAM_TO_PRESET = new Map(Object.entries(PRESET_TO_PROGRAM).map(([preset, program]) => [program, preset]))
/** One preset per General MIDI family (8 programs each), for programs without an exact match. */
const FAMILY_PRESETS = [
  'grand-piano', 'bell', 'organ', 'pluck', 'analog-bass', 'warm-pad', 'warm-pad', 'supersaw',
  'square-lead', 'square-lead', 'supersaw', 'warm-pad', 'glass-pad', 'pluck', 'pluck', 'noise-riser',
]
const NAME_PRESETS: [RegExp, string][] = [
  [/bass|\bsub\b/i, 'analog-bass'], [/organ/i, 'organ'], [/bell|glock|vibra|marimba/i, 'bell'],
  [/rhodes|wurli|e[. -]?piano|electric piano/i, 'e-piano'], [/piano/i, 'grand-piano'],
  [/pad|string|choir/i, 'warm-pad'], [/arp|pluck|guitar|harp/i, 'pluck'], [/lead/i, 'supersaw'],
]

/** Sharps (positive) or flats (negative) in the major key on each pitch class. */
const MAJOR_SHARPS = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5]

// ---------------------------------------------------------------------------------------------
// Export

/** What to export: the arranged song, a scene looped for some bars, or one pass of a clip. */
export type MidiExportWhat = 'song' | { scene: string; bars: number } | { track: string; clip: string }

interface Event { tick: number; order: number; bytes: number[] }

const clampByte = (n: number) => Math.max(0, Math.min(127, Math.round(n)))

function varLen(n: number): number[] {
  const out = [n & 0x7f]
  while ((n = Math.floor(n / 128)) > 0) out.unshift((n & 0x7f) | 0x80)
  return out
}

function meta(tick: number, type: number, data: Iterable<number>, order = 0): Event {
  const d = [...data]
  return { tick, order, bytes: [0xff, type, ...varLen(d.length), ...d] }
}
const text = (tick: number, type: number, s: string) => meta(tick, type, new TextEncoder().encode(s))

function chunk(id: string, body: number[]): number[] {
  const n = body.length
  return [...id].map((c) => c.charCodeAt(0)).concat([(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255], body)
}

function trackChunk(events: Event[], endTick: number): number[] {
  const body: number[] = []
  let last = 0
  for (const e of [...events].sort((a, b) => a.tick - b.tick || a.order - b.order)) {
    for (const b of varLen(e.tick - last)) body.push(b)
    for (const b of e.bytes) body.push(b)
    last = e.tick
  }
  body.push(...varLen(Math.max(0, endTick - last)), 0xff, 0x2f, 0)
  return chunk('MTrk', body)
}

/** The notes a track plays over the given sections, on the song's own step grid (as the engine schedules them). */
function playedNotes(track: Track, sections: { clip: string | null | undefined; steps: number }[], total: number): Note[] {
  const out: Note[] = []
  let at = 0
  for (const { clip: id, steps } of sections) {
    const clip = track.clips.find((c) => c.id === id)
    if (clip) {
      const len = Math.max(1, clip.length)
      for (let off = 0; off < steps; off += len) {
        for (const n of clip.notes) if (n.step >= 0 && n.step < len && off + n.step < steps) out.push({ ...n, step: at + off + n.step })
      }
    }
    at += steps
  }
  // a MIDI key is either down or up, so a note stops where the next one on the same pitch starts
  const next = new Map<number, Note>()
  const kept: Note[] = []
  for (const n of out.sort((a, b) => b.step - a.step || b.vel - a.vel)) {
    const after = next.get(n.pitch)
    if (after?.step === n.step) { after.len = Math.max(after.len, n.len); continue }
    next.set(n.pitch, n)
    kept.push(n)
  }
  next.clear()
  for (const n of kept) {
    n.len = Math.min(n.len, total - n.step, (next.get(n.pitch)?.step ?? Infinity) - n.step)
    next.set(n.pitch, n)
  }
  return kept.reverse()
}

/**
 * Write a type 1 Standard MIDI File: a tempo track, then one MIDI track per Tactus track.
 * Drums go to channel 10 as General MIDI notes. Mutes and mixer settings are left out, so every part is in the file.
 */
export function exportMidi(p: Project, what: MidiExportWhat = 'song', opts: { swing?: boolean } = {}): Uint8Array<ArrayBuffer> {
  const swing = opts.swing === false ? 0 : p.swing
  const conductor: Event[] = []
  let title = p.name
  let parts: { track: Track; sections: { clip: string | null | undefined; steps: number }[] }[]
  let total: number // in steps

  if (what === 'song') {
    const blocks = p.arrangement.map((a) => ({ scene: p.scenes.find((s) => s.id === a.scene), steps: a.bars * STEPS_PER_BAR }))
    total = 0
    for (const b of blocks) {
      if (b.scene) conductor.push(text(total * STEP_TICKS, 0x06, b.scene.name))
      total += b.steps
    }
    parts = p.tracks.map((track) => ({ track, sections: blocks.map((b) => ({ clip: b.scene?.slots[track.id], steps: b.steps })) }))
  } else if ('scene' in what) {
    const scene = p.scenes.find((s) => s.id === what.scene)
    if (!scene) throw new Error('That scene is no longer in the song.')
    title = `${p.name} - ${scene.name}`
    total = what.bars * STEPS_PER_BAR
    parts = p.tracks.filter((t) => scene.slots[t.id]).map((track) => ({ track, sections: [{ clip: scene.slots[track.id], steps: total }] }))
  } else {
    const track = p.tracks.find((t) => t.id === what.track)
    const clip = track?.clips.find((c) => c.id === what.clip)
    if (!track || !clip) throw new Error('That clip is no longer in the song.')
    title = `${track.name} - ${clip.name}`
    total = clip.length
    parts = [{ track, sections: [{ clip: clip.id, steps: total }] }]
  }

  const end = Math.round(total * STEP_TICKS)
  const tick = (step: number) => Math.min(end, Math.round((step + (step % 2 === 1 ? swing : 0)) * STEP_TICKS))
  const usec = Math.round(60e6 / p.bpm)
  conductor.unshift(text(0, 0x03, title))
  conductor.push(meta(0, 0x51, [(usec >> 16) & 255, (usec >> 8) & 255, usec & 255]), meta(0, 0x58, [4, 2, 24, 8]))
  // MIDI can only name major and minor keys
  const minor = p.key.scale.includes('minor')
  if (minor || p.key.scale.includes('major')) conductor.push(meta(0, 0x59, [MAJOR_SHARPS[(p.key.root + (minor ? 3 : 0)) % 12] & 255, minor ? 1 : 0]))

  let synths = 0
  const tracks = parts.map(({ track, sections }) => {
    const drums = track.kind === 'drums'
    let channel = DRUM_CHANNEL
    if (!drums) { channel = synths++ % 15; if (channel >= DRUM_CHANNEL) channel++ }
    const events: Event[] = [text(0, 0x03, track.name)]
    const program = drums ? undefined : PRESET_TO_PROGRAM[track.preset]
    if (program !== undefined) events.push({ tick: 0, order: 0, bytes: [0xc0 | channel, program] })
    for (const n of playedNotes(track, sections, total)) {
      const key = drums ? PAD_TO_GM[n.pitch] : n.pitch
      if (key === undefined || key < 0 || key > 127) continue
      const on = tick(n.step)
      const off = Math.max(on + 1, tick(n.step + (drums ? Math.min(1, n.len) : n.len)))
      events.push({ tick: on, order: 2, bytes: [0x90 | channel, key, Math.max(1, clampByte(n.vel * 127))] })
      events.push({ tick: off, order: 1, bytes: [0x80 | channel, key, 64] })
    }
    return trackChunk(events, end)
  })
  const count = tracks.length + 1
  const header = chunk('MThd', [0, 1, count >> 8, count & 255, PPQ >> 8, PPQ & 255])
  const chunks = [header, trackChunk(conductor, end), ...tracks]
  const out = new Uint8Array(chunks.reduce((a, c) => a + c.length, 0))
  let o = 0
  for (const c of chunks) { out.set(c, o); o += c.length }
  return out
}

// ---------------------------------------------------------------------------------------------
// Reading the file

interface RawNote { start: number; end: number; pitch: number; vel: number } // in ticks
interface RawPart { name: string; channel: number; program?: number; volume?: number; pan?: number; notes: RawNote[] }
interface RawFile {
  division: number // ticks per quarter note, or ticks per second when `smpte`
  smpte: boolean
  title: string
  tempos: { tick: number; bpm: number }[]
  meters: { tick: number; num: number; den: number }[]
  keys: { tick: number; key: Key }[]
  markers: { tick: number; name: string }[]
  parts: RawPart[]
}

const NOT_MIDI = 'This is not a MIDI file.'

function decodeText(b: Uint8Array): string {
  let s: string
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(b) } catch { s = new TextDecoder('latin1').decode(b) }
  // names end up inside quotes in the code view, on one line
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/"/g, "'").trim().slice(0, 40).trim()
}

function readFile(b: Uint8Array): RawFile {
  const tag = (o: number) => String.fromCharCode(...b.subarray(o, o + 4))
  const u32 = (o: number) => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0
  if (b.length < 14 || tag(0) !== 'MThd') throw new Error(NOT_MIDI)
  const format = (b[8] << 8) | b[9]
  if (format > 1) throw new Error('This MIDI file holds separate patterns (type 2), which Tactus cannot open. Export it as type 0 or 1.')
  const smpte = b[12] >= 128
  const division = smpte ? (256 - b[12] === 29 ? 29.97 : 256 - b[12]) * b[13] : (b[12] << 8) | b[13]
  if (!division) throw new Error(NOT_MIDI)
  const f: RawFile = { division, smpte, title: '', tempos: [], meters: [], keys: [], markers: [], parts: [] }

  let index = 0
  for (let o = 8 + u32(4); o + 8 <= b.length;) {
    const id = tag(o)
    const stop = Math.min(b.length, o + 8 + u32(o + 4)) // tolerate a file that was cut short
    if (id === 'MTrk') readTrack(b.subarray(o + 8, stop), f, format, index++)
    o = stop
  }
  for (const list of [f.tempos, f.meters, f.keys, f.markers]) (list as { tick: number }[]).sort((x, y) => x.tick - y.tick)
  return f
}

function readTrack(d: Uint8Array, f: RawFile, format: number, index: number) {
  let o = 0
  let tick = 0
  let running = 0 // a channel message may leave out its status byte when it repeats
  let trackName = ''
  const parts = new Map<number, RawPart>()
  const open = new Map<number, RawNote[]>()
  const part = (channel: number) => {
    let x = parts.get(channel)
    if (!x) { x = { name: '', channel, notes: [] }; parts.set(channel, x) }
    return x
  }
  const vlq = () => {
    let n = 0
    for (let i = 0; i < 4 && o < d.length; i++) { const c = d[o++]; n = n * 128 + (c & 0x7f); if (c < 128) break }
    return n
  }
  while (o < d.length) {
    tick += vlq()
    if (o >= d.length) break
    const status = d[o] >= 0x80 ? d[o++] : running
    if (!status) break // data without a status byte: the rest is unreadable
    if (status < 0xf0) running = status
    if (status === 0xff) {
      const type = d[o++]
      const n = vlq()
      const x = d.subarray(o, o + n)
      o += n
      if (type === 0x2f) break
      if (type === 0x03) { if (!trackName) trackName = decodeText(x) }
      else if (type === 0x06) f.markers.push({ tick, name: decodeText(x) })
      else if (type === 0x51 && n >= 3) { const us = (x[0] << 16) | (x[1] << 8) | x[2]; if (us) f.tempos.push({ tick, bpm: 60e6 / us }) }
      else if (type === 0x58 && n >= 2) f.meters.push({ tick, num: x[0], den: 2 ** x[1] })
      else if (type === 0x59 && n >= 2) {
        const sharps = x[0] > 127 ? x[0] - 256 : x[0]
        const major = (((sharps * 7) % 12) + 12) % 12
        f.keys.push({ tick, key: x[1] === 1 ? { root: (major + 9) % 12, scale: 'minor' } : { root: major, scale: 'major' } })
      }
      continue
    }
    if (status === 0xf0 || status === 0xf7) { o += vlq(); continue }
    if (status > 0xf0) break
    const kind = status & 0xf0
    const channel = status & 15
    const a = d[o++]
    const v = kind === 0xc0 || kind === 0xd0 ? 0 : d[o++]
    if (o > d.length) break
    const slot = channel * 128 + a
    if (kind === 0x90 && v > 0) {
      const n: RawNote = { start: tick, end: -1, pitch: a, vel: v / 127 }
      part(channel).notes.push(n)
      const held = open.get(slot)
      if (held) held.push(n); else open.set(slot, [n])
    } else if (kind === 0x80 || kind === 0x90) {
      const n = open.get(slot)?.shift()
      if (n) n.end = tick
    } else if (kind === 0xc0) part(channel).program ??= a
    else if (kind === 0xb0 && a === 7 && v > 0) part(channel).volume ??= v / 127
    else if (kind === 0xb0 && a === 10) part(channel).pan ??= Math.max(-1, (v - 64) / 63)
  }
  for (const held of open.values()) for (const n of held) if (n.end < 0) n.end = tick // never released
  const withNotes = [...parts.values()].filter((x) => x.notes.length)
  // a type 0 file, or a first track without notes, names the song rather than a part
  if (index === 0 && (format === 0 || !withNotes.length)) { f.title = trackName; trackName = format === 0 && withNotes.length > 1 ? '' : trackName }
  for (const x of withNotes) x.name = trackName && withNotes.length > 1 ? `${trackName} ${x.channel + 1}` : trackName
  f.parts.push(...withNotes)
}

// ---------------------------------------------------------------------------------------------
// Import

export interface MidiImport {
  project: Project
  bars: number
  /** Plain sentences about anything that had to change to fit. */
  notes: string[]
}

/** Nearest step. A note exactly halfway goes to the earlier one, which is where full swing puts the odd 16ths. */
const snap = (x: number) => Math.ceil(x - 0.5) + 0 // + 0 turns -0 into 0
const round2 = (x: number) => Math.round(x * 100) / 100

/** How late the odd 16ths are, if the whole file agrees on it. 0 = straight. */
function findSwing(starts: number[]): number {
  const even: number[] = []
  const odd: number[] = []
  for (const x of starts) { const s = snap(x); (s % 2 === 0 ? even : odd).push(x - s) }
  if (odd.length < 4) return 0
  const mid = odd.sort((a, b) => a - b)[odd.length >> 1]
  const agree = (list: number[], at: number) => list.filter((x) => Math.abs(x - at) < 0.04).length >= list.length * 0.8
  return mid >= 0.04 && agree(odd, mid) && agree(even, 0) ? round2(mid) : 0
}

// Krumhansl-Kessler key profiles
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]

/** The major or minor key that fits the notes best. */
function guessKey(notes: Note[]): Key {
  const weight = new Array<number>(12).fill(0)
  for (const n of notes) weight[n.pitch % 12] += Math.min(n.len, 8)
  let best: Key = { root: 0, scale: 'major' }
  let top = -Infinity
  for (const [scale, profile] of [['major', MAJOR_PROFILE], ['minor', MINOR_PROFILE]] as const) {
    const mean = profile.reduce((a, b) => a + b) / 12
    const norm = Math.hypot(...profile.map((x) => x - mean))
    for (let root = 0; root < 12; root++) {
      const score = weight.reduce((a, w, pc) => a + w * (profile[(pc - root + 12) % 12] - mean), 0) / norm
      if (score > top) { top = score; best = { root, scale } }
    }
  }
  return best
}

function choosePreset(part: RawPart, notes: Note[]): string {
  if (part.program) return PROGRAM_TO_PRESET.get(part.program) ?? FAMILY_PRESETS[part.program >> 3]
  const named = NAME_PRESETS.find(([re]) => re.test(part.name))
  if (named) return named[1]
  if (part.program === 0) return 'grand-piano'
  const pitches = notes.map((n) => n.pitch).sort((a, b) => a - b)
  return pitches[pitches.length >> 1] < 48 ? 'analog-bass' : 'e-piano'
}

/** A name not in `taken` yet ("Bass", "Bass 2", …). Adds it. */
function unique(name: string, taken: Set<string>): string {
  let n = name
  for (let i = 2; taken.has(n); i++) n = `${name} ${i}`
  taken.add(n)
  return n
}

/** Put notes on the 16th grid: one note per step and pitch, and no overlaps on the same pitch. */
function quantize(part: RawPart, perStep: number, drums: boolean): Note[] {
  const out: Note[] = []
  const last = new Map<number, Note>()
  for (const r of [...part.notes].sort((a, b) => a.start - b.start)) {
    const step = snap(r.start / perStep)
    if (step >= MAX_BARS * STEPS_PER_BAR) continue
    const pitch = drums ? GM_TO_PAD[r.pitch] ?? OTHER_PAD : r.pitch
    const n: Note = { step, pitch, len: drums ? 1 : Math.max(1, snap(r.end / perStep) - step), vel: round2(r.vel) }
    const before = last.get(pitch)
    if (before?.step === step) { before.vel = Math.max(before.vel, n.vel); before.len = Math.max(before.len, n.len); continue }
    if (before) before.len = Math.min(before.len, step - before.step)
    last.set(pitch, n)
    out.push(n)
  }
  return out.sort((a, b) => a.step - b.step || a.pitch - b.pitch)
}

/** Cut the song into sections of 8, 4, 3, 2 or 1 bars (the clip lengths the editors offer), starting anew at each marker. */
function sectionsOf(bars: number, markers: { bar: number; name: string }[]): { name: string; start: number; bars: number }[] {
  const out: { name: string; start: number; bars: number }[] = []
  const cuts = markers.filter((m) => m.bar < bars)
  if (cuts[0]?.bar !== 0) cuts.unshift({ bar: 0, name: '' })
  cuts.forEach((c, i) => {
    const end = cuts[i + 1]?.bar ?? bars
    for (let at = c.bar; at < end;) {
      const n = [8, 4, 3, 2, 1].find((x) => x <= end - at)!
      out.push({ name: c.name, start: at, bars: n })
      at += n
    }
  })
  return out
}

/** The shortest loop that plays the same thing over the whole section. */
function shortestLoop(notes: Note[], steps: number): { length: number; notes: Note[] } {
  const id = (n: Note) => `${n.step}:${n.pitch}:${n.len}:${n.vel}`
  const all = new Set(notes.map(id))
  for (const length of [1, 2, 3, 4].map((b) => b * STEPS_PER_BAR)) {
    if (length >= steps || steps % length) continue
    const loop = notes.filter((n) => n.step < length)
    const reps = steps / length
    if (loop.length * reps === notes.length && loop.every((n) => Array.from({ length: reps }, (_, r) => id({ ...n, step: n.step + r * length })).every((x) => all.has(x)))) return { length, notes: loop }
  }
  return { length: steps, notes }
}

/**
 * Read a Standard MIDI File into a new project: a track per part, clips and scenes cut from the song, and an arrangement
 * that plays it. `fallbackName` (usually the file name) is used when the file has no title.
 */
export function importMidi(data: Uint8Array | ArrayBuffer, fallbackName = 'Imported song'): MidiImport {
  const f = readFile(data instanceof Uint8Array ? data : new Uint8Array(data))
  if (!f.parts.length) throw new Error('This MIDI file has no notes in it.')
  const notes: string[] = []
  const lastTick = f.parts.reduce((a, x) => x.notes.reduce((b, n) => Math.max(b, n.end), a), 0)

  // Tactus has one tempo per song: use the one that lasts longest
  const held = new Map<number, number>()
  if (f.tempos[0]?.tick !== 0) held.set(120, Math.min(lastTick, f.tempos[0]?.tick ?? lastTick)) // the MIDI default
  f.tempos.forEach((t, i) => {
    const span = Math.min(lastTick, f.tempos[i + 1]?.tick ?? lastTick) - Math.min(lastTick, t.tick)
    const bpm = round2(t.bpm)
    held.set(bpm, (held.get(bpm) ?? 0) + span)
  })
  const lasting = [...held].filter(([, span]) => span > 0)
  const fileBpm = (lasting.length ? lasting : [...held]).reduce((a, b) => (b[1] > a[1] ? b : a))[0]
  const bpm = Math.max(40, Math.min(240, fileBpm))
  if (lasting.length > 1) notes.push(`The tempo changes during the file. Tactus uses one tempo per song, so it plays at ${bpm} BPM throughout.`)
  else if (bpm !== fileBpm) notes.push(`The file's tempo is ${fileBpm} BPM. Tactus goes from 40 to 240, so it plays at ${bpm}.`)
  const perStep = (f.smpte ? (f.division * 60) / fileBpm : f.division) / 4

  const meter = f.meters.find((m) => m.num !== m.den || m.den !== 4)
  if (meter) notes.push(`The file uses ${meter.num}/${meter.den} time. Tactus counts in 4/4, so the notes are right but the bar lines fall in different places.`)

  const starts = f.parts.flatMap((x) => x.notes.map((n) => n.start / perStep))
  const swing = findSwing(starts)
  const moved = starts.filter((x) => { const s = snap(x); return Math.abs(x - s - (s % 2 === 1 ? swing : 0)) > 0.2 }).length
  if (moved > 0) notes.push(`${moved} of ${starts.length} notes were between 16th steps (triplets, for example) and moved to the nearest one.`)
  if (lastTick / perStep > MAX_BARS * STEPS_PER_BAR) notes.push(`Only the first ${MAX_BARS} bars were imported.`)

  const p = emptyProject(f.title || fallbackName)
  p.bpm = bpm
  p.swing = swing
  const names = new Set<string>()
  const parts = f.parts.map((part, i) => {
    const drums = part.channel === DRUM_CHANNEL || /\b(drums?|percussion)\b/i.test(part.name)
    const played = quantize(part, perStep, drums)
    const preset = drums ? 'studio' : choosePreset(part, played)
    const fallback = drums ? 'Drums' : preset.split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ')
    const track = makeTrack(drums ? 'drums' : 'synth', preset, unique(part.name || fallback, names), i)
    if (part.volume !== undefined) track.mix.volume = round2(part.volume)
    if (part.pan !== undefined) track.mix.pan = round2(part.pan)
    if (track.synth?.mono) {
      // a one-voice preset would drop notes from chords
      const steps = new Set(played.map((n) => n.step))
      if (played.length - steps.size > played.length * 0.1) track.synth.mono = false
    }
    return { track, played }
  }).filter((x) => x.played.length)
  p.tracks = parts.map((x) => x.track)

  const pitched = parts.flatMap((x) => (x.track.kind === 'synth' ? x.played : []))
  // most programs write "C major" when nobody set a key, so only trust the others
  const named = f.keys.find((k) => k.key.root !== 0 || k.key.scale !== 'major')
  if (named) p.key = named.key
  else if (pitched.length) p.key = guessKey(pitched)

  let bars = 1
  for (const x of parts) for (const n of x.played) bars = Math.max(bars, Math.ceil((n.step + n.len) / STEPS_PER_BAR))
  bars = Math.min(MAX_BARS, bars)
  const markers = new Map<number, string>() // by bar; only markers on a bar line can start a section
  for (const m of f.markers) {
    const step = m.tick / perStep
    if (m.name && Math.abs(step - snap(step / STEPS_PER_BAR) * STEPS_PER_BAR) < 0.1) markers.set(snap(step / STEPS_PER_BAR), m.name)
  }
  const sections = sectionsOf(bars, [...markers].map(([bar, name]) => ({ bar, name })))

  const clipIds = parts.map(() => new Map<string, string>())
  const clipNames = parts.map(() => new Set<string>())
  const cursor = parts.map(() => 0)
  const scenes = new Map<string, Scene>()
  const sceneNames = new Set<string>()
  const arrangement: ArrangeBlock[] = []
  for (const s of sections) {
    const from = s.start * STEPS_PER_BAR
    const steps = s.bars * STEPS_PER_BAR
    const slots: Record<string, string | null> = {}
    parts.forEach(({ track, played }, i) => {
      const inside: Note[] = []
      while (cursor[i] < played.length && played[cursor[i]].step < from + steps) { const n = played[cursor[i]++]; inside.push({ ...n, step: n.step - from }) }
      if (!inside.length) { slots[track.id] = null; return }
      const loop = shortestLoop(inside, steps)
      const same = JSON.stringify(loop)
      let id = clipIds[i].get(same)
      if (!id) {
        const clip = { ...makeClip(unique(s.name || `Clip ${track.clips.length + 1}`, clipNames[i])), ...loop }
        track.clips.push(clip)
        id = clip.id
        clipIds[i].set(same, id)
      }
      slots[track.id] = id
    })
    const same = JSON.stringify(slots)
    let scene = scenes.get(same)
    if (!scene) { scene = { id: uid('scn'), name: unique(s.name || `Part ${scenes.size + 1}`, sceneNames), slots }; scenes.set(same, scene) }
    const prev = arrangement[arrangement.length - 1]
    const loops = prev?.scene === scene.id && prev.bars % clipBars(p, scene) === 0
    if (loops) prev.bars += s.bars
    else arrangement.push({ scene: scene.id, bars: s.bars })
  }
  p.scenes = [...scenes.values()]
  p.arrangement = arrangement
  return { project: p, bars, notes }
}

/** Bars after which every clip in the scene is back at its start. */
function clipBars(p: Project, scene: Scene): number {
  const lengths = p.tracks.flatMap((t) => t.clips.filter((c) => c.id === scene.slots[t.id]).map((c) => c.length / STEPS_PER_BAR))
  let n = 1
  while (lengths.some((l) => n % l)) n++
  return n
}

/**
 * Add an imported song to `target` as new tracks and scenes. Its sections go at the end of the timeline, unless it is a
 * single loop, which only becomes a scene. The target keeps its own tempo, swing and key. Changes `target` in place.
 */
export function addImported(target: Project, { project: from }: MidiImport): string[] {
  const names = new Set(target.tracks.map((t) => t.name))
  const sceneNames = new Set(target.scenes.map((s) => s.name))
  const old = target.tracks.map((t) => t.id)
  const added = structuredClone(from.tracks).map((t, i): Track => ({ ...t, name: unique(t.name, names), color: makeTrack(t.kind, t.preset, t.name, old.length + i).color }))
  for (const s of target.scenes) for (const t of added) s.slots[t.id] = null
  target.tracks.push(...added)
  for (const s of from.scenes) target.scenes.push({ ...s, name: unique(s.name, sceneNames), slots: { ...Object.fromEntries(old.map((id) => [id, null])), ...s.slots } })
  if (from.arrangement.length > 1) target.arrangement.push(...from.arrangement.map((a) => ({ ...a })))
  return added.map((t) => t.id)
}
