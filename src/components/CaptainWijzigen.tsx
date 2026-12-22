'use client'

import React, { useEffect, useId, useState } from 'react'
import { useTenantContext } from '@/lib/TenantContext'
import { algemeneFout, laadCaptainKeuze, leesFout, type CaptainKeuze } from '@/lib/problemen-weergave'

// Choosing a new captain for one match, inside the match block on the admin round page. Loads the players who
// may become captain (not absent, not replaced; substitutes allowed). alleenLezen: a demo user sees the list,
// but cannot choose or save. The server checks the same and more.
export default function CaptainWijzigen({ wedstrijdId, groepId, alleenLezen, onGewijzigd, onSluit }: {
  wedstrijdId: string
  groepId: string
  alleenLezen: boolean
  // After a successful change, with the server's warning (or null).
  onGewijzigd: (waarschuwing: string | null) => void
  onSluit: () => void
}) {
  const id = useId()
  const { primaryColor, secondaryColor } = useTenantContext()
  const [keuze, setKeuze] = useState<CaptainKeuze | null>(null)
  const [laden, setLaden] = useState(true)
  const [gekozen, setGekozen] = useState('')
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState('')

  useEffect(() => {
    let gestopt = false
    laadCaptainKeuze(wedstrijdId, groepId).then(data => {
      if (gestopt) return
      setKeuze(data)
      if (!data) setFout('Could not load the players of this match.')
      setLaden(false)
    })
    return () => { gestopt = true }
  }, [wedstrijdId, groepId])

  async function bevestig() {
    if (alleenLezen || !gekozen || bezig) return
    setBezig(true)
    setFout('')
    try {
      const response = await fetch(`/api/wedstrijden/${encodeURIComponent(wedstrijdId)}/captain/${encodeURIComponent(groepId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ speler_id: gekozen }),
      })
      if (!response.ok) { setFout(await leesFout(response)); return }
      const data = await response.json().catch(() => ({}))
      onGewijzigd(typeof data?.waarschuwing === 'string' && data.waarschuwing ? data.waarschuwing : null)
    } catch {
      setFout(algemeneFout)
    } finally {
      setBezig(false)
    }
  }

  const kiesbaar = (keuze?.kandidaten ?? []).filter(k => !k.is_current_captain)
  const knopUit = alleenLezen || bezig || !gekozen

  return (
    <div className="captain-wijzigen" role="group" aria-labelledby={`${id}-titel`}
      style={{ marginTop: '10px', padding: '12px 14px', background: '#F9FAFB', border: '1px solid #E5E7EB', borderRadius: '8px', display: 'flex', flexDirection: 'column', gap: '10px' }}>
      <p id={`${id}-titel`} style={{ margin: 0, color: primaryColor, fontWeight: 800, fontSize: '13px' }}>Change captain</p>
      {laden && <p style={{ margin: 0, color: '#6B7280', fontSize: '13px' }}>Loading players...</p>}

      {keuze && (
        <fieldset style={{ border: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px', minWidth: 0 }}>
          <legend style={{ color: '#6B7280', fontSize: '12px', marginBottom: '6px' }}>Choose the new captain</legend>
          {keuze.kandidaten.map(k => (
            <label key={k.speler_id} className="captain-kandidaat"
              style={{ display: 'flex', alignItems: 'flex-start', gap: '8px', fontSize: '14px', color: k.is_current_captain ? '#9CA3AF' : '#374151', cursor: k.is_current_captain || alleenLezen ? 'default' : 'pointer', minWidth: 0 }}>
              <input type="radio" name={`${id}-captain`} value={k.speler_id} checked={gekozen === k.speler_id}
                onChange={() => setGekozen(k.speler_id)} disabled={k.is_current_captain || alleenLezen || bezig} style={{ marginTop: '3px', flexShrink: 0 }} />
              <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>
                {k.naam}
                {k.is_current_captain && <span style={{ fontSize: '12px', fontWeight: 700 }}> (current captain)</span>}
                {k.is_invaller && <span style={{ fontSize: '12px', color: '#6B7280' }}> (substitute)</span>}
                {!k.heeft_profiel && (
                  <span style={{ display: 'block', fontSize: '12px', color: '#9A3412' }}>No RacketComp profile: cannot enter the reservation in the app</span>
                )}
              </span>
            </label>
          ))}
          {kiesbaar.length === 0 && (
            <p style={{ margin: 0, color: '#6B7280', fontSize: '13px' }}>No other player in this match can be captain.</p>
          )}
        </fieldset>
      )}

      {fout && <p role="alert" style={{ margin: 0, color: '#DC2626', fontSize: '13px', fontWeight: 600 }}>{fout}</p>}

      <div className="actie-knoppen" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px' }}>
        {keuze && kiesbaar.length > 0 && (
          <button type="button" onClick={bevestig} disabled={knopUit}
            style={{ background: secondaryColor, color: primaryColor, padding: '6px 16px', borderRadius: '6px', border: 'none', fontWeight: 700, fontSize: '12px', cursor: knopUit ? 'not-allowed' : 'pointer', opacity: knopUit ? 0.6 : 1 }}>
            {bezig ? 'Saving...' : 'Confirm new captain'}
          </button>
        )}
        <button type="button" onClick={onSluit} disabled={bezig}
          style={{ background: '#ffffff', color: '#374151', padding: '6px 16px', borderRadius: '6px', border: '1px solid #E5E7EB', fontWeight: 700, fontSize: '12px', cursor: 'pointer' }}>
          Close
        </button>
      </div>
    </div>
  )
}
