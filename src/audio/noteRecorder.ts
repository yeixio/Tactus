// Records what you play (pads, keys, MIDI) into the clip that is playing on that track.
// The engine reports when each note landed on its own clock, so timing doesn't depend on the UI.
import type { PlayedInput } from '../engine/protocol'
import { addClip } from '../ui/actions'
import { nearestStep, placeNote, playedLength } from '../model/played'
import { useApp, useEngine } from '../state/store'
import { audio } from './bridge'

interface HeldNote { track: string; clip: string; local: number; at: number; step: number; pitch: number; vel: number }
interface Pending { track: string; clip: string; local: number; at: number; pitch: number; vel: number; len: number }

const held = new Map<string, HeldNote>()
/** Finished notes waiting for the playhead to pass them, so the engine never plays them a second time. */
let pending: Pending[] = []
let active = false
let sawPlaying = false
let starting = false
let projectId = ''
/** Store revision after our last write: while it is unchanged, the take stays one undo step. */
let ownRevision = -1
let taken = 0
let onDone: ((notes: number) => void) | null = null

/** Called with the number of notes when a take ends. */
export function onNotesRecorded(fn: ((notes: number) => void) | null) { onDone = fn }

export async function startNoteRecording() {
  if (active || starting) return
  const st = useApp.getState()
  const track = st.project.tracks.find((t) => t.id === st.selectedTrack) ?? st.project.tracks[0]
  if (!track) { st.tip({ id: `rec-no-track-${Date.now()}`, text: 'Add a track first, then record what you play into it.' }); return }
  starting = true
  try { await audio.ensure() } finally { starting = false }
  if (!audio.node) return
  const clip = track.clips.find((c) => c.id === st.selectedClip)?.id ?? track.clips[0]?.id ?? addClip(track.id)
  if (!clip) return
  if (useApp.getState().selectedTrack !== track.id || useApp.getState().selectedClip !== clip) useApp.getState().select(track.id, clip)
  const status = useEngine.getState().status
  active = true
  sawPlaying = !!status?.playing
  projectId = st.project.id
  ownRevision = -1
  taken = 0
  held.clear()
  pending = []
  useEngine.setState({ recordingNotes: true })
  audio.send({ type: 'capture', on: true })
  audio.send({ type: 'click', on: useEngine.getState().click })
  if (!status?.playing) {
    audio.launchClip(track.id, clip, 'now')
    audio.play('live', 0, 1)
  } else if (status.playingClips[track.id] !== clip) audio.launchClip(track.id, clip, 'bar')
}

export function stopNoteRecording() {
  if (!active) return
  const status = useEngine.getState().status
  for (const h of held.values()) finish(h, playedLength((status?.step ?? h.at) - h.at))
  held.clear()
  active = false
  audio.send({ type: 'capture', on: false })
  audio.send({ type: 'click', on: false })
  useEngine.setState({ recordingNotes: false })
  flush(status?.playing ? status.step : Infinity)
  if (!pending.length) done()
}

export const toggleNoteRecording = () => { if (active) stopNoteRecording(); else void startNoteRecording() }

export function setClick(on: boolean) {
  useEngine.setState({ click: on })
  if (active) audio.send({ type: 'click', on })
}

function done() {
  onDone?.(taken)
  taken = 0
}

/** A note was played or released. Positions are in 16ths on the engine's clock. */
export function receiveInput(m: PlayedInput, latencySeconds: number) {
  if (!active) return
  const key = `${m.track}:${m.pitch}`
  const was = held.get(key)
  if (was) { held.delete(key); finish(was, playedLength(m.step - was.at)) }
  if (!m.on) return
  const p = useApp.getState().project
  const track = p.tracks.find((t) => t.id === m.track)
  if (!track) return
  // people play along with what they hear, which left the engine a moment ago
  const heard = m.step - (latencySeconds * p.bpm * 4) / 60
  const step = nearestStep(heard, p.swing)
  // a note just ahead of a clip change belongs to the clip about to start
  const upcoming = m.nextStart !== null && step >= m.nextStart
  const clipId = upcoming ? m.next : m.clip
  const start = upcoming ? m.nextStart! : m.clipStart
  const clip = track.clips.find((c) => c.id === clipId)
  if (!clip || step < start) return // nothing playing here, or still counting in
  const h: HeldNote = { track: track.id, clip: clip.id, local: (step - start) % clip.length, at: m.step, step, pitch: m.pitch, vel: Math.round(m.vel * 100) / 100 }
  if (track.kind === 'drums') finish(h, 1)
  else held.set(key, h)
}

function finish(h: HeldNote, len: number) {
  pending.push({ track: h.track, clip: h.clip, local: h.local, at: h.step, pitch: h.pitch, vel: h.vel, len })
}

/** Write the notes the playhead has passed into their clips. */
function flush(now: number) {
  // the engine schedules a step as it reaches it, so half a step later is safe
  const ready = pending.filter((n) => n.at + 0.5 < now)
  if (!ready.length) return
  pending = pending.filter((n) => n.at + 0.5 >= now)
  const st = useApp.getState()
  if (st.project.id !== projectId) return
  st.update((d) => {
    for (const n of ready) {
      const c = d.tracks.find((t) => t.id === n.track)?.clips.find((x) => x.id === n.clip)
      if (!c || n.local >= c.length) continue
      c.notes = placeNote(c.notes, { step: n.local, pitch: n.pitch, len: n.len, vel: n.vel }, c.length)
      delete c.gen
      taken++
    }
  }, { history: st.revision !== ownRevision })
  ownRevision = useApp.getState().revision
}

useEngine.subscribe((s, prev) => {
  if (s.status === prev.status || !s.status) return
  if (!active && !pending.length) return
  if (s.status.playing) {
    sawPlaying = true
    flush(s.status.step)
    if (!active && !pending.length) done()
  } else if (active) {
    // Stop ends the take. Ignore the status sent just before playback began.
    if (sawPlaying) stopNoteRecording()
  } else { flush(Infinity); done() }
})

useApp.subscribe((s, prev) => {
  if (!active) return
  if (s.project.id !== projectId) { pending = []; held.clear(); stopNoteRecording(); return }
  // moving to a track with nothing playing starts its selected clip, so there is somewhere to record
  if (s.selectedTrack !== prev.selectedTrack && s.selectedTrack && s.selectedClip) {
    const st = useEngine.getState().status
    if (st?.playing && !st.playingClips[s.selectedTrack] && !st.queued[s.selectedTrack]) audio.launchClip(s.selectedTrack, s.selectedClip, 'bar')
  }
})

audio.onInput = receiveInput
