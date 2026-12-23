#!/usr/bin/env node
// Builds the Tactus website around the web player, after `vite build` has put
// the player in dist-player/play. The site is tactus.yeix.io:
//
//   /           site/index.html, the landing page
//   /language/  docs/language.md
//   /privacy/   docs/apps-privacy.md
//   /play/      the player that share links open (docs/sharing.md)
//
// site/ is copied as it is. Its CNAME and .nojekyll files are for GitHub Pages,
// which serves the site branch: the branch is replaced on every build, so the
// custom domain has to come from the build and not from the repository's settings.
// The pictures in site/media are web-sized copies of
// the screenshots in docs/media; replace both when a screenshot changes.
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { marked } from 'marked'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT = join(ROOT, 'dist-player')
const SITE = 'https://tactus.yeix.io'
const REPO = 'https://github.com/yeixio/Tactus'

/** Pages made from a Markdown file in docs/. */
const DOCS = [
  {
    path: 'language',
    source: 'docs/language.md',
    title: 'The Tactus language: write music as code',
    description:
      'The guide to the Tactus music language: tempo and key, tracks, clips, note patterns, drum lines, generators, scenes, the arrangement and automation.',
  },
  {
    path: 'privacy',
    source: 'docs/apps-privacy.md',
    title: 'Privacy policy | Tactus',
    description: 'The privacy policy for Tactus on desktop, iPhone, iPad and Android. Tactus collects nothing.',
  },
]

const escape = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

/** Links to files in the repository open on GitHub; links between docs stay on the site. */
export function fixLinks(html, source) {
  const here = dirname(source)
  return html.replace(/href="([^"#:]+)(#[^"]*)?"/g, (whole, target, hash = '') => {
    const file = join(here, target).replace(/\\/g, '/')
    const page = DOCS.find((d) => d.source === file)
    return page ? `href="../${page.path}/${hash}"` : `href="${REPO}/blob/main/${file}${hash}"`
  })
}

export function docPage(doc, markdown) {
  const body = fixLinks(marked.parse(markdown), doc.source)
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escape(doc.title)}</title>
    <meta name="description" content="${escape(doc.description)}" />
    <link rel="canonical" href="${SITE}/${doc.path}/" />
    <meta property="og:type" content="article" />
    <meta property="og:site_name" content="Tactus" />
    <meta property="og:url" content="${SITE}/${doc.path}/" />
    <meta property="og:title" content="${escape(doc.title)}" />
    <meta property="og:description" content="${escape(doc.description)}" />
    <meta property="og:image" content="${SITE}/media/social-preview.png" />
    <meta name="theme-color" content="#17120f" />
    <link rel="icon" href="../media/logo.svg" type="image/svg+xml" />
    <link rel="stylesheet" href="../site.css" />
  </head>
  <body>
    <header class="nav">
      <a class="brand" href="../"><img src="../media/logo.svg" alt="" width="30" height="30" />Tactus</a>
      <nav>
        <a href="../language/"${doc.path === 'language' ? ' aria-current="page"' : ''}>The language</a>
        <a href="${REPO}/releases">Download</a>
        <a href="${REPO}">GitHub</a>
        <a href="https://yeix.io/donate/tactus">Donate</a>
      </nav>
    </header>
    <main class="wrap doc">
${body}
    </main>
    <footer>
      <span>Tactus is free software under the MIT license.</span>
      <span>Made by <a href="https://yeix.io">Yeix</a> in Juneau, Alaska.</span>
      <span><a href="../">Home</a> · <a href="../language/">The language</a> · <a href="../privacy/">Privacy</a> · <a href="${REPO}/blob/main/${doc.source}">Edit this page on GitHub</a></span>
    </footer>
  </body>
</html>
`
}

export function sitemap() {
  const urls = ['', ...DOCS.map((d) => `${d.path}/`), 'play/']
  return `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map((u) => `  <url><loc>${SITE}/${u}</loc></url>`).join('\n')}
</urlset>
`
}

function build() {
  cpSync(join(ROOT, 'site'), OUT, { recursive: true })
  for (const doc of DOCS) {
    mkdirSync(join(OUT, doc.path), { recursive: true })
    writeFileSync(join(OUT, doc.path, 'index.html'), docPage(doc, readFileSync(join(ROOT, doc.source), 'utf8')))
  }
  writeFileSync(join(OUT, 'sitemap.xml'), sitemap())
  console.log(`build-site: wrote the landing page, ${DOCS.length} pages and sitemap.xml`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build()
