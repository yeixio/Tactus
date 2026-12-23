import { describe, expect, it } from 'vitest'
// @ts-expect-error a build script, plain JavaScript
import { docPage, fixLinks, sitemap } from '../scripts/build-site.mjs'

describe('the website build', () => {
  it('points links to source files at GitHub and keeps links between pages on the site', () => {
    const html = '<a href="../src/model/sound.ts">a</a> <a href="apps-privacy.md#what">b</a> <a href="https://example.com/x">c</a> <a href="#top">d</a>'
    expect(fixLinks(html, 'docs/language.md')).toBe(
      '<a href="https://github.com/yeixio/Tactus/blob/main/src/model/sound.ts">a</a> <a href="../privacy/#what">b</a> <a href="https://example.com/x">c</a> <a href="#top">d</a>',
    )
  })

  it('gives each page its own title and address', () => {
    const page = docPage({ path: 'language', source: 'docs/language.md', title: 'T & "t"', description: 'D' }, '# Hello')
    expect(page).toContain('<title>T &amp; &quot;t&quot;</title>')
    expect(page).toContain('<link rel="canonical" href="https://tactus.yeix.io/language/" />')
    expect(page).toContain('<h1>Hello</h1>')
  })

  it('lists every page in the sitemap', () => {
    for (const path of ['', 'language/', 'privacy/', 'play/']) expect(sitemap()).toContain(`<loc>https://tactus.yeix.io/${path}</loc>`)
  })
})
