import { describe, expect, it } from 'vitest'
import { renderOffline } from '../src/engine/render'
import { TEMPLATES, projectFromTemplate } from '../src/model/project'
import { compileSong, resolveAll } from '../src/model/sound'
import type { Project } from '../src/model/types'
import { ChooseSong, MAX_SAMPLE, loadRepoSong } from '../src/share/github'
import { LONG_LINK, badgeMarkdown, embedHtml, packSong, parseRepo, readLink, repoLink, songLink, unpackSong } from '../src/share/link'
import { safeProject, userSamples } from '../src/share/safe'
import { printProject } from '../src/dsl/print'

const demo = (i = 0) => projectFromTemplate(TEMPLATES[i], { seed: 3 })
const copy = <T,>(v: T): T => JSON.parse(JSON.stringify(v))

describe('song links', () => {
  for (const tpl of TEMPLATES) {
    it(`${tpl.id} survives a link unchanged, and the link is short enough to send`, async () => {
      const p = projectFromTemplate(tpl, { seed: 3 })
      const link = await songLink(p)
      expect(link).toMatch(/^https:\/\/[^#]+#song=1\.[\w-]+$/)
      expect(link.length).toBeLessThan(LONG_LINK)
      const src = readLink(link)
      expect(src?.kind).toBe('song')
      const back = await unpackSong((src as { data: string }).data)
      expect(copy(back)).toEqual(copy(p))
    })
  }

  it('keeps fields it does not know about, on notes, clips and tracks', async () => {
    const p = copy(demo()) as Project & { tracks: any[] }
    p.tracks[0].automation = [{ param: 'tone', points: [[0, 0.5]] }]
    p.tracks[0].clips[0].notes[0].slide = true
    const back = (await unpackSong(await packSong(p))) as any
    expect(back.tracks[0].automation).toEqual([{ param: 'tone', points: [[0, 0.5]] }])
    expect(back.tracks[0].clips[0].notes[0].slide).toBe(true)
  })

  it('carries automation lanes, and drops broken ones', async () => {
    const p = copy(demo())
    const id = p.tracks[1].id
    p.automation = [{ track: id, param: 'cutoff', points: [{ step: 0, value: 200 }, { step: 64, value: 4000 }] }]
    expect((await unpackSong(await packSong(p))).automation).toEqual(p.automation)
    const bad = safeProject({ ...p, automation: [null, 'x', { track: id }, { track: id, param: 'toString', points: [] }, { track: id, param: 'pan', points: [null, { step: 'a' }, { step: -5, value: 1e9 }, { step: 4, value: 1e9 }] }] })
    for (const l of bad.automation) for (const q of l.points) expect(q.step >= 0 && Math.abs(q.value) <= 1).toBe(true)
    expect(safeProject({ ...p, automation: 'x' }).automation).toEqual([])
    const { tracks, master } = resolveAll(bad)
    const [L] = renderOffline({ song: compileSong(bad), tracks, master, sampleRate: 8000, samples: [], mode: { scene: bad.scenes[1].id, bars: 1 }, tail: 0 })
    expect(L.every(Number.isFinite)).toBe(true)
  })

  it('explains damaged and newer links', async () => {
    const data = await packSong(demo())
    await expect(unpackSong(data.slice(0, 200))).rejects.toThrow(/damaged/)
    await expect(unpackSong('1.%%%')).rejects.toThrow(/damaged/)
    await expect(unpackSong(`2.${data.slice(2)}`)).rejects.toThrow(/newer/)
  })

  it('refuses a small link that unpacks to something huge', async () => {
    const p = { ...demo(), junk: 'a'.repeat(9_000_000) } as Project
    const data = await packSong(p)
    expect(data.length).toBeLessThan(40_000)
    await expect(unpackSong(data)).rejects.toThrow(/too big/)
  })
})

describe('songs from strangers', () => {
  it('leaves a normal song as it is', () => {
    for (const [i] of TEMPLATES.entries()) {
      const p = copy(demo(i))
      expect(copy(safeProject(copy(p)))).toEqual(p)
    }
  })

  it('rejects files that are not songs', () => {
    for (const x of [null, 1, 'x', [], {}, { tracks: 'no' }]) expect(() => safeProject(x)).toThrow(/not a Tactus song/)
  })

  it('makes hostile values harmless and still playable', () => {
    const p = copy(demo()) as any
    p.bpm = 1e12
    p.swing = -5
    p.key = { root: 99, scale: 'constructor' }
    p.master = { volume: 'loud', delayTime: 1e9, delayFeedback: 50 }
    p.scenes.push(null, 7, { id: 'x', slots: { nope: 'nope' } })
    p.arrangement = [{ scene: p.scenes[1].id, bars: 1e9 }, { scene: 'gone', bars: 4 }]
    p.macros = [{ value: 9, targets: 'x' }, null]
    const [d, s] = p.tracks
    d.color = 'red;background:url(https://evil.example/x)'
    d.pads[0].sample = 'user:../../secrets'
    d.pads[1].sample = 'https://evil.example/a.wav'
    d.pads[2] = null
    d.clips[0].length = 1e9
    s.synth.osc1 = 'toString'
    s.synth.unison = 1e9
    s.synth.ampR = 'x'
    s.clips[0].length = 3.7
    s.clips[0].notes.push({ step: 'x' }, { step: -4, pitch: 1 }, { step: 1, pitch: 1e9, len: 1e9, vel: 1e9 }, null)
    p.tracks.push({ kind: 'nope', id: 'n' }, 'x', { ...d }, { kind: 'synth', id: 'bare' })
    const r = safeProject(p)
    expect(r.bpm).toBe(300)
    expect(r.key).toEqual({ root: 9, scale: 'minor' })
    expect(r.tracks.map((t) => t.id)).toEqual([...demoIds(p), 'bare'])
    expect(r.tracks[0].color).toMatch(/^#[0-9a-f]{6}$/i)
    expect(r.tracks[0].pads!.map((x) => x.sample).filter((x) => /evil|secrets/.test(x))).toEqual([])
    expect(r.tracks[0].pads).toHaveLength(8)
    expect(r.tracks[0].clips[0].length).toBe(1024)
    expect(r.tracks[1].clips[0].length).toBe(4)
    expect(r.arrangement).toEqual([{ scene: p.scenes[1].id, bars: 512 }])
    expect(() => printProject(r)).not.toThrow()

    r.arrangement[0].bars = 1
    const { tracks, master } = resolveAll(r)
    const [L] = renderOffline({ song: compileSong(r), tracks, master, sampleRate: 22050, samples: [], mode: 'song', tail: 0.2 })
    expect(L.every((x) => Number.isFinite(x) && Math.abs(x) <= 1)).toBe(true)
  })
  const demoIds = (p: any): string[] => p.tracks.slice(0, 4).map((t: any) => t.id)

  it('drops prototype keys and refuses endless files', () => {
    const p = JSON.parse(JSON.stringify(demo()).replace('{', '{"__proto__":{"polluted":true},'))
    safeProject(p)
    expect(({} as any).polluted).toBeUndefined()
    expect((safeProject(p) as any).polluted).toBeUndefined()
    let deep: unknown = 1
    for (let i = 0; i < 50; i++) deep = [deep]
    expect(() => safeProject({ ...demo(), deep })).toThrow(/too big/)
    expect(() => safeProject({ ...demo(), wide: Array(500_000).fill(0) })).toThrow(/too big/)
  })
})

describe('repository links', () => {
  it('reads the ways people write a repository', () => {
    const want = { owner: 'ann', repo: 'my.song' }
    for (const s of ['ann/my.song', ' https://github.com/ann/my.song ', 'github.com/ann/my.song.git', 'https://www.github.com/ann/my.song/?tab=readme#top']) expect(parseRepo(s)).toEqual(want)
    expect(parseRepo('https://github.com/ann/songs/tree/v1/beats/My%20Song.tactus')).toEqual({ owner: 'ann', repo: 'songs', ref: 'v1', path: 'beats/My Song.tactus' })
    for (const s of ['', 'ann', 'ann/..', '../x', 'ann/x/issues/1', 'https://evil.example/a/b', 'a b/c']) expect(parseRepo(s)).toBeNull()
  })

  it('round-trips through the player address', () => {
    const r = { owner: 'ann', repo: 'songs', ref: 'feature/x', path: 'My Song.tactus' }
    expect(readLink(repoLink(r))).toEqual({ kind: 'repo', repo: r })
    expect(readLink('https://x.example/play/')).toBeNull()
    expect(() => readLink('https://x.example/play/?repo=nope')).toThrow()
    expect(() => readLink('https://x.example/play/?repo=a/b&path=../../c')).toThrow()
    expect(badgeMarkdown(repoLink(r))).toContain('(https://')
    expect(embedHtml(repoLink(r))).toContain('&amp;embed=1"')
  })
})

describe('loading from GitHub', () => {
  /** A fake GitHub holding the given files of ann/songs. */
  const github = (files: Record<string, string | Uint8Array | number>) => {
    const asked: string[] = []
    const get = async (url: string) => {
      asked.push(url)
      if (url.startsWith('https://api.github.com/')) return new Response(JSON.stringify({ tree: Object.keys(files).map((path) => ({ path, type: 'blob' })) }))
      const path = decodeURIComponent(url.replace(/^https:\/\/raw\.githubusercontent\.com\/ann\/songs\/[^/]+\//, ''))
      const f = files[path]
      if (f === undefined) return new Response('404', { status: 404 })
      if (typeof f === 'number') return new Response('x', { headers: { 'content-length': String(f) } })
      return new Response(f as BodyInit)
    }
    return { get, asked }
  }
  const repo = { owner: 'ann', repo: 'songs' }

  it('loads a song and its recordings from the top of the repository', async () => {
    const p = copy(demo())
    p.tracks[0].pads![0].sample = 'user:my kick #1.wav'
    p.tracks[0].pads![1].sample = 'user:gone.wav'
    p.tracks[0].pads![2].sample = 'user:huge.wav'
    const { get, asked } = github({ 'project.json': JSON.stringify(p), 'samples/my kick #1.wav': new Uint8Array([1, 2, 3]), 'samples/huge.wav': MAX_SAMPLE + 1 })
    const r = await loadRepoSong(repo, get)
    expect(r.project.name).toBe(p.name)
    expect(userSamples(r.project)).toHaveLength(3)
    expect(r.samples.map((s) => [s.name, s.data.byteLength])).toEqual([['my kick #1.wav', 3]])
    expect(r.skipped).toEqual(['gone.wav', 'huge.wav'])
    expect(asked[0]).toBe('https://raw.githubusercontent.com/ann/songs/HEAD/project.json')
    expect(asked.some((u) => u.includes('api.github.com'))).toBe(false)
  })

  it('uses the version and folder in the link', async () => {
    const { get, asked } = github({ 'My Song.tactus/project.json': JSON.stringify(demo()) })
    await loadRepoSong({ ...repo, ref: 'v2', path: 'My Song.tactus' }, get)
    expect(asked).toEqual(['https://raw.githubusercontent.com/ann/songs/v2/My%20Song.tactus/project.json'])
  })

  it('finds a song folder inside the repository, and asks when there are several', async () => {
    const one = await loadRepoSong(repo, github({ 'README.md': '', 'My Song.tactus/project.json': JSON.stringify(demo()) }).get)
    expect(one.path).toBe('My Song.tactus')
    const many = loadRepoSong(repo, github({ 'a/project.json': '{}', 'b/project.json': '{}' }).get)
    await expect(many).rejects.toBeInstanceOf(ChooseSong)
    await expect(many).rejects.toMatchObject({ paths: ['a', 'b'] })
  })

  it('gives readable errors', async () => {
    await expect(loadRepoSong(repo, github({ 'README.md': '' }).get)).rejects.toThrow('There is no Tactus song in ann/songs.')
    await expect(loadRepoSong(repo, github({ 'project.json': '<html>' }).get)).rejects.toThrow(/not a Tactus song/)
    await expect(loadRepoSong(repo, async () => new Response('', { status: 404 }))).rejects.toThrow(/may be private/)
  })
})
