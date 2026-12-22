// Light syntax coloring for read-only code, without loading the full editor.
import type { ReactNode } from 'react'

const TOKENS = /(\/\/.*)|("[^"\n]*")|(-?\b\d+(?:\.\d+)?\b)|\b(track|clip|scene|arrange|automate|tempo|key|swing|master|pad|guardrails|bars?|beats|steps|mute|solo)\b|\b(synth|drums)\b(?!\()|\b([a-z]+)(?=\()/g
const CLASSES = ['c', 's', 'n', 'k', 't', 'f']

export function highlight(source: string): ReactNode[] {
  const out: ReactNode[] = []
  let at = 0
  for (const m of source.matchAll(TOKENS)) {
    if (m.index > at) out.push(source.slice(at, m.index))
    out.push(<span key={m.index} className={`tok-${CLASSES[m.slice(1).findIndex((x) => x !== undefined)]}`}>{m[0]}</span>)
    at = m.index + m[0].length
  }
  out.push(source.slice(at))
  return out
}
