'use client'

import React, { useState } from 'react'
import Bevestiging from '@/components/Bevestiging'
import { useTenantContext } from '@/lib/TenantContext'
import type { Baanreservering } from '@/lib/baanreservering'
import { leesPrijs, prijsPerSpelerTekst, reserveringTekst, reserveringTijd } from '@/lib/reservering-weergave'

export interface LocatieKeuze { id: string; naam: string }

const ANDERS = 'anders'

type Velden = {
  datum: string
  tijd: string
  locatie: string // '' (none chosen), a location id, or ANDERS
  plaats: string
  baan: string
  prijs: string
  link: string
  notes: string
}

function leeg(locaties: LocatieKeuze[]): Velden {
  return { datum: '', tijd: '', locatie: locaties.length === 0 ? ANDERS : '', plaats: '', baan: '', prijs: '', link: '', notes: '' }
}

function uitReservering(r: Baanreservering, locaties: LocatieKeuze[]): Velden {
  const bekend = r.locatie_id && locaties.some(l => l.id === r.locatie_id)
  return {
    datum: r.datum?.slice(0, 10) ?? '',
    tijd: reserveringTijd(r.starttijd),
    locatie: bekend ? (r.locatie_id as string) : ANDERS,
    plaats: bekend ? '' : r.plaats ?? '',
    baan: r.baan ?? '',
    prijs: r.prijs_totaal === null || r.prijs_totaal === undefined ? '' : Number(r.prijs_totaal).toFixed(2),
    link: r.booking_link ?? '',
    notes: r.opmerking ?? '',
  }
}

async function leesFout(response: Response) {
  try {
    const data = await response.json()
    if (typeof data?.fout === 'string' && data.fout) return data.fout as string
  } catch { /* no JSON body */ }
  return 'Something went wrong. Please try again.'
}

const tekstStijl = { color: '#6B7280', fontSize: '12px' }
const veldStijl = { width: '100%', maxWidth: '320px', padding: '6px 8px', border: '1px solid #E5E7EB', borderRadius: '6px', fontSize: '14px', background: '#ffffff', boxSizing: 'border-box' as const }
const labelStijl = { display: 'block', color: '#4B5563', fontSize: '12px', fontWeight: 700, marginBottom: '4px' }
const linkKnop = { width: 'auto', background: 'none', border: 'none', padding: 0, fontSize: '13px', fontWeight: 700 }

// Court reservation of one match on the admin round page. alleenLezen: demo user or closed round
// (everything visible, every button disabled). The server checks the same and more.
export default function BaanReservering({ wedstrijdId, groepId, reservering, locaties, alleenLezen, rondeStart, rondeEind, onGewijzigd }: {
  wedstrijdId: string
  groepId: string
  reservering: Baanreservering | null
  locaties: LocatieKeuze[]
  alleenLezen: boolean
  rondeStart: string | null
  rondeEind: string | null
  onGewijzigd: (reservering: Baanreservering) => void
}) {
  const { primaryColor, secondaryColor } = useTenantContext()
  const [open, setOpen] = useState(false)
  const [velden, setVelden] = useState<Velden>(() => leeg(locaties))
  const [bezig, setBezig] = useState(false)
  const [annuleerVraag, setAnnuleerVraag] = useState(false)
  const [fout, setFout] = useState('')
  const [succes, setSucces] = useState('')

  const actief = reservering?.status === 'gereserveerd' ? reservering : null
  const zet = (veld: keyof Velden) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setVelden(v => ({ ...v, [veld]: e.target.value }))

  function openFormulier(bewerken: boolean) {
    setVelden(bewerken && actief ? uitReservering(actief, locaties) : leeg(locaties))
    setFout('')
    setSucces('')
    setAnnuleerVraag(false)
    setOpen(true)
  }

  function sluitFormulier() {
    setVelden(leeg(locaties))
    setFout('')
    setOpen(false)
  }

  async function bewaar(e: React.FormEvent) {
    e.preventDefault()
    if (alleenLezen) return
    setBezig(true)
    setFout('')
    setSucces('')
    try {
      const anders = velden.locatie === ANDERS
      const response = await fetch(`/api/wedstrijden/${wedstrijdId}/reserveringen/${groepId}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datum: velden.datum,
          starttijd: velden.tijd.trim(),
          locatie_id: anders ? null : velden.locatie || null,
          plaats: anders ? velden.plaats : null,
          baan: velden.baan,
          prijs_totaal: velden.prijs,
          booking_link: velden.link,
          opmerking: velden.notes,
        }),
      })
      if (!response.ok) { setFout(await leesFout(response)); return }
      const data = await response.json()
      onGewijzigd(data.reservering)
      setSucces('Reservation saved.')
      setVelden(leeg(locaties))
      setOpen(false)
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setBezig(false)
    }
  }

  async function annuleerReservering() {
    if (alleenLezen) return
    setBezig(true)
    setFout('')
    setSucces('')
    try {
      const response = await fetch(`/api/wedstrijden/${wedstrijdId}/reserveringen/${groepId}`, { method: 'DELETE' })
      if (!response.ok) { setFout(await leesFout(response)); return }
      const data = await response.json()
      onGewijzigd(data.reservering)
      setSucces('Reservation cancelled.')
    } catch {
      setFout('Something went wrong. Please try again.')
    } finally {
      setBezig(false)
      setAnnuleerVraag(false)
    }
  }

  const knopUit = alleenLezen || bezig
  const hoofdKnop = {
    width: 'auto', background: secondaryColor, color: primaryColor, padding: '6px 16px', borderRadius: '6px', border: 'none',
    fontWeight: 700, fontSize: '12px', cursor: knopUit ? 'not-allowed' : 'pointer', opacity: knopUit ? 0.6 : 1,
  }
  const perSpeler = prijsPerSpelerTekst(leesPrijs(velden.prijs))

  return (
    <div style={{ borderTop: '1px solid #F3F4F6', marginTop: '14px', paddingTop: '12px' }}>
      <p style={{ color: primaryColor, fontWeight: 800, fontSize: '13px', margin: '0 0 6px 0' }}>Court reservation</p>

      {!open && (
        actief ? (
          <div style={{ fontSize: '14px', color: '#374151' }}>
            <p style={{ margin: 0 }}>{reserveringTekst(actief)}</p>
            {prijsPerSpelerTekst(actief.prijs_totaal) && (
              <p style={{ ...tekstStijl, margin: '2px 0 0 0' }}>{prijsPerSpelerTekst(actief.prijs_totaal)}</p>
            )}
            {actief.booking_link && (
              <p style={{ margin: '2px 0 0 0', fontSize: '13px' }}>
                <a href={actief.booking_link} target="_blank" rel="noopener noreferrer" style={{ color: '#1F5C99' }}>Booking link</a>
              </p>
            )}
            {actief.opmerking && (
              <p style={{ ...tekstStijl, margin: '2px 0 0 0', whiteSpace: 'pre-line', overflowWrap: 'anywhere' }}>{actief.opmerking}</p>
            )}
            <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', gap: '16px', marginTop: '8px' }}>
              <button type="button" onClick={() => openFormulier(true)} disabled={knopUit}
                style={{ ...linkKnop, color: '#1F5C99', cursor: knopUit ? 'not-allowed' : 'pointer', opacity: knopUit ? 0.6 : 1 }}>
                Edit
              </button>
              <button type="button" onClick={() => { setAnnuleerVraag(true); setFout(''); setSucces('') }} disabled={knopUit || annuleerVraag}
                style={{ ...linkKnop, color: '#DC2626', cursor: knopUit ? 'not-allowed' : 'pointer', opacity: knopUit ? 0.6 : 1 }}>
                Cancel reservation
              </button>
            </div>
            {annuleerVraag && (
              <Bevestiging
                vraag="Cancel this court reservation?"
                details="The reservation is marked as cancelled. You can add a new one afterwards."
                bevestigTekst="Cancel reservation"
                gevaarlijk
                bezig={bezig}
                onBevestig={annuleerReservering}
                onAnnuleer={() => setAnnuleerVraag(false)}
              />
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <span style={{ fontSize: '14px', color: '#6B7280' }}>{reservering?.status === 'geannuleerd' ? 'Cancelled' : 'Not reserved'}</span>
            <button type="button" onClick={() => openFormulier(false)} disabled={knopUit} style={hoofdKnop}>Add reservation</button>
          </div>
        )
      )}

      {open && (
        <form onSubmit={bewaar} style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
          <div>
            <label htmlFor={`res-datum-${groepId}`} style={labelStijl}>Date *</label>
            <input id={`res-datum-${groepId}`} type="date" required value={velden.datum} onChange={zet('datum')}
              min={rondeStart?.slice(0, 10) ?? undefined} max={rondeEind?.slice(0, 10) ?? undefined} style={veldStijl} />
          </div>
          <div>
            <label htmlFor={`res-tijd-${groepId}`} style={labelStijl}>Time * <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(24-hour, HH:MM)</span></label>
            <input id={`res-tijd-${groepId}`} type="text" inputMode="numeric" required placeholder="HH:MM" maxLength={5}
              pattern="([01][0-9]|2[0-3]):[0-5][0-9]" title="Use HH:MM, 24-hour"
              value={velden.tijd} onChange={zet('tijd')} style={veldStijl} />
          </div>
          <div>
            <label htmlFor={`res-locatie-${groepId}`} style={labelStijl}>Location *</label>
            <select id={`res-locatie-${groepId}`} required value={velden.locatie} onChange={zet('locatie')} style={veldStijl}>
              {locaties.length > 0 && <option value="">Choose a location</option>}
              {locaties.map(l => <option key={l.id} value={l.id}>{l.naam}</option>)}
              <option value={ANDERS}>Other (type a name)</option>
            </select>
            {velden.locatie === ANDERS && (
              <input aria-label="Place" type="text" required minLength={2} maxLength={200} placeholder="Name of the place"
                value={velden.plaats} onChange={zet('plaats')} style={{ ...veldStijl, marginTop: '6px' }} />
            )}
          </div>
          <div>
            <label htmlFor={`res-baan-${groepId}`} style={labelStijl}>Court <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(optional)</span></label>
            <input id={`res-baan-${groepId}`} type="text" maxLength={30} value={velden.baan} onChange={zet('baan')} style={veldStijl} />
          </div>
          <div>
            <label htmlFor={`res-prijs-${groepId}`} style={labelStijl}>Total price <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(optional, €)</span></label>
            <input id={`res-prijs-${groepId}`} type="text" inputMode="decimal" maxLength={7} placeholder="Amount in €"
              value={velden.prijs} onChange={zet('prijs')} style={veldStijl} />
            {perSpeler && <p style={{ ...tekstStijl, margin: '4px 0 0 0' }}>{perSpeler}</p>}
          </div>
          <div>
            <label htmlFor={`res-link-${groepId}`} style={labelStijl}>Booking link <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(optional), such as a Playtomic match link</span></label>
            <input id={`res-link-${groepId}`} type="text" inputMode="url" maxLength={500} placeholder="https://" value={velden.link} onChange={zet('link')} style={veldStijl} />
          </div>
          <div>
            <label htmlFor={`res-notes-${groepId}`} style={labelStijl}>Notes <span style={{ color: '#9CA3AF', fontWeight: 400 }}>(optional)</span></label>
            <textarea id={`res-notes-${groepId}`} maxLength={500} rows={2} value={velden.notes} onChange={zet('notes')}
              style={{ ...veldStijl, resize: 'vertical', fontFamily: 'inherit' }} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
            <button type="submit" disabled={knopUit} style={hoofdKnop}>{bezig ? 'Saving...' : 'Save'}</button>
            <button type="button" onClick={sluitFormulier} disabled={bezig}
              style={{ ...linkKnop, color: '#6B7280', fontWeight: 600, cursor: 'pointer' }}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {fout && (
        <div role="alert" style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '10px 14px', marginTop: '10px', color: '#B91C1C', fontSize: '13px' }}>
          {fout}
        </div>
      )}
      {succes && (
        <div role="status" style={{ background: '#F0FDF4', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '10px 14px', marginTop: '10px', color: '#15803D', fontSize: '13px' }}>
          {succes}
        </div>
      )}
    </div>
  )
}
