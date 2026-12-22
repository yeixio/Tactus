// Turning notes played by hand into clip notes. Pure functions: no UI, no audio.
import type { Note } from './types'

/** The 16th nearest to a played position, given that swing sounds every odd 16th late. */
export function nearestStep(pos: number, swing: number): number {
  const base = Math.floor(pos)
  let best = base
  let dist = Infinity
  for (let k = base - 1; k <= base + 1; k++) {
    const d = Math.abs(pos - (k + (k & 1 ? swing : 0)))
    if (d < dist) { dist = d; best = k }
  }
  return best
}

/** Note length in whole 16ths for a key held this long. */
export const playedLength = (steps: number) => Math.max(1, Math.round(steps))

/**
 * Add a played note to a clip. Playing the same note on the same step replaces it, and notes of
 * the same pitch never overlap: a sounding note ends where the next one starts.
 */
export function placeNote(notes: readonly Note[], add: Note, clipLength: number): Note[] {
  let end = Math.min(clipLength, add.step + add.len)
  const out: Note[] = []
  for (const n of notes) {
    if (n.pitch !== add.pitch) { out.push(n); continue }
    if (n.step === add.step) continue
    if (n.step > add.step && n.step < end) end = n.step
    out.push(n.step < add.step && n.step + n.len > add.step ? { ...n, len: add.step - n.step } : n)
  }
  out.push({ ...add, len: Math.max(1, end - add.step) })
  return out.sort((a, b) => a.step - b.step || a.pitch - b.pitch)
}
