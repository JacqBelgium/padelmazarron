'use client'

import React, { useState } from 'react'
import CaptainWijzigen from '@/components/CaptainWijzigen'
import { useTenantContext } from '@/lib/TenantContext'
import { algemeneFout, leesFout, meldDatum, probleemLabel, problemenTekst, type OpenProbleem } from '@/lib/problemen-weergave'

// What needs the admin's attention in one round, on the admin round page only: matches without a court
// reservation and open court problems. Never used on public pages.
export default function ActieNodig({ aantalMatches, zonderReservering, aantalProblemen }: {
  aantalMatches: number
  zonderReservering: number
  aantalProblemen: number
}) {
  if (aantalMatches === 0) return null
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
      <p style={{ color: '#6B7280', fontSize: '13px', margin: 0 }}>
        {zonderReservering} of {aantalMatches} {aantalMatches === 1 ? 'match has' : 'matches have'} no court reservation yet.
      </p>
      {aantalProblemen > 0 && (
        <p style={{ color: '#B91C1C', fontSize: '13px', fontWeight: 700, margin: 0 }}>{problemenTekst(aantalProblemen)}</p>
      )}
    </div>
  )
}

export interface CaptainStatus { afwezig: boolean; heeftInvaller: boolean }

// Why the captain of a match can no longer be changed (the same rules as public.wijzig_captain), or null.
export type CaptainVast = 'niet_actief' | 'ronde_gesloten' | 'heeft_uitslag'

const vastReden: Record<CaptainVast, string> = {
  niet_actief: 'the competition is not active',
  ronde_gesloten: 'the round is closed',
  heeft_uitslag: 'the match has a result',
}

export function captainVastVan(wedstrijdStatus: string | null | undefined, rondeStatus: string | null | undefined, heeftUitslag: boolean): CaptainVast | null {
  if (wedstrijdStatus !== 'Actief') return 'niet_actief'
  if (rondeStatus === 'Afgesloten') return 'ronde_gesloten'
  return heeftUitslag ? 'heeft_uitslag' : null
}

const captainHint = 'The captain is absent or replaced and may not be able to enter the reservation.'

function captainWeg(captainStatus: CaptainStatus | null) {
  return !!captainStatus && (captainStatus.afwezig || captainStatus.heeftInvaller)
}

// True when the red problem block or the yellow absent/replaced block shows its own 'Change captain' button,
// so the link next to the Captain line is left out.
export function heeftEigenCaptainKnop(probleem: OpenProbleem | null, captainStatus: CaptainStatus | null, captainVast: CaptainVast | null) {
  return !!probleem || (captainWeg(captainStatus) && !captainVast)
}

// The small 'Change captain' link next to the Captain line of a match. Disabled for demo users and, with a short
// explanation, when the captain can no longer be changed.
export function CaptainLink({ alleenLezen, captainVast, onKlik }: { alleenLezen: boolean; captainVast: CaptainVast | null; onKlik: () => void }) {
  const uit = alleenLezen || !!captainVast
  return (
    <span className="captain-link" style={{ display: 'inline-flex', flexWrap: 'wrap', alignItems: 'baseline', gap: '2px 8px', minWidth: 0 }}>
      <button type="button" onClick={onKlik} disabled={uit}
        style={{ width: 'auto', background: 'none', border: 'none', padding: 0, color: '#1F5C99', fontSize: '12px', fontWeight: 700, textDecoration: 'underline', cursor: uit ? 'not-allowed' : 'pointer', opacity: uit ? 0.6 : 1 }}>
        Change captain
      </button>
      {captainVast && <span style={{ fontSize: '12px', color: '#9CA3AF' }}>Cannot be changed: {vastReden[captainVast]}.</span>}
    </span>
  )
}

// Inside one match block: the open problem (red), 'Mark as solved', 'Change captain', the hint when the captain
// is absent or replaced, and the captain picker. alleenLezen (demo): everything visible, every button disabled.
// captainVast: why the captain can no longer be changed, or null. kiezen/onKiezen: whether the picker is open;
// the round page owns it, so the link next to the Captain line can open the same picker.
export function MatchActies({ wedstrijdId, groepId, probleem, captainStatus, alleenLezen, captainVast, kiezen, onKiezen, onGewijzigd }: {
  wedstrijdId: string
  groepId: string
  probleem: OpenProbleem | null
  captainStatus: CaptainStatus | null
  alleenLezen: boolean
  captainVast: CaptainVast | null
  kiezen: boolean
  onKiezen: (open: boolean) => void
  // Reloads the match data, the problems and the captain status.
  onGewijzigd: () => void | Promise<void>
}) {
  const { primaryColor, secondaryColor } = useTenantContext()
  const [bezig, setBezig] = useState(false)
  const [fout, setFout] = useState('')
  const [melding, setMelding] = useState('')
  const [waarschuwing, setWaarschuwing] = useState('')

  const weg = captainWeg(captainStatus)
  const toonHint = weg && !captainVast
  if (!probleem && !toonHint && !kiezen && !melding && !waarschuwing) return null

  function wis() { setFout(''); setMelding(''); setWaarschuwing('') }

  async function losOp() {
    if (!probleem || alleenLezen || bezig) return
    setBezig(true)
    wis()
    try {
      const response = await fetch(`/api/wedstrijden/${encodeURIComponent(wedstrijdId)}/problemen/${encodeURIComponent(probleem.id)}`, { method: 'PATCH' })
      if (!response.ok) {
        setFout(await leesFout(response))
        // Solved or removed elsewhere: show the current state.
        if (response.status === 404 || response.status === 409) await onGewijzigd()
        return
      }
      setMelding('Problem marked as solved.')
      await onGewijzigd()
    } catch {
      setFout(algemeneFout)
    } finally {
      setBezig(false)
    }
  }

  async function captainGewijzigd(nieuweWaarschuwing: string | null) {
    onKiezen(false)
    setMelding('Captain changed.')
    setWaarschuwing(nieuweWaarschuwing ?? '')
    await onGewijzigd()
  }

  const knopUit = alleenLezen || bezig
  const captainKnopUit = knopUit || !!captainVast
  const primair = probleem?.reden === 'geen_captain_meer'
  const knop = (hoofd: boolean, uit: boolean): React.CSSProperties => ({
    background: hoofd ? secondaryColor : '#ffffff', color: hoofd ? primaryColor : '#374151',
    border: hoofd ? 'none' : '1px solid #E5E7EB', padding: '6px 16px', borderRadius: '6px',
    fontWeight: 700, fontSize: '12px', cursor: uit ? 'not-allowed' : 'pointer', opacity: uit ? 0.6 : 1,
  })
  const captainKnop = !kiezen && (
    <button type="button" onClick={() => { wis(); onKiezen(true) }} disabled={captainKnopUit} style={knop(primair || !probleem, captainKnopUit)}>
      Change captain
    </button>
  )
  const tekst: React.CSSProperties = { margin: 0, fontSize: '12px', color: '#6B7280' }

  return (
    <div style={{ borderTop: '1px solid #F3F4F6', marginTop: '14px', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
      {probleem ? (
        <div className="match-probleem" role="region" aria-label="Reported problem"
          style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '4px', minWidth: 0 }}>
          <p style={{ margin: 0, color: '#B91C1C', fontWeight: 800, fontSize: '14px' }}>Problem reported: {probleemLabel(probleem.reden)}</p>
          {/* React escapes the note; pre-line keeps its line breaks. */}
          {probleem.opmerking && (
            <p style={{ margin: 0, color: '#374151', fontSize: '13px', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{probleem.opmerking}</p>
          )}
          <p style={tekst}>
            Reported by {probleem.gemeld_door_naam ?? 'the captain'}{meldDatum(probleem.gemeld_op) && ` · ${meldDatum(probleem.gemeld_op)}`}
          </p>
          {probleem.aantal_meldingen > 1 && <p style={tekst}>Reported {probleem.aantal_meldingen} times</p>}
          {weg && !captainVast && <p style={{ ...tekst, color: '#9A3412' }}>{captainHint}</p>}
          {captainVast && <p style={tekst}>The captain can no longer be changed: {vastReden[captainVast]}.</p>}
          <div className="actie-knoppen" style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '10px', marginTop: '6px' }}>
            {primair && captainKnop}
            <button type="button" onClick={losOp} disabled={knopUit} style={knop(false, knopUit)}>
              {bezig ? 'Saving...' : 'Mark as solved'}
            </button>
            {!primair && captainKnop}
          </div>
        </div>
      ) : toonHint && (
        <div style={{ background: '#FFFBEB', border: '1px solid #FDE68A', borderRadius: '8px', padding: '12px 14px', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <p style={{ margin: 0, color: '#854D0E', fontSize: '13px' }}>{captainHint}</p>
          {captainKnop && <div className="actie-knoppen" style={{ display: 'flex', flexWrap: 'wrap', gap: '10px' }}>{captainKnop}</div>}
        </div>
      )}

      {kiezen && (
        <CaptainWijzigen wedstrijdId={wedstrijdId} groepId={groepId} alleenLezen={alleenLezen}
          onGewijzigd={captainGewijzigd} onSluit={() => onKiezen(false)} />
      )}

      {fout && <p role="alert" style={{ margin: 0, color: '#DC2626', fontSize: '13px', fontWeight: 600 }}>{fout}</p>}
      {melding && <p role="status" style={{ margin: 0, color: '#166534', fontSize: '13px', fontWeight: 600 }}>{melding}</p>}
      {waarschuwing && (
        <p role="status" style={{ margin: 0, padding: '8px 12px', background: '#FEF9C3', border: '1px solid #FDE68A', borderRadius: '6px', color: '#854D0E', fontSize: '13px' }}>{waarschuwing}</p>
      )}
    </div>
  )
}
