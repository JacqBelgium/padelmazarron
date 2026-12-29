'use client'
// Round page: briefly highlight the target of a #match-…, #invaller-… or #uitkomst-… link (a strong yellow highlight that fades after about 3 seconds, see
// .doel-flits in globals.css), so it is visible where the link went. Works for links on the page itself and for a
// link from another page (the hash in the address), once the page has loaded (klaar).
import { useEffect } from 'react'

const DOELEN = /^(match|invaller|uitkomst)-[0-9a-z-]+$/i
const DUUR_MS = 3200

function flits(doelId: string, scroll: boolean) {
  if (!DOELEN.test(doelId)) return
  const el = document.getElementById(doelId)
  if (!el) return
  // The page loads its data after the browser tried to jump, so scroll here for a link from another page.
  if (scroll) el.scrollIntoView({ block: 'center' })
  el.classList.remove('doel-flits')
  void el.offsetWidth // restart the animation when the same link is followed again
  el.classList.add('doel-flits')
  window.setTimeout(() => el.classList.remove('doel-flits'), DUUR_MS)
}

function hashDoel(hash: string) {
  try { return decodeURIComponent(hash.replace(/^#/, '')) } catch { return '' }
}

export function useDoelFlits(klaar: boolean) {
  useEffect(() => {
    const opKlik = (e: MouseEvent) => {
      const link = (e.target as Element | null)?.closest?.('a[href^="#"]')
      if (!link) return
      const doel = hashDoel(link.getAttribute('href') ?? '')
      // After the browser's own jump.
      window.setTimeout(() => flits(doel, false), 0)
    }
    document.addEventListener('click', opKlik)
    return () => document.removeEventListener('click', opKlik)
  }, [])

  useEffect(() => {
    if (klaar) flits(hashDoel(window.location.hash), true)
  }, [klaar])
}
