// The web player: loads one song from the page address and plays it with the real engine.
import { useEffect, useMemo, useRef, useState } from 'react'
import { audio } from '../audio/bridge'
import { APP_NAME } from '../brand'
import { printProject } from '../dsl/print'
import { TEMPLATES, songBars } from '../model/project'
import { keyName } from '../model/theory'
import type { Project } from '../model/types'
import { ChooseSong } from '../share/github'
import { readLink, songLink, type RepoRef, type SongSource } from '../share/link'
import { useEngine } from '../state/store'
import { CopyButton } from '../ui/CopyButton'
import { Icon, StyleIcon } from '../ui/controls'
import { highlight } from './highlight'
import { loadSong, type LoadedSong } from './load'
import { Visualizer } from './Visualizer'

const SITE = 'https://github.com/yeixio/Tactus'
const embedded = new URLSearchParams(location.search).get('embed') === '1'

type State =
  | { at: 'home' }
  | { at: 'loading' }
  | { at: 'error'; message: string }
  | { at: 'choose'; repo: RepoRef; paths: string[] }
  | { at: 'ready'; song: LoadedSong }

export function Player() {
  const [state, setState] = useState<State>({ at: 'loading' })
  useEffect(() => {
    let src: SongSource | null
    try { src = readLink(location.href) } catch (e) { setState({ at: 'error', message: (e as Error).message }); return }
    if (!src) { setState({ at: 'home' }); return }
    const from = src
    loadSong(from).then((song) => {
      document.title = `${song.project.name} · ${APP_NAME}`
      setState({ at: 'ready', song })
    }, (e) => {
      if (e instanceof ChooseSong && from.kind === 'repo') setState({ at: 'choose', repo: from.repo, paths: e.paths })
      else setState({ at: 'error', message: e instanceof TypeError ? 'Could not reach the song. Check your connection and try again.' : String((e as Error).message ?? e) })
    })
  }, [])

  return (
    <div className={embedded ? 'player embed' : 'player'}>
      {!embedded && (
        <header className="p-top">
          <a className="p-brand" href="./"><img src="./favicon.svg" alt="" width={22} height={22} />{APP_NAME}</a>
          <a className="p-link" href={SITE}>Get the free app</a>
        </header>
      )}
      {state.at === 'home' && <Demos />}
      {state.at === 'loading' && <p className="p-msg" role="status">Loading the song…</p>}
      {state.at === 'error' && (
        <div className="p-msg" role="alert">
          <b>This song can't be played</b>
          <p>{state.message}</p>
          {!embedded && <a className="p-btn" href="./">Hear a demo song</a>}
        </div>
      )}
      {state.at === 'choose' && <Choose repo={state.repo} paths={state.paths} />}
      {state.at === 'ready' && <Song song={state.song} />}
    </div>
  )
}

function Demos() {
  return (
    <main className="p-demos">
      <h1>Songs you can open up</h1>
      <p>Every song here plays live in your browser from its notes and code. Pick one to listen and see how it's made.</p>
      <div className="p-grid">
        {TEMPLATES.map((t) => (
          <a key={t.id} href={`?demo=${t.id}`}>
            <StyleIcon name={t.icon} />
            <b>{t.title}</b>
            <span>{t.bpm} BPM · {t.key}</span>
          </a>
        ))}
      </div>
    </main>
  )
}

function Choose({ repo, paths }: { repo: RepoRef; paths: string[] }) {
  const href = (path: string) => {
    const u = new URL(location.href)
    u.searchParams.set('path', path)
    return u.search
  }
  return (
    <main className="p-msg">
      <b>Pick a song from {repo.owner}/{repo.repo}</b>
      <ul>{paths.map((p) => <li key={p}><a href={href(p)}>{p === 'project.json' ? 'Top of the repository' : p}</a></li>)}</ul>
    </main>
  )
}

/** Changes from the engine's 30-a-second status that need a redraw of the controls. */
const useTransport = () => {
  const playing = useEngine((s) => !!s.status?.playing)
  const mode = useEngine((s) => s.status?.mode ?? 'song')
  const block = useEngine((s) => (s.status?.mode === 'song' ? s.status.songBlock : -1))
  return { playing, mode, block }
}

function start(p: Project, bar = 0) {
  if (songBars(p) > 0) return audio.play('song', bar)
  const scene = p.scenes[0]
  if (scene) audio.launchScene(scene.id, 'now')
  return audio.play('live')
}

function Song({ song }: { song: LoadedSong }) {
  const p = song.project
  const { playing, mode, block } = useTransport()
  const error = useEngine((s) => s.error)
  const [opening, setOpening] = useState(false)
  const toggle = () => { if (useEngine.getState().status?.playing) audio.stop(); else start(p) }
  const activeScene = useEngine((s) => {
    const now = s.status?.playing ? s.status.playingClips : null
    return now ? p.scenes.find((x) => p.tracks.length > 0 && p.tracks.every((t) => (x.slots[t.id] ?? null) === (now[t.id] ?? null)))?.id : undefined
  })

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key !== ' ' || e.repeat || (e.target as HTMLElement).closest('button, a, input, dialog')) return
      e.preventDefault()
      toggle()
    }
    window.addEventListener('keydown', key)
    return () => window.removeEventListener('keydown', key)
  }, [])

  const from = song.repo && `${song.repo.owner}/${song.repo.repo}`
  return (
    <main className="p-song">
      <section className="p-head">
        <button className="p-play" onClick={toggle} aria-label={playing ? 'Stop' : 'Play'}><Icon name={playing ? 'stop' : 'play'} size={embedded ? 22 : 28} /></button>
        <div className="p-title">
          <h1>{p.name}</h1>
          <p>{Math.round(p.bpm)} BPM · {keyName(p.key)}{from && <> · <a href={`https://github.com/${from}`} target="_blank" rel="noopener">{from}</a></>}</p>
        </div>
        {embedded
          ? <a className="p-btn" href={fullHref()} target="_blank" rel="noopener"><Icon name="open" /> Open</a>
          : <div className="p-actions">
              {from && <a className="p-btn" href={`https://github.com/${from}/fork`} target="_blank" rel="noopener"><Icon name="fork" /> Remix</a>}
              <button className="p-btn main" onClick={() => setOpening(true)}><Icon name="open" /> Open in {APP_NAME}</button>
            </div>}
      </section>
      {error && <p className="p-note" role="alert">Audio could not start: {error}</p>}
      {song.notes.map((n) => <p key={n} className="p-note">{n}</p>)}
      <Visualizer project={p} />
      {p.arrangement.length > 0 && <Timeline project={p} block={playing && mode === 'song' ? block : -1} />}
      {!embedded && p.scenes.length > 0 && (
        <section>
          <h2>Scenes</h2>
          <p className="p-hint">Jump to a part and it keeps looping. Press stop, then play, to hear the whole song again.</p>
          <div className="p-scenes">
            {p.scenes.map((s) => (
              <button key={s.id} className={activeScene === s.id ? 'on' : ''} aria-pressed={activeScene === s.id} onClick={() => {
                const live = !!useEngine.getState().status?.playing
                audio.launchScene(s.id, live ? 'bar' : 'now')
                if (!live) audio.play('live')
              }}>{s.name}</button>
            ))}
          </div>
        </section>
      )}
      {!embedded && <Code project={p} />}
      {opening && <OpenDialog song={song} onClose={() => setOpening(false)} />}
    </main>
  )
}

/** This page without the embed setting. */
function fullHref() {
  const u = new URL(location.href)
  u.searchParams.delete('embed')
  return u.toString()
}

/** The arrangement as a strip of sections. Click one to play from there. */
function Timeline({ project: p, block }: { project: Project; block: number }) {
  const total = songBars(p)
  const head = useRef<HTMLDivElement>(null)
  useEffect(() => useEngine.subscribe(({ status }) => {
    if (!head.current) return
    const on = !!status?.playing && status.mode === 'song'
    head.current.style.opacity = on ? '1' : '0'
    if (on) head.current.style.left = `${((status.step / 16) % total) / total * 100}%`
  }), [total])
  let bar = 0
  return (
    <div className="p-timeline" role="group" aria-label="Song sections">
      {p.arrangement.map((a, i) => {
        const at = bar
        bar += a.bars
        const name = p.scenes.find((s) => s.id === a.scene)?.name ?? ''
        return <button key={i} className={i === block ? 'on' : ''} style={{ flexGrow: a.bars }} title={`Play from ${name}, bar ${at + 1}`} onClick={() => audio.play('song', at)}>{name}</button>
      })}
      <div ref={head} className="p-playhead" />
    </div>
  )
}

function Code({ project }: { project: Project }) {
  // The editor's "Run with Ctrl+Enter" line makes no sense on a page you only read.
  const files = useMemo(() => printProject(project).map((f) => ({ ...f, source: f.source.replace(/^\/\/ Run with .*\n/m, '') })), [project])
  const [active, setActive] = useState(0)
  return (
    <section>
      <h2>Code</h2>
      <p className="p-hint">The whole song as text. This is what is playing.</p>
      <div className="p-files" role="group" aria-label="Song files">
        {files.map((f, i) => <button key={f.name} className={i === active ? 'on' : ''} aria-pressed={i === active} onClick={() => setActive(i)}>{f.name.replace(/^tracks\//, '')}</button>)}
      </div>
      <pre className="p-code" tabIndex={0}>{highlight(files[active].source)}</pre>
    </section>
  )
}

function OpenDialog({ song, onClose }: { song: LoadedSong; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null)
  const [link, setLink] = useState<string | null>(null)
  useEffect(() => {
    ref.current?.showModal()
    songLink(song.project).then(setLink)
  }, [])
  const hasSamples = !!song.repo && song.project.tracks.some((t) => t.pads?.some((x) => x.sample.startsWith('user:')) || t.synth?.sample.startsWith('user:'))
  return (
    <dialog ref={ref} className="p-dialog" onClose={onClose} onClick={(e) => { if (e.target === ref.current) ref.current?.close() }}>
      <div>
        <h2>Open this song in {APP_NAME}</h2>
        <ol>
          <li>Get the latest <a href={`${SITE}/releases`} target="_blank" rel="noopener">{APP_NAME} for Mac, Windows or Linux</a>. It's free.</li>
          <li>Copy the song: {link ? <CopyButton className="p-btn main" text={link} label="Copy song link" /> : <span>preparing…</span>}</li>
          <li>On the {APP_NAME} home screen, press <b>Open link</b> and paste it.</li>
        </ol>
        {hasSamples && <p className="p-hint">The song link leaves out the author's own recordings. To keep them, download the repository from <a href={`https://github.com/${song.repo!.owner}/${song.repo!.repo}`} target="_blank" rel="noopener">GitHub</a> and open its folder in {APP_NAME}.</p>}
        <button className="p-btn" onClick={() => ref.current?.close()}>Close</button>
      </div>
    </dialog>
  )
}
