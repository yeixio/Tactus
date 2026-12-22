import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nearestStep, placeNote, playedLength } from '../src/model/played'
import { Engine } from '../src/engine/core/engine'
import { blankProject } from '../src/model/project'
import { compileSong, resolveAll } from '../src/model/sound'
import type { FromEngine, PlayedInput, ToEngine } from '../src/engine/protocol'
import type { Project } from '../src/model/types'

vi.mock('../src/engine/worklet.ts?worker&url', () => ({ default: '' }))
const { audio } = await import('../src/audio/bridge')
const { startNoteRecording, stopNoteRecording, onNotesRecorded } = await import('../src/audio/noteRecorder')
const { useApp, useEngine } = await import('../src/state/store')

describe('placing played notes', () => {
  it('snaps to the nearest 16th, early or late', () => {
    expect(nearestStep(3.8, 0)).toBe(4)
    expect(nearestStep(4.3, 0)).toBe(4)
    expect(nearestStep(-0.3, 0)).toBe(0)
  })
  it('follows the swing: odd 16ths sound late, so late hits still belong to them', () => {
    expect(nearestStep(1.6, 0)).toBe(2)
    expect(nearestStep(1.6, 0.4)).toBe(1)
  })
  it('gives every note a length', () => {
    expect(playedLength(0.1)).toBe(1)
    expect(playedLength(3.6)).toBe(4)
  })
  it('replaces the same note, trims overlaps of the same pitch, and stays inside the clip', () => {
    const base = [{ step: 0, pitch: 60, len: 8, vel: 0.8 }, { step: 0, pitch: 64, len: 8, vel: 0.8 }]
    const out = placeNote(base, { step: 4, pitch: 60, len: 99, vel: 0.5 }, 16)
    expect(out).toEqual([{ step: 0, pitch: 60, len: 4, vel: 0.8 }, { step: 0, pitch: 64, len: 8, vel: 0.8 }, { step: 4, pitch: 60, len: 12, vel: 0.5 }])
    expect(placeNote(out, { step: 4, pitch: 60, len: 2, vel: 1 }, 16).filter((n) => n.step === 4)).toEqual([{ step: 4, pitch: 60, len: 2, vel: 1 }])
  })
})

const SR = 48000

describe('recording what you play', () => {
  let engine: Engine
  let project: Project
  let triggers: { track: string; pitch: number; step: number }[]
  const status = () => useEngine.setState({ status: engine.status(0) })
  /** Run the real engine until a transport position, reporting status like the audio thread does. */
  const runTo = (step: number) => {
    const L = new Float32Array(128), R = new Float32Array(128)
    let k = 0
    while (engine.stepPos < step) { engine.process(L, R, 128); if (++k % 12 === 0) status() }
    status()
  }
  const synth = () => useApp.getState().project.tracks.find((t) => t.kind === 'synth')!
  const drums = () => useApp.getState().project.tracks.find((t) => t.kind === 'drums')!

  beforeEach(() => {
    stopNoteRecording()
    onNotesRecorded(null)
    project = structuredClone(blankProject())
    project.bpm = 120
    for (const t of project.tracks) t.clips = [{ id: `${t.id}-c`, name: 'Clip 1', length: 16, notes: [] }]
    engine = new Engine(SR, (m: FromEngine) => { if (m.type === 'input') audio.onInput!(m as PlayedInput, 0) }, 128)
    audio.ensure = async () => {}
    audio.node = {} as AudioWorkletNode
    audio.send = (m: ToEngine) => engine.handle(m)
    useApp.getState().setProject(project)
    const { tracks, master } = resolveAll(project)
    engine.handle({ type: 'params', tracks, master })
    engine.handle({ type: 'song', song: compileSong(project), at: 'now' })
    triggers = []
    const real = engine.trigger.bind(engine)
    engine.trigger = (ti, pitch, vel, len, delay) => { if (len >= 0) triggers.push({ track: engine.tracks[ti].id, pitch, step: engine.stepPos }); real(ti, pitch, vel, len, delay) }
    audio.lastProject = useApp.getState().project
    // deliver edits at once, without waiting for an animation frame
    globalThis.requestAnimationFrame = ((f: () => void) => { f(); return 0 }) as never
    status()
  })

  it('counts in a bar, then writes held notes with their step and length', async () => {
    useApp.getState().select(synth().id)
    await startNoteRecording()
    await Promise.resolve(); await Promise.resolve()
    expect(engine.stepPos).toBe(-16)
    runTo(-8)
    audio.noteOn(synth().id, 50, 0.7) // during the count-in: heard, not recorded
    audio.noteOff(synth().id, 50)
    runTo(-0.2)
    audio.noteOn(synth().id, 60, 0.7) // a touch early for the downbeat
    runTo(3.9)
    audio.noteOff(synth().id, 60)
    runTo(8.2)
    audio.noteOn(synth().id, 64, 0.5)
    runTo(10.1)
    audio.noteOff(synth().id, 64)
    runTo(12)
    expect(synth().clips[0].notes).toEqual([{ step: 0, pitch: 60, len: 4, vel: 0.7 }, { step: 8, pitch: 64, len: 2, vel: 0.5 }])
  })

  it('does not play an early hit twice, and loops it from the next pass', async () => {
    useApp.getState().select(drums().id)
    await startNoteRecording()
    await Promise.resolve(); await Promise.resolve()
    runTo(3.7)
    audio.noteOn(drums().id, 1, 0.9)
    runTo(15)
    expect(triggers.filter((t) => t.pitch === 1)).toHaveLength(0)
    expect(drums().clips[0].notes).toEqual([{ step: 4, pitch: 1, len: 1, vel: 0.9 }])
    runTo(24)
    expect(triggers.filter((t) => t.pitch === 1)).toHaveLength(1)
  })

  it('overdubs across passes, and one undo removes the whole take', async () => {
    useApp.getState().select(drums().id)
    let count = 0
    onNotesRecorded((n) => { count = n })
    await startNoteRecording()
    await Promise.resolve(); await Promise.resolve()
    for (const [at, pad] of [[0, 0], [8, 0], [20, 1], [28, 1]]) { runTo(at + 0.05); audio.noteOn(drums().id, pad, 0.8) }
    runTo(30)
    stopNoteRecording()
    expect(count).toBe(4)
    expect(drums().clips[0].notes.map((n) => [n.step, n.pitch])).toEqual([[0, 0], [4, 1], [8, 0], [12, 1]])
    expect(useApp.getState().past).toHaveLength(1)
    useApp.getState().undo()
    expect(drums().clips[0].notes).toEqual([])
  })

  it('keeps a note that is still held when playback stops, and ends the take', async () => {
    useApp.getState().select(synth().id)
    await startNoteRecording()
    await Promise.resolve(); await Promise.resolve()
    runTo(4)
    audio.noteOn(synth().id, 67, 0.8)
    runTo(7)
    audio.stop()
    status()
    expect(useEngine.getState().recordingNotes).toBe(false)
    expect(synth().clips[0].notes).toEqual([{ step: 4, pitch: 67, len: 3, vel: 0.8 }])
  })

  it('sounds the click but keeps it out of the recorded performance', async () => {
    engine.handle({ type: 'click', on: true })
    engine.handle({ type: 'record', on: true })
    engine.handle({ type: 'play', mode: 'live' })
    for (const t of engine.tracks) t.playing = null
    const L = new Float32Array(4800), R = new Float32Array(4800)
    engine.process(L, R, 4800)
    expect(Math.max(...L)).toBeGreaterThan(0.1)
    expect(Math.max(...engine.recChunks.flatMap((c) => [...c[0]]))).toBeLessThan(0.001)
  })
})
