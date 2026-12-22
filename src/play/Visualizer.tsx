// Draws what is playing: one lane per track, showing the notes of its current clip and a playhead.
import { useEffect, useRef } from 'react'
import type { Clip, Project, Track } from '../model/types'
import { useEngine } from '../state/store'

/** The clip each track shows: what is playing now, or the song's fullest scene while it is stopped. */
function idleClips(p: Project): Record<string, string | null> {
  const count = (s: Project['scenes'][number]) => Object.values(s.slots).filter(Boolean).length
  return [...p.scenes].sort((a, b) => count(b) - count(a))[0]?.slots ?? {}
}

export function Visualizer({ project: p }: { project: Project }) {
  const ref = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = ref.current!
    const g = canvas.getContext('2d')!
    const idle = idleClips(p)
    let seen = useEngine.getState().status
    let seenAt = performance.now()
    let frame = 0
    let dirty = true

    const clipOf = (t: Track, id: string | null | undefined): Clip | undefined => (id ? t.clips.find((c) => c.id === id) : undefined)

    const draw = () => {
      frame = requestAnimationFrame(draw)
      const st = seen
      if (!st?.playing && !dirty) return
      dirty = false
      const dpr = Math.min(3, window.devicePixelRatio || 1)
      const w = canvas.clientWidth, h = canvas.clientHeight
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr) }
      g.setTransform(dpr, 0, 0, dpr, 0, 0)
      g.clearRect(0, 0, w, h)
      const lanes = p.tracks
      if (!lanes.length) return
      const gap = 6
      const lh = (h - gap * (lanes.length - 1)) / lanes.length
      const label = w > 520 ? 92 : 0
      // the engine reports about 30 times a second: fill in the time between reports
      const step = st?.playing ? st.step + Math.min(0.1, (performance.now() - seenAt) / 1000) * (p.bpm / 60) * 4 : 0
      lanes.forEach((t, i) => {
        const y = i * (lh + gap)
        const c = clipOf(t, st?.playing ? st.playingClips[t.id] : idle[t.id])
        g.globalAlpha = 1
        g.fillStyle = '#1b1c21'
        g.beginPath(); g.roundRect(label, y, w - label, lh, 6); g.fill()
        if (label) {
          g.fillStyle = c ? '#ecebe6' : '#8d919b'
          g.font = '600 12px Inter, system-ui, sans-serif'
          g.textBaseline = 'middle'
          g.fillText(t.name.length > 13 ? `${t.name.slice(0, 12)}…` : t.name, 0, y + lh / 2)
        }
        if (!c?.notes.length) return
        const pos = st?.playing ? (((step - (st.clipStart[t.id] ?? 0)) % c.length) + c.length) % c.length : -1
        const x0 = label + 6, sx = (w - label - 12) / c.length
        let lo = Infinity, hi = -Infinity
        for (const n of c.notes) { lo = Math.min(lo, n.pitch); hi = Math.max(hi, n.pitch) }
        const pad = Math.min(6, lh * 0.15)
        const row = (lh - pad * 2) / (hi - lo + 1)
        const nh = Math.max(2, Math.min(row - 1, 12))
        g.fillStyle = t.color
        for (const n of c.notes) {
          const len = t.kind === 'drums' ? 0.8 : n.len
          const on = pos >= n.step && pos < n.step + Math.max(1, len)
          g.globalAlpha = on ? 1 : 0.3 + n.vel * 0.25
          const ny = y + pad + (hi - n.pitch) * row + (row - nh) / 2
          g.beginPath()
          g.roundRect(x0 + n.step * sx, ny - (on ? 1 : 0), Math.max(2, Math.min(len, c.length - n.step) * sx - 1), nh + (on ? 2 : 0), Math.min(3, nh / 2))
          g.fill()
        }
        if (pos >= 0) {
          g.globalAlpha = 0.8
          g.fillStyle = '#ecebe6'
          g.fillRect(x0 + pos * sx, y + 3, 1.5, lh - 6)
        }
      })
      g.globalAlpha = 1
    }
    const unsub = useEngine.subscribe((s) => {
      if (s.status === seen) return
      seen = s.status
      seenAt = performance.now()
      dirty = true
    })
    const resize = new ResizeObserver(() => { dirty = true })
    resize.observe(canvas)
    frame = requestAnimationFrame(draw)
    return () => { cancelAnimationFrame(frame); unsub(); resize.disconnect() }
  }, [p])
  return <canvas ref={ref} className="p-viz" style={{ ['--lanes' as string]: Math.min(10, Math.max(1, p.tracks.length)) }} role="img" aria-label={`Notes of ${p.tracks.map((t) => t.name).join(', ')}`} />
}
