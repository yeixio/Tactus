// Automation lanes: parameter moves drawn or recorded along the arrangement.
// A lane belongs to a track (or the master) and holds breakpoints in song time.
// Between two points the value ramps; two points on the same step make a jump.

import type { AutomationLane, AutomationPoint, AutoParam, Project, Track } from './types'

export interface AutoParamDef {
  param: AutoParam
  /** The word used in code: `automate Bass tone "..."`. */
  word: string
  label: string
  min: number
  max: number
  log?: boolean // drawn and ramped on a logarithmic scale (frequencies)
  synthOnly?: boolean
}

export const TRACK_AUTOMATION: AutoParamDef[] = [
  { param: 'volume', word: 'volume', label: 'Volume', min: 0, max: 1 },
  { param: 'tone', word: 'tone', label: 'Filter', min: -1, max: 1 },
  { param: 'cutoff', word: 'cutoff', label: 'Synth cutoff', min: 20, max: 20000, log: true, synthOnly: true },
  { param: 'resonance', word: 'resonance', label: 'Resonance', min: 0, max: 1, synthOnly: true },
  { param: 'pan', word: 'pan', label: 'Pan', min: -1, max: 1 },
  { param: 'sendReverb', word: 'reverb', label: 'Reverb', min: 0, max: 1 },
  { param: 'sendDelay', word: 'delay', label: 'Echo', min: 0, max: 1 },
  { param: 'drive', word: 'saturation', label: 'Drive', min: 0, max: 1 },
  { param: 'duck', word: 'duck', label: 'Duck', min: 0, max: 1 },
]

export const MASTER_AUTOMATION: AutoParamDef[] = [
  { param: 'volume', word: 'volume', label: 'Volume', min: 0, max: 1 },
  { param: 'delayFeedback', word: 'feedback', label: 'Feedback', min: 0, max: 1 },
  { param: 'reverbSize', word: 'space', label: 'Room', min: 0, max: 1 },
]

/** The parameters that can be automated on a track, or on the master when there is no track. */
export function automatable(track: Pick<Track, 'kind'> | null): AutoParamDef[] {
  if (!track) return MASTER_AUTOMATION
  return TRACK_AUTOMATION.filter((d) => track.kind === 'synth' || !d.synthOnly)
}

export function autoDef(owner: string, param: AutoParam): AutoParamDef | undefined {
  return (owner === 'master' ? MASTER_AUTOMATION : TRACK_AUTOMATION).find((d) => d.param === param)
}

export function findLane(p: Pick<Project, 'automation'>, owner: string, param: AutoParam): AutomationLane | undefined {
  return p.automation.find((l) => l.track === owner && l.param === param)
}

/** The value a parameter rests at when nothing automates it. */
export function baseValue(p: Project, owner: string, param: AutoParam): number {
  if (owner === 'master') return p.master[param as 'volume' | 'delayFeedback' | 'reverbSize']
  const t = p.tracks.find((x) => x.id === owner)
  if (!t) return 0
  if (param === 'cutoff' || param === 'resonance') return t.synth?.[param] ?? 0
  return t.mix[param as 'volume']
}

/** A value as a 0..1 position in the parameter's range, and back. */
export const toUnit = (d: AutoParamDef, v: number) => (d.log ? Math.log(Math.max(d.min, v) / d.min) / Math.log(d.max / d.min) : (v - d.min) / (d.max - d.min))
export const fromUnit = (d: AutoParamDef, n: number) => {
  const u = Math.min(1, Math.max(0, n))
  return d.log ? d.min * Math.pow(d.max / d.min, u) : d.min + u * (d.max - d.min)
}

/** The lane's value at a step. Where the lane jumps, `side` picks the value before or after the jump. */
export function laneValue(points: readonly AutomationPoint[], step: number, log = false, side: 'before' | 'after' = 'after'): number {
  if (!points.length) return 0
  let i = 0 // the first point past the step
  while (i < points.length && (side === 'after' ? points[i].step <= step : points[i].step < step)) i++
  if (i === 0) return points[0].value
  if (i === points.length) return points[i - 1].value
  const a = points[i - 1], b = points[i]
  const f = (step - a.step) / (b.step - a.step)
  return log ? a.value * Math.pow(b.value / a.value, f) : a.value + (b.value - a.value) * f
}

/** Drop points that a straight ramp between their neighbours already covers (Ramer-Douglas-Peucker). */
export function simplify(points: AutomationPoint[], d: AutoParamDef, tolerance: number): AutomationPoint[] {
  if (points.length < 3) return points
  const u = points.map((p) => toUnit(d, p.value))
  const keep = new Set([0, points.length - 1])
  const spans: [number, number][] = [[0, points.length - 1]]
  while (spans.length) {
    const [a, b] = spans.pop()!
    const width = points[b].step - points[a].step
    let worst = tolerance, at = -1
    for (let i = a + 1; i < b; i++) {
      const on = width > 0 ? u[a] + ((u[b] - u[a]) * (points[i].step - points[a].step)) / width : u[a]
      const e = Math.abs(u[i] - on)
      if (e > worst) { worst = e; at = i }
    }
    if (at >= 0) { keep.add(at); spans.push([a, at], [at, b]) }
  }
  return points.filter((_, i) => keep.has(i))
}

/** Sorted by step, in range, and free of points that change nothing. */
export function cleanPoints(points: AutomationPoint[], d: AutoParamDef): AutomationPoint[] {
  return points
    .filter((p) => Number.isFinite(p.step) && Number.isFinite(p.value))
    .map((p) => ({ step: Math.max(0, p.step), value: Math.min(d.max, Math.max(d.min, p.value)) }))
    .sort((a, b) => a.step - b.step) // stable, so jumps keep their order
}

/** Keep only well-formed lanes that belong to something in the project, one per parameter. */
export function cleanAutomation(lanes: unknown, tracks: Pick<Track, 'id' | 'kind'>[]): AutomationLane[] {
  const seen = new Set<string>()
  return (Array.isArray(lanes) ? (lanes as AutomationLane[]) : []).flatMap((l) => {
    if (!l || !Array.isArray(l.points)) return []
    const t = l.track === 'master' ? null : tracks.find((x) => x.id === l.track)
    const d = t === undefined ? undefined : automatable(t).find((x) => x.param === l.param)
    const id = `${l.track}:${l.param}`
    if (!d || seen.has(id)) return []
    seen.add(id)
    return [{ track: l.track, param: l.param, points: cleanPoints(l.points, d) }]
  })
}

// ---------------------------------------------------------------------------------------------
// Moving sections

/** A section of the new arrangement: the old section it came from (null for a new one) and its length. */
export interface SectionMove { from: number | null; bars: number }

/** Automation follows the sections it was written over when they move, change length or go away. */
export function moveAutomation(lanes: readonly AutomationLane[], oldBars: number[], sections: SectionMove[]): AutomationLane[] {
  const starts: number[] = []
  let total = 0
  for (const b of oldBars) { starts.push(total); total += b * 16 }
  return lanes.map((l) => {
    const d = autoDef(l.track, l.param)
    if (!d || !l.points.length) return l
    const out: AutomationPoint[] = []
    let at = 0
    for (const s of sections) {
      if (s.from !== null) {
        const a = starts[s.from]
        const len = Math.min(oldBars[s.from], s.bars) * 16
        out.push({ step: at, value: laneValue(l.points, a, d.log) })
        for (const p of l.points) if (p.step > a && p.step < a + len) out.push({ step: at + p.step - a, value: p.value })
        out.push({ step: at + len, value: laneValue(l.points, a + len, d.log, 'before') })
      }
      at += s.bars * 16
    }
    // the seams added above mostly change nothing: keep only the ones that do
    const slim = simplify(out, d, 1e-6)
    while (slim.length > 1 && slim[0].value === slim[1].value) slim.shift()
    while (slim.length > 1 && slim[slim.length - 1].value === slim[slim.length - 2].value) slim.pop()
    return { ...l, points: slim }
  })
}

// ---------------------------------------------------------------------------------------------
// Recording knob moves

/** One continuous knob move being written into a lane. */
interface Gesture {
  start: number
  last: number // step of the latest value
  time: number
  before: readonly AutomationPoint[] // the lane as it was when the move began
  raw: AutomationPoint[]
  result: readonly AutomationPoint[]
}

/** Values closer together in time than this belong to the same move. */
const GESTURE_MS = 1200
/** How far (as a share of the range) a recorded move may be straightened, to keep lanes easy to edit. */
const RECORD_TOLERANCE = 0.02

/**
 * Writes knob moves into automation lanes while the song plays. It compares the project before and
 * after an edit, so on-screen knobs, MIDI controllers and touch controls are all recorded the same way.
 */
export class AutomationRecorder {
  private gestures = new Map<string, Gesture>()

  /** The lanes with any moved parameters written at `step`, or null if nothing automatable moved. */
  capture(prev: Project, next: Project, step: number, now: number): AutomationLane[] | null {
    let lanes: AutomationLane[] | null = null
    const write = (owner: string, defs: AutoParamDef[]) => {
      for (const d of defs) {
        const from = baseValue(prev, owner, d.param), to = baseValue(next, owner, d.param)
        if (from === to) continue
        lanes ??= [...next.automation]
        this.write(lanes, owner, d, from, to, Math.round(step), now)
      }
    }
    if (prev.master !== next.master) write('master', MASTER_AUTOMATION)
    for (const t of next.tracks) {
      const old = prev.tracks.find((x) => x.id === t.id)
      // picking another preset changes the sound itself; it is not a knob move
      if (!old || old === t || old.preset !== t.preset) continue
      write(t.id, automatable(t))
    }
    return lanes
  }

  private write(lanes: AutomationLane[], owner: string, d: AutoParamDef, from: number, to: number, step: number, now: number) {
    const id = `${owner}:${d.param}`
    const at = lanes.findIndex((l) => l.track === owner && l.param === d.param)
    const points = at >= 0 ? lanes[at].points : []
    let g = this.gestures.get(id)
    if (!g || g.result !== points || step < g.last || now - g.time > GESTURE_MS) {
      // a new move starts from what was playing at this point
      const held = points.length ? laneValue(points, step, d.log) : from
      g = { start: step, last: step, time: now, before: points, raw: [{ step, value: held }, { step, value: to }], result: points }
      this.gestures.set(id, g)
    } else {
      const tail = g.raw[g.raw.length - 1]
      if (step === g.last) tail.value = to
      else {
        // the knob was still until just before this value
        if (step - g.last > 2) g.raw.push({ step: step - 1, value: tail.value })
        g.raw.push({ step, value: to })
      }
      g.last = step
      g.time = now
    }
    g.result = [
      ...g.before.filter((p) => p.step < g.start),
      ...simplify(g.raw, d, RECORD_TOLERANCE).map((p) => ({ ...p })),
      ...g.before.filter((p) => p.step > g.last),
    ]
    const lane: AutomationLane = { track: owner, param: d.param, points: g.result as AutomationPoint[] }
    if (at >= 0) lanes[at] = lane
    else lanes.push(lane)
  }
}

// ---------------------------------------------------------------------------------------------
// Positions in code: "bar", "bar.beat" or "bar.beat.sixteenth", counted from 1 like the transport

export function printPosition(step: number): string {
  const s = Math.max(0, step)
  const bar = Math.floor(s / 16) + 1, beat = Math.floor((s % 16) / 4) + 1
  const sixteenth = Math.round((s % 4) * 100) / 100 + 1
  return sixteenth !== 1 ? `${bar}.${beat}.${sixteenth}` : beat !== 1 ? `${bar}.${beat}` : String(bar)
}

export function parsePosition(text: string): number | null {
  const m = /^(\d+)(?:\.([1-4])(?:\.([1-4](?:\.\d+)?))?)?$/.exec(text)
  if (!m || Number(m[1]) < 1) return null
  return (Number(m[1]) - 1) * 16 + (Number(m[2] ?? 1) - 1) * 4 + (Number(m[3] ?? 1) - 1)
}
