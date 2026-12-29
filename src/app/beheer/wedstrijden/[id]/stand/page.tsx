'use client'

import React, { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useParams } from 'next/navigation'
import { useDemo } from '@/lib/useDemo'
import TenantNav from '@/components/TenantNav'
import { CompetitieNaam } from '@/components/TestBadge'
import { useTenantContext } from '@/lib/TenantContext'
import { forfaitTekst, forfaitTitel, geenTotalen, inStand, rangschik, STAND_STATUSSEN, telPunten, type PuntRij } from '@/lib/stand'
import { soortVan } from '@/lib/competitie-soort'
import { competitieSoortLabel } from '@/lib/labels'

interface StandRij {
  speler_id: string; naam: string
  totaal_games: number; totaal_sets: number; rondes_gespeeld: number; forfaits: number; positie: number
}

export default function PuntenstandPage() {
  const [rijen, setRijen] = useState<StandRij[]>([])
  const [titel, setTitel] = useState('')
  const [wedstrijdNaam, setWedstrijdNaam] = useState('')
  // Initiator's name (admin page only; never on the public standings or the PDF). Empty when unknown.
  const [initiator, setInitiator] = useState('')
  const [laden, setLaden] = useState(true)
  const [berekenen, setBerekenen] = useState(false)
  const [bericht, setBericht] = useState('')
  const params = useParams()
  const supabase = createClient()
  const { primaryColor, secondaryColor } = useTenantContext()
  const { isDemo } = useDemo()
  const id = params.id as string

  useEffect(() => { laadData(); laadInitiator() }, [])

  // Without an initiator, without access or on any error the line is simply left out.
  async function laadInitiator() {
    try {
      const response = await fetch(`/api/wedstrijden/${id}/initiator`, { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      if (typeof data?.initiator === 'string') setInitiator(data.initiator)
    } catch {
      // Leave the line out.
    }
  }

  async function laadData() {
    const { data: wedstrijd } = await supabase.from('wedstrijden').select('naam, competitie_soort').eq('id', id).maybeSingle()
    setWedstrijdNaam(wedstrijd?.naam ?? '')
    setTitel(competitieSoortLabel(soortVan(wedstrijd)))
    // Every confirmed participant is listed, and a stopped participant with results so far (lib/stand.ts inStand);
    // totals come from the punten rows (zeros when there are none).
    const [{ data: deelnemers }, { data: punten }] = await Promise.all([
      supabase
        .from('deelnames')
        .select('speler_id, uitnodiging_status, spelers(voornaam, achternaam)')
        .eq('wedstrijd_id', id)
        .in('uitnodiging_status', STAND_STATUSSEN),
      supabase
        .from('punten')
        .select('speler_id, games_gewonnen, set_gewonnen, ronde_id, afwezig')
        .eq('wedstrijd_id', id).eq('is_invaller', false),
    ])
    const totalen = telPunten((punten ?? []) as PuntRij[])
    const alle = ((deelnemers ?? []) as any[])
      .filter(d => d.spelers && inStand(d, totalen))
      .map(d => ({
        speler_id: d.speler_id as string,
        naam: `${d.spelers.voornaam} ${d.spelers.achternaam}`,
        ...(totalen.get(d.speler_id) ?? geenTotalen()),
      }))
    // One list with every participant, titled by the competition type (Men, Women or Everyone).
    setRijen(rangschik(alle))
    setLaden(false)
  }

  async function herbereken() {
    if (isDemo) return
    setBerekenen(true); setBericht('')
    const response = await fetch('/api/punten/bereken', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wedstrijd_id: id }),
    })
    const data = await response.json()
    if (data.succes) { setBericht(`✓ ${data.sets_verwerkt} matches processed.`); laadData() }
    else setBericht(`⚠ ${data.fout}`)
    setBerekenen(false)
  }

  // Never an empty group: without participants only a short message is shown, without a heading.
  function StandTabel({ rijen, titel }: { rijen: StandRij[], titel: string }) {
    if (rijen.length === 0) return <p style={{ color: '#9CA3AF', fontSize: '14px' }}>No participants yet.</p>
    return (
      <div style={{ marginBottom: '32px' }}>
        <h2 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '12px' }}>{titel}</h2>
        <div className="beheer-table-scroll" style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: primaryColor }}>
                {['#', 'Player', 'Rounds', 'Matches won', 'Games', 'F'].map(h => (
                  <th key={h} style={{ padding: '10px 16px', textAlign: h === 'Player' ? 'left' : 'center', color: secondaryColor, fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rijen.map((rij, i) => (
                <tr key={rij.speler_id} style={{ borderBottom: '1px solid #F3F4F6', background: i % 2 === 0 ? '#ffffff' : '#F9FAFB' }}>
                  <td style={{ padding: '12px 16px', textAlign: 'center', fontWeight: 800, color: '#9CA3AF', fontSize: '14px' }}>{rij.positie}</td>
                  <td style={{ padding: '12px 16px', fontWeight: 600, color: primaryColor, fontSize: '14px' }}>{rij.naam}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'center', color: '#6B7280', fontSize: '14px' }}>{rij.rondes_gespeeld}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'center', color: '#6B7280', fontSize: '14px' }}>{rij.totaal_sets}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'center', fontWeight: 800, color: '#1F5C99', fontSize: '16px' }}>{rij.totaal_games}</td>
                  <td title={forfaitTitel(rij.forfaits) || undefined} style={{ padding: '12px 16px', textAlign: 'center', color: '#DC2626', fontWeight: 700, fontSize: '13px', whiteSpace: 'nowrap' }}>{forfaitTekst(rij.forfaits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  if (laden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      <TenantNav back={{ href: `/beheer/wedstrijden/${id}`, label: 'Competition' }} />


      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}>Standings</p>
            <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: 0 }}><CompetitieNaam naam={wedstrijdNaam} /></h1>
            {initiator && <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: '14px', margin: '8px 0 0 0' }}>Initiator: {initiator}</p>}
          </div>
          {!isDemo && (
            <button onClick={herbereken} disabled={berekenen} style={{ background: secondaryColor, color: primaryColor, padding: '10px 24px', borderRadius: '8px', border: 'none', fontWeight: 700, fontSize: '14px', cursor: 'pointer' }}>
              {berekenen ? 'Calculating...' : '🔄 Recalculate'}
            </button>
          )}
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '32px' }}>
        {bericht && (
          <div style={{ background: '#DCFCE7', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '12px 16px', marginBottom: '24px', color: '#166534', fontSize: '14px', fontWeight: 600 }}>
            {bericht}
          </div>
        )}
        <StandTabel rijen={rijen} titel={`🏆 ${titel}`} />
      </div>

    </div>
  )
}