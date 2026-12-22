import { useEffect, useState } from 'react'
import { useApp } from '../state/store'
import { LONG_LINK, badgeMarkdown, embedHtml, parseRepo, repoLink, songLink } from '../share/link'
import { userSamples } from '../share/safe'
import { CopyButton } from './CopyButton'

export function ShareDialog({ onClose }: { onClose: () => void }) {
  const project = useApp((s) => s.project)
  const [link, setLink] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [repo, setRepo] = useState('')
  useEffect(() => {
    let live = true
    songLink(project).then((l) => { if (live) setLink(l) }, (e) => { if (live) setError(String((e as Error).message ?? e)) })
    return () => { live = false }
  }, [project])
  const own = userSamples(project)
  const parsed = repo.trim() ? parseRepo(repo) : null
  const repoUrl = parsed ? repoLink(parsed) : null
  return (
    <div className="modal-back" onClick={onClose}>
      <div className="modal share" onClick={(e) => e.stopPropagation()}>
        <h3>Share "{project.name}"</h3>
        <div className="section-title">Song link</div>
        <p className="muted small">Anyone who opens it hears the song in their browser and can see how it's made. The whole song is inside the link, so nothing is uploaded. Later changes need a new link.</p>
        <div className="row">
          <input className="grow" readOnly value={link ?? ''} placeholder="Preparing…" aria-label="Song link" onFocus={(e) => e.target.select()} />
          {link && <CopyButton className="primary" text={link} label="Copy link" />}
        </div>
        {error && <div className="banner bad">{error}</div>}
        {own.length > 0 && <div className="banner">Your own recordings don't fit in a link, so those sounds will be silent. Share the project folder on GitHub to include them.</div>}
        {link && link.length > LONG_LINK && <div className="banner">This is a long link ({Math.round(link.length / 1000)}k characters). Some chat apps cut links this long. If it doesn't open, share the project folder on GitHub instead.</div>}
        <div className="section-title">From GitHub</div>
        <p className="muted small">Put the saved project folder in a public repository. The link then always plays the latest version, with your recordings.</p>
        <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder="user/repository or a github.com link" aria-label="GitHub repository" spellCheck={false} />
        {repo.trim() && !parsed && <p className="small bad">Enter it as user/repository.</p>}
        {repoUrl && (
          <div className="row wrap-tight">
            <CopyButton text={repoUrl} label="Copy link" />
            <CopyButton text={badgeMarkdown(repoUrl)} label="Copy README badge" />
            <CopyButton text={embedHtml(repoUrl)} label="Copy embed code" />
          </div>
        )}
        <div className="row end"><button className="ghost" onClick={onClose}>Close</button></div>
      </div>
    </div>
  )
}
