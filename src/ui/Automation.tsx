// Automation in the interface: lanes under the timeline's tracks, the button that arms
// knob recording, and the live value that automated knobs show while the song plays.
import { useRef, useState } from 'react'
import { useApp, useEngine } from '../state/store'
import { autoDef, automatable, baseValue, findLane, fromUnit, laneValue, toUnit, type AutoParamDef } from '../model/automation'
import { songBars } from '../model/project'
import type { AutoParam, AutomationLane, AutomationPoint, Project, Track } from '../model/types'
import { Icon } from './controls'
import * as A from './actions'

const LANE_H = 56
const PAD = 6 // room above and below the curve, so points at the limits stay easy to grab

function showValue(d: AutoParamDef, v: number): string {
  if (d.log) return v >= 1000 ? `${(v / 1000).toFixed(1)} kHz` : `${Math.round(v)} Hz`
  if (d.param === 'tone') return Math.abs(v) < 0.02 ? 'Off' : v < 0 ? `LP ${Math.round(-v * 100)}` : `HP ${Math.round(v * 100)}`
  if (d.param === 'pan') return Math.abs(v) < 0.02 ? 'C' : v < 0 ? `L${Math.round(-v * 100)}` : `R${Math.round(v * 100)}`
  return `${Math.round(v * 100)}%`
}

/** Arms automation recording: knob and fader moves are written into the song while it plays. */
export function AutomationButton() {
  const on = useApp((s) => s.recordAutomation)
  return (
    <button className={`tbtn auto ${on ? 'on' : ''}`} aria-pressed={on}
      title={on ? 'Stop writing knob moves into the song' : 'Record automation: write knob and fader moves into the song while it plays'}
      onClick={() => {
        useApp.setState({ recordAutomation: !on })
        if (!on) useApp.getState().tip({ id: 'record-automation', text: 'Play the arranged song and move a filter, volume or other mix knob. Your moves are saved as automation lanes in the Timeline.' })
      }}><Icon name="automation" /></button>
  )
}

/** Picks a parameter to automate on a track, or on the master. */
export function AddLane({ track }: { track: Track | null }) {
  const owner = track?.id ?? 'master'
  const lanes = useApp((s) => s.project.automation)
  const free = automatable(track).filter((d) => !lanes.some((l) => l.track === owner && l.param === d.param))
  if (!free.length) return null
  return (
    <select className="tl-auto-add" value="" title="Add an automation lane" aria-label={`Automate ${track?.name ?? 'master'}`}
      onClick={(e) => e.stopPropagation()} onChange={(e) => A.addLane(owner, e.target.value as AutoParam)}>
      <option value="">Automate…</option>
      {free.map((d) => <option key={d.param} value={d.param}>{d.label}</option>)}
    </select>
  )
}

/** The automation lanes of one track (or the master), drawn on the timeline's bar grid. */
export function LaneRows({ project, track, barW }: { project: Project; track: Track | null; barW: number }) {
  const owner = track?.id ?? 'master'
  return (
    <>
      {automatable(track).map((d) => {
        const lane = findLane(project, owner, d.param)
        return lane && <LaneRow key={d.param} project={project} lane={lane} def={d} color={track?.color ?? 'var(--accent)'} barW={barW} />
      })}
    </>
  )
}

function LaneRow({ project, lane, def: d, color, barW }: { project: Project; lane: AutomationLane; def: AutoParamDef; color: string; barW: number }) {
  const steps = Math.max(1, songBars(project)) * 16
  const width = (steps / 16) * barW
  const px = barW / 16
  const svg = useRef<SVGSVGElement>(null)
  const drag = useRef<{ index: number; key: string } | null>(null)
  const [hot, setHot] = useState<number | null>(null)
  const pts = lane.points
  const y = (v: number) => PAD + (1 - toUnit(d, v)) * (LANE_H - 2 * PAD)
  const rest = baseValue(project, lane.track, lane.param)

  const at = (e: React.PointerEvent): AutomationPoint => {
    const r = svg.current!.getBoundingClientRect()
    const snap = e.shiftKey ? 1 : 4
    const step = Math.round((e.clientX - r.left) / px / snap) * snap
    const value = fromUnit(d, 1 - (e.clientY - r.top - PAD) / (LANE_H - 2 * PAD))
    return { step: Math.min(steps, Math.max(0, step)), value: !d.log && Math.abs(value) < 0.02 ? 0 : value }
  }
  const write = (points: AutomationPoint[], key?: string) => A.setLane(lane.track, lane.param, points, key)

  const onDown = (e: React.PointerEvent) => {
    const hit = (e.target as Element).getAttribute('data-point')
    if (e.button === 2) { if (hit !== null) { write(pts.filter((_, i) => i !== Number(hit))); setHot(null) } return }
    if (e.button !== 0) return
    e.preventDefault()
    svg.current!.setPointerCapture(e.pointerId)
    const key = `lane:${lane.track}:${lane.param}:${Date.now()}`
    let index = Number(hit)
    if (hit === null) {
      const p = at(e)
      index = pts.filter((x) => x.step <= p.step).length
      write([...pts.slice(0, index), p, ...pts.slice(index)], key)
    }
    drag.current = { index, key }
    setHot(index)
  }
  const onMove = (e: React.PointerEvent) => {
    const g = drag.current
    if (!g || !pts[g.index]) return
    const p = at(e)
    // a point stays between its neighbours
    const lo = pts[g.index - 1]?.step ?? 0, hi = pts[g.index + 1]?.step ?? steps
    const step = Math.min(Math.max(lo, hi), Math.max(lo, p.step))
    write(pts.map((x, i) => (i === g.index ? { step, value: p.value } : x)), g.key)
  }
  const end = () => { drag.current = null; setHot(null) }

  const line = pts.length ? curve(pts, d, steps, px, y) : `M0,${y(rest)} H${width}`
  const shown = hot !== null ? pts[hot] : undefined
  return (
    <div className="tl-row tl-lane" style={{ height: LANE_H, ['--tc' as string]: color }}>
      <div className="tl-label">
        <span className="tl-lane-name">{d.label}</span>
        <span className="muted small mono">{shown ? showValue(d, shown.value) : <LaneNow lane={lane} def={d} rest={rest} />}</span>
        <div className="grow" />
        <button className="ghost tiny" title={`Remove ${d.label} automation`} onClick={() => A.removeLane(lane.track, lane.param)}><Icon name="x" size={10} /></button>
      </div>
      <svg ref={svg} className="tl-lane-svg" width={width} height={LANE_H} role="img" aria-label={`${d.label} automation`}
        onPointerDown={onDown} onPointerMove={onMove} onPointerUp={end} onPointerCancel={end} onContextMenu={(e) => e.preventDefault()}>
        <title>Click to add a point, drag to move it, right-click to delete it. Hold Shift for fine timing.</title>
        {Array.from({ length: steps / 16 }, (_, b) => <line key={b} x1={(b + 1) * barW - 0.5} x2={(b + 1) * barW - 0.5} y1={0} y2={LANE_H} className={(b + 1) % 4 ? 'bar' : 'bar four'} />)}
        {d.min < 0 && <line x1={0} x2={width} y1={y(0)} y2={y(0)} className="zero" />}
        {pts.length > 0 && <path d={`${line} V${LANE_H} H0 Z`} className="fill" />}
        <path d={line} className={`curve ${pts.length ? '' : 'empty'}`} />
        {pts.map((p, i) => p.step <= steps && (
          <g key={i}>
            <circle cx={p.step * px} cy={y(p.value)} r={i === hot ? 5 : 3.5} className="dot" />
            <circle cx={p.step * px} cy={y(p.value)} r={8} className="grab" data-point={i} />
          </g>
        ))}
      </svg>
    </div>
  )
}

/** The path of a lane from the start to the end of the song. All ramps are straight on the lane's own scale. */
function curve(pts: AutomationPoint[], d: AutoParamDef, steps: number, px: number, y: (v: number) => number) {
  const inside = pts.filter((p) => p.step <= steps)
  const parts = [`M0,${y(laneValue(pts, 0, d.log, 'before'))}`, ...inside.map((p) => `L${p.step * px},${y(p.value)}`)]
  parts.push(`L${steps * px},${y(laneValue(pts, steps, d.log))}`)
  return parts.join(' ')
}

function LaneNow({ lane, def, rest }: { lane: AutomationLane; def: AutoParamDef; rest: number }) {
  const bars = useApp((s) => songBars(s.project))
  const text = useEngine((s) => {
    const st = s.status
    if (!lane.points.length) return showValue(def, rest)
    return st?.playing && st.mode === 'song' && bars ? showValue(def, laneValue(lane.points, st.step % (bars * 16), def.log)) : ''
  })
  return <>{text}</>
}

/** The lane behind a control, named by its MIDI-learn target ("mix:<track>:<param>" or "master:volume"). */
function laneFor(p: Project, target: string | undefined): AutomationLane | undefined {
  if (!target || !p.automation.length) return undefined
  const [kind, a, b] = target.split(':')
  const lane = kind === 'mix' ? findLane(p, a, b as AutoParam) : kind === 'master' ? findLane(p, 'master', a as AutoParam) : undefined
  return lane?.points.length ? lane : undefined
}

/** Called when a control is grabbed: explains why an automated one doesn't change the sound. */
export function explainAutomated(value: number | null) {
  const st = useApp.getState()
  if (value !== null && !st.recordAutomation) st.tip({ id: 'automated-control', text: 'This control follows its automation while the song plays. Turn on Record automation, next to the transport, to write over it, or edit the lane in the Timeline.' })
}

/** Whether a control is automated, and its value at the playhead while the song plays (otherwise null). */
export function useAutomated(target: string | undefined): { automated: boolean; value: number | null } {
  const lane = useApp((s) => laneFor(s.project, target))
  const steps = useApp((s) => (lane ? songBars(s.project) * 16 : 0))
  const value = useEngine((s) => {
    const st = s.status
    if (!lane || !steps || !st?.playing || st.mode !== 'song') return null
    return laneValue(lane.points, st.step % steps, autoDef(lane.track, lane.param)?.log)
  })
  return { automated: !!lane, value }
}
