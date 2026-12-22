// Import a .mid file: pick or drop it, see what is in it, then open it as a new song or add it to this one.
import { useEffect } from 'react'
import { create } from 'zustand'
import { useApp } from '../state/store'
import { audio } from '../audio/bridge'
import { addImported, importMidi, type MidiImport } from '../model/midifile'

const useImport = create<{ file: string; midi: MidiImport | null; error: string | null }>(() => ({ file: '', midi: null, error: null }))
const close = () => useImport.setState({ midi: null, error: null })

const isMidi = (f: File) => /\.midi?$/i.test(f.name) || /^audio\/(x-)?midi?$/.test(f.type)

async function read(f: File) {
  try {
    const midi = importMidi(await f.arrayBuffer(), f.name.replace(/\.midi?$/i, ''))
    useImport.setState({ file: f.name, midi, error: null })
  } catch (e) {
    useImport.setState({ file: f.name, midi: null, error: (e as Error).message })
  }
}

export function pickMidi() {
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.mid,.midi,audio/midi'
  input.onchange = () => { const f = input.files?.[0]; if (f) read(f) }
  input.click()
}

function openAsNew(midi: MidiImport) {
  audio.stop()
  const st = useApp.getState()
  st.setProject(midi.project, { path: null, keepHistory: true })
  st.setWorkspace('studio')
}

function addToSong(midi: MidiImport) {
  const st = useApp.getState()
  let ids: string[] = []
  st.update((d) => { ids = addImported(d, midi) })
  st.select(ids[0] ?? null)
  st.setWorkspace('studio')
}

export function MidiImportDialog() {
  const { file, midi, error } = useImport()
  const song = useApp((s) => s.project)

  useEffect(() => {
    const over = (e: DragEvent) => { if (e.dataTransfer?.types.includes('Files')) e.preventDefault() }
    // before anything else sees the drop, so a MIDI file never lands on a drum pad or in the code editor
    const take = (e: DragEvent) => {
      const f = [...(e.dataTransfer?.files ?? [])].find(isMidi)
      if (!f) return
      e.preventDefault()
      e.stopPropagation()
      ;(e.target as Element).closest?.('.drop')?.classList.remove('drop')
      read(f)
    }
    // never let the window navigate to some other dropped file
    const drop = (e: DragEvent) => { if (e.dataTransfer?.files.length) e.preventDefault() }
    window.addEventListener('dragover', over)
    window.addEventListener('drop', take, true)
    window.addEventListener('drop', drop)
    return () => { window.removeEventListener('dragover', over); window.removeEventListener('drop', take, true); window.removeEventListener('drop', drop) }
  }, [])

  if (!midi && !error) return null
  const p = midi?.project
  const tempoDiffers = !!p && p.bpm !== song.bpm
  return (
    <div className="modal-back" onClick={close}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>Import MIDI</h3>
        {error && <div className="banner bad">{file}: {error}</div>}
        {midi && p && (
          <>
            <div><b>{p.name}</b> <span className="muted">{midi.bars} bar{midi.bars === 1 ? '' : 's'} · {p.bpm} BPM</span></div>
            <div className="midi-tracks">
              {p.tracks.map((t) => <div key={t.id}><span className="swatch" style={{ background: t.color }} /> {t.name} <span className="muted small">{t.kind === 'drums' ? `${t.preset} kit` : t.preset}</span></div>)}
            </div>
            {midi.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
            {song.tracks.length > 0 && <p className="muted small">Adding it to {song.name} makes new tracks and scenes{p.arrangement.length > 1 ? ' and puts its sections at the end of the timeline' : ''}{tempoDiffers ? `, played at this song's ${song.bpm} BPM` : ''}. Undo takes either choice back.</p>}
          </>
        )}
        <div className="row end">
          <button className="ghost" onClick={close}>{midi ? 'Cancel' : 'Close'}</button>
          {midi && song.tracks.length > 0 && <button onClick={() => { addToSong(midi); close() }}>Add to this song</button>}
          {midi && <button className="primary" onClick={() => { openAsNew(midi); close() }}>Open as a new song</button>}
        </div>
      </div>
    </div>
  )
}
