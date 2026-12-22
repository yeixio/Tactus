import { useRef, useState } from 'react'
import { Icon } from './controls'

/** Copy text to the clipboard. Falls back to a hidden selection where the clipboard API is refused (the desktop app, some embeds). */
export async function copyText(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* use the fallback */ }
  const from = document.activeElement as HTMLElement | null
  const el = document.createElement('textarea')
  el.value = text
  el.readOnly = true
  el.style.cssText = 'position:fixed;top:0;left:0;opacity:0'
  // an open dialog makes everything outside it unselectable
  ;(document.querySelector('dialog[open]') ?? document.body).appendChild(el)
  el.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { /* reported below */ }
  el.remove()
  from?.focus()
  return ok
}

export function CopyButton({ text, label, className }: { text: string; label: string; className?: string }) {
  const [state, setState] = useState<'idle' | 'done' | 'failed'>('idle')
  const timer = useRef<number>(undefined)
  return (
    <button className={className} onClick={async () => {
      setState((await copyText(text)) ? 'done' : 'failed')
      clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setState('idle'), 2500)
    }}>
      <Icon name={state === 'done' ? 'check' : 'copy'} size={14} /> <span aria-live="polite">{state === 'done' ? 'Copied' : state === 'failed' ? "Couldn't copy" : label}</span>
    </button>
  )
}
