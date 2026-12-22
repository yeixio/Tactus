import { describe, expect, it } from 'vitest'
import { TEMPLATES, blankProject, makeClip, projectFromTemplate } from '../src/model/project'
import { addImported, exportMidi, importMidi } from '../src/model/midifile'
import { compileSong, resolveAll } from '../src/model/sound'
import { renderOffline } from '../src/engine/render'
import { printProject } from '../src/dsl/print'
import { buildProject } from '../src/dsl/build'
import type { Note, Project } from '../src/model/types'

/** Every note each track plays in the arranged song, as "step:pitch:len:velocity". */
function played(p: Project): Record<string, string[]> {
  const total = p.arrangement.reduce((a, b) => a + b.bars * 16, 0)
  return Object.fromEntries(p.tracks.map((t) => {
    const notes: Note[] = []
    let at = 0
    for (const b of p.arrangement) {
      const clip = t.clips.find((c) => c.id === p.scenes.find((s) => s.id === b.scene)?.slots[t.id])
      if (clip) for (let o = 0; o < b.bars * 16; o += clip.length) for (const n of clip.notes) if (n.step < clip.length && o + n.step < b.bars * 16) notes.push({ ...n, step: at + o + n.step })
      at += b.bars * 16
    }
    const drums = t.kind === 'drums'
    const lines = notes.map((n) => {
      const next = Math.min(total, ...notes.filter((x) => x.pitch === n.pitch && x.step > n.step).map((x) => x.step))
      return `${n.step}:${n.pitch}:${drums ? 1 : Math.min(n.len, next - n.step)}:${n.vel.toFixed(2)}`
    })
    return [t.name, [...new Set(lines)].sort()]
  }))
}

const str = (s: string) => [...s].map((c) => c.charCodeAt(0))
const len4 = (n: number) => [(n >> 24) & 255, (n >> 16) & 255, (n >> 8) & 255, n & 255]
const track = (...body: number[]) => [...str('MTrk'), ...len4(body.length + 4), ...body, 0, 0xff, 0x2f, 0]
/** A file with 4 ticks per beat, so one tick is one 16th. */
const file = (format: number, tracks: number[][], division = [0, 4]) => new Uint8Array([...str('MThd'), ...len4(6), 0, format, 0, tracks.length, ...division, ...tracks.flat()])

describe('MIDI round trip', () => {
  for (const tpl of TEMPLATES) {
    it(`${tpl.id} comes back with the same notes, tempo, swing and sections`, () => {
      const p = projectFromTemplate(tpl, { seed: 3 })
      const { project: q, notes } = importMidi(exportMidi(p))
      expect(notes).toEqual([])
      expect(q.name).toBe(p.name)
      expect(q.bpm).toBe(p.bpm)
      expect(q.swing).toBeCloseTo(p.swing, 2)
      expect(q.tracks.map((t) => [t.name, t.kind])).toEqual(p.tracks.map((t) => [t.name, t.kind]))
      expect(q.tracks.filter((t) => t.kind === 'synth').map((t) => t.preset)).toEqual(p.tracks.filter((t) => t.kind === 'synth').map((t) => t.preset))
      expect(played(q)).toEqual(played(p))
      expect(q.scenes.map((s) => s.name)).toEqual(expect.arrayContaining(p.scenes.map((s) => s.name)))
    })
  }

  it('keeps the timing of full swing, and leaves it out on request', () => {
    const p = projectFromTemplate(TEMPLATES[0], { seed: 1 })
    p.swing = 0.5
    expect(importMidi(exportMidi(p)).project.swing).toBe(0.5)
    expect(played(importMidi(exportMidi(p)).project)).toEqual(played(p))
    const straight = importMidi(exportMidi(p, 'song', { swing: false })).project
    expect(straight.swing).toBe(0)
    expect(played(straight)).toEqual(played(p))
  })

  it('gives a song that prints as code, parses back and plays', () => {
    const p = importMidi(exportMidi(projectFromTemplate(TEMPLATES[0], { seed: 3 }))).project
    const built = buildProject(printProject(p), p)
    expect(built.diagnostics.filter((d) => d.severity === 'error')).toEqual([])
    p.arrangement = p.arrangement.slice(0, 2)
    const { tracks, master } = resolveAll(p)
    const [L] = renderOffline({ song: compileSong(p), tracks, master, sampleRate: 22050, samples: [], mode: 'song', tail: 0 })
    expect(L.some((x) => Math.abs(x) > 0.05)).toBe(true)
  })
})

describe('MIDI export', () => {
  it('writes the exact bytes for one drum clip', () => {
    const p = blankProject()
    const drums = p.tracks[0]
    drums.clips[0] = { ...makeClip('Hit', 1), id: drums.clips[0].id, length: 4, notes: [{ step: 0, pitch: 0, len: 1, vel: 1 }] }
    const b = exportMidi(p, { track: drums.id, clip: drums.clips[0].id })
    expect([...b.slice(0, 14)]).toEqual([...str('MThd'), 0, 0, 0, 6, 0, 1, 0, 2, 480 >> 8, 480 & 255])
    // name, kick down on channel 10, up a 16th later, and the end one beat in
    expect([...b.slice(-26)]).toEqual([...len4(22), 0, 0xff, 3, 5, ...str('Drums'), 0, 0x99, 36, 127, 120, 0x89, 36, 64, 0x82, 0x68, 0xff, 0x2f, 0])
  })

  it('loops a scene for the bars asked, with only the tracks it plays', () => {
    const p = projectFromTemplate(TEMPLATES[0], { seed: 1 })
    const scene = p.scenes[0]
    const q = importMidi(exportMidi(p, { scene: scene.id, bars: 6 })).project
    expect(q.tracks.map((t) => t.name)).toEqual(['Drums', 'Chords'])
    expect(q.arrangement.reduce((a, b) => a + b.bars, 0)).toBe(6)
    expect(played(q).Drums).toHaveLength(24)
  })
})

describe('MIDI import', () => {
  it('splits a type 0 file by channel, reads running status, and maps General MIDI drums', () => {
    const { project: p } = importMidi(file(0, [track(
      0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, // 120 BPM
      0, 0x90, 60, 100, 0, 64, 100, // running status
      0, 0x99, 35, 127, 0, 42, 80, 0, 49, 90, 0, 81, 90,
      4, 0x90, 60, 0, 0, 64, 0, // velocity 0 = off
      0, 0x99, 35, 0, 0, 42, 0, 0, 49, 0, 0, 81, 0,
    )]), 'my beat')
    expect(p.name).toBe('my beat')
    expect(p.bpm).toBe(120)
    expect(p.tracks.map((t) => t.kind)).toEqual(['synth', 'drums'])
    expect(p.tracks[0].clips[0].notes).toEqual([{ step: 0, pitch: 60, len: 4, vel: 0.79 }, { step: 0, pitch: 64, len: 4, vel: 0.79 }])
    expect(p.tracks[1].clips[0].notes.map((n) => n.pitch)).toEqual([0, 3, 4, 7])
    expect(p.arrangement).toEqual([{ scene: p.scenes[0].id, bars: 1 }])
  })

  it('snaps loose timing to the grid and says when notes moved a long way', () => {
    // 96 ticks per beat: a 16th is 24 ticks, an 8th triplet 32
    const hit = (delta: number, pitch: number) => [delta, 0x90, pitch, 100, 10, 0x80, pitch, 0]
    const loose = importMidi(file(0, [track(...hit(2, 60), ...hit(10, 62), ...hit(16, 64))], [0, 96]))
    expect(loose.project.tracks[0].clips[0].notes.map((n) => n.step)).toEqual([0, 1, 2])
    expect(loose.notes).toEqual([])
    const triplets = importMidi(file(0, [track(...hit(0, 60), ...hit(22, 62), ...hit(22, 64))], [0, 96]))
    expect(triplets.project.swing).toBe(0)
    expect(triplets.notes.join()).toContain('2 of 3 notes')
  })

  it('says so when the file has another time signature or changes tempo', () => {
    const r = importMidi(file(1, [
      track(0, 0xff, 0x58, 4, 3, 2, 24, 8, 0, 0xff, 0x51, 3, 0x07, 0xa1, 0x20, 4, 0xff, 0x51, 3, 0x0f, 0x42, 0x40),
      track(0, 0xff, 3, 5, ...str('Piano'), 0, 0x90, 60, 100, 40, 0x80, 60, 0),
    ]))
    expect(r.project.bpm).toBe(60) // the tempo that lasts longest
    expect(r.project.tracks[0]).toMatchObject({ name: 'Piano', preset: 'grand-piano' })
    expect(r.notes.join()).toContain('3/4')
    expect(r.notes.join()).toContain('tempo changes')
  })

  it('refuses files it cannot read, and survives one that is cut short', () => {
    expect(() => importMidi(new Uint8Array([1, 2, 3]))).toThrow('not a MIDI file')
    expect(() => importMidi(file(0, [track()]))).toThrow('no notes')
    expect(() => importMidi(file(2, [track()]))).toThrow('type 2')
    const whole = exportMidi(projectFromTemplate(TEMPLATES[0], { seed: 1 }))
    for (let n = 0; n < whole.length; n += 97) {
      try { importMidi(whole.slice(0, n)) } catch (e) { expect((e as Error).message).toMatch(/MIDI file/) }
    }
  })

  it('adds to a song without touching what is there', () => {
    const p = projectFromTemplate(TEMPLATES[0], { seed: 1 })
    const before = structuredClone(p)
    const midi = importMidi(exportMidi(projectFromTemplate(TEMPLATES[2], { seed: 1 })))
    const ids = addImported(p, midi)
    expect(ids).toHaveLength(4)
    expect(p.bpm).toBe(before.bpm)
    expect(p.tracks.slice(0, 4)).toEqual(before.tracks)
    expect(new Set(p.tracks.map((t) => t.name)).size).toBe(p.tracks.length)
    expect(new Set(p.scenes.map((s) => s.name)).size).toBe(p.scenes.length)
    expect(p.arrangement.slice(0, before.arrangement.length)).toEqual(before.arrangement)
    expect(p.arrangement.length).toBe(before.arrangement.length + midi.project.arrangement.length)
    for (const s of p.scenes) expect(Object.keys(s.slots).sort()).toEqual(p.tracks.map((t) => t.id).sort())
  })
})
