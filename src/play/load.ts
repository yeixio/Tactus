// Finds the song a player address asks for and gets everything ready to play it.
import { audio } from '../audio/bridge'
import { TEMPLATES, projectFromTemplate } from '../model/project'
import { usedSampleIds } from '../model/soundpack'
import type { Project } from '../model/types'
import { userSampleBytes } from '../platform'
import { useApp } from '../state/store'
import { loadRepoSong } from '../share/github'
import { userSamples } from '../share/safe'
import { unpackSong, type RepoRef, type SongSource } from '../share/link'

export interface LoadedSong {
  project: Project
  /** Things the listener should know, such as recordings that are missing from the link. */
  notes: string[]
  repo?: RepoRef
}

const list = (names: string[]) => names.slice(0, 5).join(', ') + (names.length > 5 ? ` and ${names.length - 5} more` : '')

export async function loadSong(src: SongSource): Promise<LoadedSong> {
  if (src.kind === 'demo') {
    const tpl = TEMPLATES.find((t) => t.id === src.id)
    if (!tpl) throw new Error('There is no demo song with that name.')
    return ready({ project: projectFromTemplate(tpl, { seed: 7 }), notes: [] })
  }
  if (src.kind === 'song') {
    const project = await unpackSong(src.data)
    const missing = userSamples(project)
    return ready({ project, notes: missing.length ? [`This link doesn't include the author's own recordings (${list(missing)}), so those parts are silent.`] : [] })
  }
  const r = await loadRepoSong(src.repo)
  for (const s of r.samples) userSampleBytes.set(s.name, s.data)
  return ready({
    project: r.project,
    notes: r.skipped.length ? [`Some recordings could not be loaded (${list(r.skipped)}), so those parts are silent.`] : [],
    repo: { ...src.repo, ...(r.path ? { path: r.path } : {}) },
  })
}

/** Fetch and decode the sounds first, so the first bar plays in full. */
async function ready(s: LoadedSong): Promise<LoadedSong> {
  useApp.getState().setProject(s.project, { path: null })
  const failed: string[] = []
  await Promise.all(usedSampleIds(s.project).map(async (id) => {
    try {
      if (id.startsWith('sound:')) await audio.packSample(id)
      else if (id.startsWith('user:')) await audio.userSample(id.slice(5))
    } catch { failed.push(id.slice(id.indexOf(':') + 1)) }
  }))
  if (failed.length) s.notes.push(`Some sounds could not be loaded (${list(failed)}).`)
  return s
}
