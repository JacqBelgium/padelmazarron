'use client'

import React from 'react'

// Shared inline confirmation (instead of window.confirm, which browsers can suppress).
// It says what happens, for which competition and how many items, with Confirm and Cancel.
export default function Bevestiging({ vraag, details, competitie, bezig = false, bevestigTekst = 'Confirm', gevaarlijk = false, onBevestig, onAnnuleer }: {
  vraag: string
  details?: React.ReactNode
  competitie?: string | null
  bezig?: boolean
  bevestigTekst?: string
  gevaarlijk?: boolean
  onBevestig: () => void
  onAnnuleer: () => void
}) {
  return (
    <div role="alertdialog" aria-label={vraag} style={{ margin: '8px 0', padding: '12px 14px', background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '8px', textAlign: 'left' }}>
      {competitie && <span style={{ fontSize: '12px', fontWeight: 700, color: '#854D0E' }}>Competition: {competitie}</span>}
      <span style={{ fontSize: '14px', fontWeight: 600, color: '#374151' }}>{vraag}</span>
      {details && <span style={{ fontSize: '13px', color: '#4B5563' }}>{details}</span>}
      <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
        <button type="button" onClick={onBevestig} disabled={bezig} autoFocus
          style={{ background: gevaarlijk ? '#DC2626' : '#1F5C99', color: '#ffffff', padding: '6px 16px', borderRadius: '6px', border: 'none', fontWeight: 700, fontSize: '13px', cursor: bezig ? 'not-allowed' : 'pointer', opacity: bezig ? 0.6 : 1 }}>
          {bezig ? 'Working...' : bevestigTekst}
        </button>
        <button type="button" onClick={onAnnuleer} disabled={bezig}
          style={{ background: 'none', border: 'none', padding: 0, color: '#6B7280', fontSize: '13px', fontWeight: 600, cursor: 'pointer', textDecoration: 'underline' }}>
          Cancel
        </button>
      </div>
    </div>
  )
}
