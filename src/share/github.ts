// Loads a song from a public GitHub repository, straight from the visitor's browser. No sign-in.
// Only song data and audio files are read. Used by the web player, not by the desktop app.

import type { Project } from '../model/types'
import { readAll, type RepoRef } from './link'
import { safeProject, userSamples } from './safe'

const MB = 1024 * 1024
export const MAX_SONG = 8 * MB
export const MAX_SAMPLE = 10 * MB
export const MAX_SAMPLES = 40 * MB

export interface RepoSong {
  project: Project
  samples: { name: string; data: ArrayBuffer }[]
  /** Samples that are missing or over the size limit. The rest of the song still plays. */
  skipped: string[]
  /** Folder of the song inside the repository, "" for the top. */
  path: string
}

/** Thrown when a repository holds several songs and the link doesn't say which. */
export class ChooseSong extends Error {
  constructor(public paths: string[]) { super('This repository has more than one song.') }
}

type Fetch = (url: string) => Promise<Response>
const enc = (p: string) => p.split('/').map(encodeURIComponent).join('/')

export async function loadRepoSong(r: RepoRef, get: Fetch = (u) => fetch(u)): Promise<RepoSong> {
  const name = `${r.owner}/${r.repo}`
  const raw = (path: string) => get(`https://raw.githubusercontent.com/${name}/${enc(r.ref ?? 'HEAD')}/${enc(path)}`)

  let file = !r.path ? 'project.json' : r.path.endsWith('.json') ? r.path : `${r.path}/project.json`
  let res = await raw(file)
  if (res.status === 404 && !r.path) {
    file = await findSong(r, get)
    res = await raw(file)
  }
  if (res.status === 404) throw new Error(`There is no song at ${r.path || 'the top'} of ${name}.`)
  if (!res.ok) throw new Error(`GitHub could not send the song (error ${res.status}). Try again in a minute.`)

  const bytes = await body(res, MAX_SONG, 'This song is too big to play here.')
  let json: unknown
  try { json = JSON.parse(new TextDecoder().decode(bytes)) } catch { throw new Error(`${file} in ${name} is not a Tactus song.`) }
  const project = safeProject(json)

  const dir = file.includes('/') ? file.slice(0, file.lastIndexOf('/')) : ''
  const samples: RepoSong['samples'] = []
  const skipped: string[] = []
  let left = MAX_SAMPLES
  for (const s of userSamples(project)) {
    try {
      const sr = await raw(`${dir ? `${dir}/` : ''}samples/${s}`)
      if (!sr.ok) throw new Error(String(sr.status))
      const b = await body(sr, Math.min(MAX_SAMPLE, left), 'too big')
      left -= b.length
      samples.push({ name: s, data: b.buffer as ArrayBuffer })
    } catch { skipped.push(s) }
  }
  return { project, samples, skipped, path: r.path ?? dir }
}

/** The song isn't at the top of the repository: look for a song folder inside it. */
async function findSong(r: RepoRef, get: Fetch): Promise<string> {
  const name = `${r.owner}/${r.repo}`
  const res = await get(`https://api.github.com/repos/${name}/git/trees/${encodeURIComponent(r.ref ?? 'HEAD')}?recursive=1`)
  if (res.status === 403 || res.status === 429) throw new Error('GitHub is limiting requests from your network. Try again in a while.')
  if (!res.ok) throw new Error(`Could not find ${name}${r.ref ? ` at ${r.ref}` : ''}. It may be private or renamed.`)
  const tree = ((await res.json()) as { tree?: { path?: unknown; type?: unknown }[] }).tree ?? []
  const found = tree
    .flatMap((f) => (f.type === 'blob' && typeof f.path === 'string' && /(^|\/)project\.json$|\.tactus\.json$/.test(f.path) ? [f.path] : []))
    .sort((a, b) => a.split('/').length - b.split('/').length || a.localeCompare(b))
  if (!found.length) throw new Error(`There is no Tactus song in ${name}.`)
  if (found.length > 1) throw new ChooseSong(found.slice(0, 50).map((f) => f.replace(/\/project\.json$/, '')))
  return found[0]
}

async function body(res: Response, max: number, tooBig: string): Promise<Uint8Array> {
  if (Number(res.headers.get('content-length') ?? 0) > max) throw new Error(tooBig)
  return res.body ? readAll(res.body, max, tooBig) : new Uint8Array()
}
