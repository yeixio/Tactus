// Share links. There are two kinds:
//   <player>#song=1.<data>          the whole song, compressed into the link itself
//   <player>?repo=user/name&ref=v1  a song folder in a public GitHub repository
// The part after # never leaves the browser, so a song in a link isn't sent to any server.

import { PLAYER_URL } from '../brand'
import type { Note, Project } from '../model/types'
import { safeProject } from './safe'

const FORMAT = '1'
/** Largest song a link may unpack to, so a small link can't fill the memory. */
const MAX_UNPACKED = 8_000_000
/** Some chat and mail apps cut or refuse links much longer than this. */
export const LONG_LINK = 8000

export interface RepoRef { owner: string; repo: string; ref?: string; path?: string }
export type SongSource =
  | { kind: 'song'; data: string }
  | { kind: 'repo'; repo: RepoRef }
  | { kind: 'demo'; id: string }

// ---------------------------------------------------------------------------------- song links

async function pipe(bytes: Uint8Array, through: CompressionStream | DecompressionStream, max = Infinity): Promise<Uint8Array> {
  const stream = new Blob([bytes as Uint8Array<ArrayBuffer>]).stream().pipeThrough(through as unknown as ReadableWritablePair<Uint8Array, Uint8Array>)
  return readAll(stream, max, 'This song is too big to load from a link.')
}

/** Read a stream to the end, giving up as soon as it passes the limit. */
export async function readAll(stream: ReadableStream<Uint8Array>, max: number, tooBig: string): Promise<Uint8Array> {
  const reader = stream.getReader()
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    if (size > max) { reader.cancel().catch(() => {}); throw new Error(tooBig) }
    parts.push(value)
  }
  const out = new Uint8Array(size)
  let o = 0
  for (const p of parts) { out.set(p, o); o += p.length }
  return out
}

function toBase64Url(b: Uint8Array): string {
  let s = ''
  for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000))
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

function fromBase64Url(s: string): Uint8Array {
  return Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
}

const isPlainNote = (n: Note) => Object.keys(n).every((k) => k === 'step' || k === 'pitch' || k === 'len' || k === 'vel')

/** Pack a song into the text that goes after "#song=". */
export async function packSong(p: Project): Promise<string> {
  // MIDI mappings belong to the author's own controller. Notes become short arrays to keep links small.
  const small = {
    ...p, midi: [],
    tracks: p.tracks.map((t) => ({ ...t, clips: t.clips.map((c) => ({ ...c, notes: c.notes.map((n) => (isPlainNote(n) ? [n.step, n.pitch, n.len, n.vel] : n)) })) })),
  }
  const bytes = new TextEncoder().encode(JSON.stringify(small))
  return `${FORMAT}.${toBase64Url(await pipe(bytes, new CompressionStream('deflate-raw')))}`
}

export async function unpackSong(data: string): Promise<Project> {
  const [format, body] = [data.slice(0, data.indexOf('.')), data.slice(data.indexOf('.') + 1)]
  if (/^\d+$/.test(format) && format !== FORMAT) throw new Error('This link was made by a newer version of Tactus.')
  let raw: { tracks?: { clips?: { notes?: unknown[] }[] }[] }
  try {
    raw = JSON.parse(new TextDecoder().decode(await pipe(fromBase64Url(body), new DecompressionStream('deflate-raw'), MAX_UNPACKED)))
  } catch (e) {
    if (e instanceof Error && /too big/.test(e.message)) throw e
    throw new Error('This song link is damaged or was cut short. Ask for it again.')
  }
  if (Array.isArray(raw?.tracks)) {
    for (const t of raw.tracks) for (const c of Array.isArray(t?.clips) ? t.clips : []) {
      if (Array.isArray(c?.notes)) c.notes = c.notes.map((n) => (Array.isArray(n) ? { step: n[0], pitch: n[1], len: n[2], vel: n[3] } : n))
    }
  }
  return safeProject(raw)
}

export async function songLink(p: Project): Promise<string> {
  return `${PLAYER_URL}#song=${await packSong(p)}`
}

// ---------------------------------------------------------------------------- repository links

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO = /^[\w.-]{1,100}$/
const cleanPath = (s: string) => s.replace(/^\/+|\/+$/g, '')
const okPath = (s: string) => s.length <= 500 && !/[\u0000-\u001f\\]/.test(s) && !s.split('/').some((x) => x === '..' || x === '.' || x === '')

/** Read "user/name", or a github.com address (with an optional /tree/<ref>/<folder>). */
export function parseRepo(input: string): RepoRef | null {
  const s = input.trim().replace(/^(https?:\/\/)?(www\.)?github\.com\//i, '').replace(/[?#].*$/, '')
  const [owner, name, kind, ref, ...rest] = cleanPath(s).split('/')
  const repo = name?.replace(/\.git$/, '')
  if (!owner || !repo || !OWNER.test(owner) || !REPO.test(repo) || /^\.+$/.test(repo)) return null
  if (kind === undefined) return { owner, repo }
  if ((kind !== 'tree' && kind !== 'blob') || !ref) return null
  let path: string
  try { path = decodeURIComponent(rest.join('/')) } catch { return null }
  if (path && !okPath(path)) return null
  return { owner, repo, ref, ...(path ? { path } : {}) }
}

export function repoLink(r: RepoRef, opts: { embed?: boolean } = {}): string {
  const q = [`repo=${r.owner}/${r.repo}`]
  if (r.ref) q.push(`ref=${encodeURIComponent(r.ref)}`)
  if (r.path) q.push(`path=${encodeURIComponent(r.path)}`)
  if (opts.embed) q.push('embed=1')
  return `${PLAYER_URL}?${q.join('&')}`
}

/** Turn a share link into its embedded player address. */
export function embedLink(link: string): string {
  const u = new URL(link)
  u.searchParams.set('embed', '1')
  return u.toString()
}

export const badgeMarkdown = (link: string) => `[![Listen on Tactus](https://img.shields.io/badge/Listen-on_Tactus-ff7a45)](${link})`
export const embedHtml = (link: string) => `<iframe src="${embedLink(link).replace(/&/g, '&amp;')}" width="100%" height="220" style="border:0;border-radius:12px" allow="autoplay" title="Tactus song"></iframe>`

/** What a player address asks for, or null when it names no song. Throws when the address is malformed. */
export function readLink(href: string): SongSource | null {
  const u = new URL(href)
  const song = /^#song=(.+)$/.exec(u.hash)
  if (song) return { kind: 'song', data: song[1] }
  const repo = u.searchParams.get('repo')
  if (repo) {
    const r = parseRepo(repo)
    if (!r) throw new Error('The repository in this link should look like user/name.')
    const ref = u.searchParams.get('ref')
    const path = cleanPath(u.searchParams.get('path') ?? '')
    if ((ref && !okPath(ref)) || (path && !okPath(path))) throw new Error('This link is not valid.')
    return { kind: 'repo', repo: { ...r, ...(ref ? { ref } : {}), ...(path ? { path } : {}) } }
  }
  const demo = u.searchParams.get('demo')
  return demo ? { kind: 'demo', id: demo } : null
}
