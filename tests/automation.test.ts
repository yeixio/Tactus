import { describe, expect, it } from 'vitest'
import { produce } from 'immer'
import { blankProject, emptyProject, migrateProject, TEMPLATES, projectFromTemplate } from '../src/model/project'
import { AutomationRecorder, laneValue, moveAutomation, parsePosition, printPosition } from '../src/model/automation'
import { compileSong, resolveAll } from '../src/model/sound'
import { renderOffline } from '../src/engine/render'
import { Engine } from '../src/engine/core/engine'
import { printProject } from '../src/dsl/print'
import { buildProject } from '../src/dsl/build'
import type { AutomationLane, Project } from '../src/model/types'

const SR = 44100
const rms = (a: Float32Array, from: number, to: number) => { let s = 0; for (let i = from; i < to; i++) s += a[i] * a[i]; return Math.sqrt(s / (to - from)) }

/** A held synth note, one bar per clip loop, over a song of the given length at 120 BPM (2 s a bar). */
function drone(bars: number, lanes: (track: string) => AutomationLane[]): Project {
  const p = blankProject()
  const t = p.tracks[1]
  p.tracks = [t]
  t.clips[0].length = 16
  t.clips[0].notes = [{ step: 0, pitch: 45, len: 16, vel: 1 }]
  t.mix.sendReverb = t.mix.sendDelay = 0
  p.arrangement = [{ scene: p.scenes[0].id, bars }]
  p.automation = lanes(t.id)
  return p
}
const render = (p: Project, mode: 'song' | { scene: string; bars: number } = 'song') =>
  renderOffline({ song: compileSong(p), ...resolveAll(p), sampleRate: SR, samples: [], mode, tail: 0.1 })[0]
const bar = (L: Float32Array, b: number) => rms(L, b * 2 * SR, (b + 1) * 2 * SR)

describe('automation playback', () => {
  it('fades a track in from silence along the song', () => {
    const L = render(drone(4, (track) => [{ track, param: 'volume', points: [{ step: 0, value: 0 }, { step: 64, value: 0.8 }] }]))
    expect(rms(L, 0, 2000)).toBeLessThan(0.002)
    expect(bar(L, 1)).toBeGreaterThan(bar(L, 0) * 1.5)
    expect(bar(L, 3)).toBeGreaterThan(bar(L, 1) * 1.5)
  })

  it('fades the whole song out on the master', () => {
    const L = render(drone(4, () => [{ track: 'master', param: 'volume', points: [{ step: 32, value: 0.8 }, { step: 64, value: 0 }] }]))
    expect(bar(L, 0)).toBeGreaterThan(0.02)
    expect(rms(L, 8 * SR - 2000, 8 * SR)).toBeLessThan(bar(L, 0) * 0.05)
  })

  it('leaves clips and scenes outside the song untouched', () => {
    const lanes = (track: string): AutomationLane[] => [{ track, param: 'volume', points: [{ step: 0, value: 0 }] }]
    const p = drone(2, lanes)
    expect(bar(render(p), 0)).toBeLessThan(1e-4)
    expect(bar(render(p, { scene: p.scenes[0].id, bars: 1 }), 0)).toBeGreaterThan(0.02)
  })

  it('sweeps the cutoff in the engine, loops with the song, and returns to the knob on stop', () => {
    const p = drone(2, (track) => [{ track, param: 'cutoff', points: [{ step: 0, value: 200 }, { step: 32, value: 3200 }] }])
    const { tracks, master } = resolveAll(p)
    const e = new Engine(SR, () => {}, 128)
    e.handle({ type: 'params', tracks, master })
    e.handle({ type: 'song', song: compileSong(p), at: 'now' })
    e.handle({ type: 'play', mode: 'song' })
    const out = new Float32Array(SR)
    const second = () => { e.process(out, out, SR); return e.tracks[0].synth!.cutoff }
    expect(second() / 400).toBeCloseTo(1, 1) // four octaves over four seconds
    expect(second() / 800).toBeCloseTo(1, 1)
    second(); second()
    expect(second()).toBeLessThan(500) // the loop starts over
    e.handle({ type: 'stop' })
    second()
    expect(e.tracks[0].synth!.cutoff).toBe(tracks[0].synth!.cutoff)
  })

  it('keeps smart controls, mute and safe ranges in force on automated parameters', () => {
    const p = drone(2, (track) => [{ track, param: 'cutoff', points: [{ step: 0, value: 1000 }] }, { track, param: 'volume', points: [{ step: 0, value: 0.8 }] }])
    p.tracks[0].smart.brightness = 1 // two octaves up
    const lane = () => resolveAll(p).tracks[0].automation!
    expect(lane()[0].mul).toBeCloseTo(4)
    p.tracks[0].mix.mute = true
    expect(lane()[1].mul).toBe(0)
    expect(bar(render(p), 0)).toBeLessThan(1e-4)
  })

  it('does not change songs without automation', () => {
    const p = projectFromTemplate(TEMPLATES[0], { seed: 1 })
    expect(p.automation).toEqual([])
    expect(resolveAll(p).tracks.every((t) => t.automation === undefined)).toBe(true)
  })
})

describe('automation and sections', () => {
  const lane = (points: AutomationLane['points']): AutomationLane[] => [{ track: 'master', param: 'volume', points }]
  const at = (l: AutomationLane[], step: number, side?: 'before') => laneValue(l[0].points, step, false, side)

  it('moves with its section', () => {
    const l = lane([{ step: 0, value: 0 }, { step: 32, value: 1 }]) // a fade over the first section
    const m = moveAutomation(l, [2, 2], [{ from: 1, bars: 2 }, { from: 0, bars: 2 }])
    expect(at(m, 0)).toBe(1)
    expect(at(m, 32, 'before')).toBe(1)
    expect(at(m, 32)).toBe(0)
    expect(at(m, 48)).toBeCloseTo(0.5)
    expect(m[0].points).toHaveLength(3)
  })

  it('stays the same when nothing moves, and shifts when an earlier section grows', () => {
    const points = [{ step: 32, value: 0 }, { step: 64, value: 1 }]
    expect(moveAutomation(lane(points), [2, 2], [{ from: 0, bars: 2 }, { from: 1, bars: 2 }])[0].points).toEqual(points)
    const m = moveAutomation(lane(points), [2, 2], [{ from: 0, bars: 4 }, { from: 1, bars: 2 }])
    expect(m[0].points).toEqual([{ step: 64, value: 0 }, { step: 96, value: 1 }])
  })

  it('goes away with a removed section', () => {
    const m = moveAutomation(lane([{ step: 0, value: 0 }, { step: 32, value: 1 }]), [2, 2], [{ from: 1, bars: 2 }])
    expect(m[0].points.map((p) => p.value)).toEqual([1])
  })
})

describe('recording knob moves', () => {
  const turn = (p: Project, v: number) => produce(p, (d) => { d.tracks[0].mix.tone = v })

  it('writes a continuous move as a few points, over what was there', () => {
    const rec = new AutomationRecorder()
    let p: Project = drone(8, (track) => [{ track, param: 'tone', points: [{ step: 0, value: 0 }, { step: 20, value: 1 }, { step: 100, value: 1 }] }])
    const old = p.automation[0].points
    for (let i = 0; i <= 16; i++) {
      const next = turn(p, -i / 20 - 0.1)
      p = { ...next, automation: rec.capture(p, next, 10 + i, i * 125)! }
    }
    const pts = p.automation[0].points
    expect(pts.length).toBeLessThan(8)
    expect(laneValue(pts, 5)).toBeCloseTo(laneValue(old, 5))
    expect(laneValue(pts, 18)).toBeCloseTo(-0.5, 1)
    expect(laneValue(pts, 26)).toBeCloseTo(-0.9)
    expect(laneValue(pts, 100)).toBe(1)
  })

  it('holds the value while the knob rests in the middle of a move', () => {
    const rec = new AutomationRecorder()
    const p0 = drone(4, () => [])
    const p1 = turn(p0, 0.5)
    const a = { ...p1, automation: rec.capture(p0, p1, 0, 0)! }
    const p2 = turn(a, 1)
    const lanes = rec.capture(a, p2, 8, 1000)!
    expect(laneValue(lanes[0].points, 6)).toBeCloseTo(0.5)
    expect(laneValue(lanes[0].points, 8)).toBe(1)
  })

  it('ignores edits that are not knob moves', () => {
    const rec = new AutomationRecorder()
    const p = drone(4, () => [])
    expect(rec.capture(p, produce(p, (d) => { d.tracks[0].clips[0].notes = [] }), 0, 0)).toBeNull()
    expect(rec.capture(p, produce(p, (d) => { d.tracks[0].preset = 'acid'; d.tracks[0].synth!.cutoff = 300 }), 0, 0)).toBeNull()
  })
})

describe('automation in code and files', () => {
  it('writes positions like the transport', () => {
    for (const [step, text] of [[0, '1'], [16, '2'], [24, '2.3'], [27, '2.3.4']] as const) {
      expect(printPosition(step)).toBe(text)
      expect(parsePosition(text)).toBe(step)
    }
    for (const bad of ['0', '1.5', '1.1.5', 'x', '']) expect(parsePosition(bad)).toBeNull()
  })

  it('round-trips through code', () => {
    const p = projectFromTemplate(TEMPLATES[0], { seed: 2 })
    p.tracks[1].name = 'master' // a track may share the word
    p.automation = [
      { track: p.tracks[1].id, param: 'cutoff', points: [{ step: 0, value: 200 }, { step: 70, value: 4000 }, { step: 70, value: 500 }] },
      { track: p.tracks[0].id, param: 'sendReverb', points: [{ step: 3, value: 0.25 }] },
      { track: 'master', param: 'volume', points: [{ step: 480, value: 0.85 }, { step: 512, value: 0 }] },
    ]
    const r = buildProject(printProject(p), p)
    expect(r.diagnostics).toEqual([])
    expect(r.project!.automation).toEqual(p.automation)
  })

  it('explains mistakes', () => {
    const errors = (line: string) => buildProject([{ name: 'song.tac', source: `track Kit drums punchy {\n}\n${line}` }], emptyProject()).diagnostics.map((d) => d.message).join()
    expect(errors('automate Kit volume "1 0, 5.2 0.8"')).toBe('')
    expect(errors('automate Nope volume "1 0"')).toContain('No track named')
    expect(errors('automate Kit cutoff "1 200"')).toContain("can't be automated")
    expect(errors('automate Kit volume "1 7"')).toContain('runs from 0 to 1')
    expect(errors('automate Kit volume "loud"')).toContain('not a point')
  })

  it('opens older files, and drops lanes that no longer fit', () => {
    const p = drone(4, () => []) as Partial<Project>
    delete p.automation
    expect(migrateProject(structuredClone(p)).automation).toEqual([])
    const bad = { ...structuredClone(p), automation: [{ track: 'gone', param: 'volume', points: [] }, { track: 'master', param: 'volume', points: [{ step: 4, value: 9 }] }] }
    expect(migrateProject(bad).automation).toEqual([{ track: 'master', param: 'volume', points: [{ step: 4, value: 1 }] }])
  })
})
