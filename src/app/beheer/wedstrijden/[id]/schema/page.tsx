'use client'

import React, { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useParams } from 'next/navigation'
import TenantNav from '@/components/TenantNav'
import { useTenantContext } from '@/lib/TenantContext'
import { useDemo } from '@/lib/useDemo'
import Bevestiging from '@/components/Bevestiging'
import { CompetitieNaam } from '@/components/TestBadge'
import { captainTekst, heeftUitkomst,invallersTekst, kanUitslagenInvoeren, laadMatches, periode, rondeStatusLabel, teamsTekst, uitkomstTekst, type MatchInfo } from '@/lib/ronde-weergave'
import type { Baanreservering } from '@/lib/baanreservering'
import { reserveringTekst } from '@/lib/reservering-weergave'
import { laadOpenProblemen, problemenTekst } from '@/lib/problemen-weergave'

interface RondeInfo {
  id: string; ronde_nummer: number; status: string
  start_datum: string | null; eind_datum: string | null
  matches: MatchInfo[]
}

export default function SchemaOverzichtPage() {
  const [rondes, setRondes] = useState<RondeInfo[]>([])
  const [wedstrijdNaam, setWedstrijdNaam] = useState('')
  const [laden, setLaden] = useState(true)
  const [alertBezig, setAlertBezig] = useState<string | null>(null)
  const [bericht, setBericht] = useState('')
  // Round whose reminder confirmation is open.
  const [herinneringVoor, setHerinneringVoor] = useState<string | null>(null)
  const [laadFout, setLaadFout] = useState('')
  // Active court reservations per match (groep id); read only on this page.
  const [reserveringen, setReserveringen] = useState<Record<string, Baanreservering>>({})
  // Matches (groep ids) with an open court problem; admin page only, never on the public schedule.
  const [metProbleem, setMetProbleem] = useState<Set<string>>(new Set())
  const params = useParams()
  const supabase = createClient()
  const { primaryColor, secondaryColor } = useTenantContext()
  const { isDemo } = useDemo()
  const wedstrijdId = params.id as string

  // Link text says what the round page offers for this round and this user.
  function rondeLinkTekst(status: string) {
    if (status === 'Gepland') return 'View round →'
    return kanUitslagenInvoeren(status, isDemo) ? 'Enter results →' : 'View results →'
  }

  useEffect(() => { laadSchema(); laadReserveringen(); laadProblemen() }, [])

  async function laadProblemen() {
    const open = await laadOpenProblemen(wedstrijdId)
    if (open) setMetProbleem(new Set(open.map(p => p.groep_id)))
  }

  async function laadReserveringen() {
    try {
      const response = await fetch(`/api/wedstrijden/${wedstrijdId}/reserveringen`, { cache: 'no-store' })
      if (!response.ok) return
      const data = await response.json()
      const perGroep: Record<string, Baanreservering> = {}
      for (const r of (Array.isArray(data.reserveringen) ? data.reserveringen : []) as Baanreservering[]) {
        if (r.status === 'gereserveerd') perGroep[r.groep_id] = r
      }
      setReserveringen(perGroep)
    } catch { /* without reservations the schedule shows no court lines */ }
  }

  async function laadSchema() {
    const { data: wedstrijd } = await supabase.from('wedstrijden').select('naam').eq('id', wedstrijdId).maybeSingle()
    setWedstrijdNaam(wedstrijd?.naam ?? '')
    const { data: rondesData, error: rondesFout } = await supabase
      .from('rondes')
      .select('id, ronde_nummer, status, start_datum, eind_datum')
      .eq('wedstrijd_id', wedstrijdId)
      .order('ronde_nummer')
    if (rondesFout || !rondesData) { setLaadFout('Could not load the schedule.'); setLaden(false); return }

    const { matches, fout } = await laadMatches(supabase, rondesData.map(r => r.id))
    if (fout) setLaadFout('Could not load the matches.')
    setRondes(rondesData.map(r => ({ ...r, matches: matches.filter(m => m.ronde_id === r.id) })))
    setLaden(false)
  }

  // Same rule as the reminder route: matches without an outcome or complete score, and every player in
  // them (deduplicated). Players without an email address are skipped by the route; their email is not loaded here.
  function herinneringOntvangers(ronde: RondeInfo) {
    const zonderUitslag = ronde.matches.filter(m => !heeftUitkomst(m))
    const spelers = new Set(zonderUitslag.flatMap(m => m.spelers.map(sp => sp.id)))
    return { matches: zonderUitslag.length, spelers: spelers.size }
  }

  // 'Send reminder' only for an Open round with at least one match without a result (the route checks the same).
  function magHerinneren(ronde: RondeInfo) {
    return !isDemo && ronde.status === 'Open' && herinneringOntvangers(ronde).matches > 0
  }

  async function stuurAlert(rondeId: string, rondeNummer: number) {
    if (isDemo) return
    setHerinneringVoor(null)
    setAlertBezig(rondeId); setBericht('')
    const response = await fetch('/api/alerts/stuur', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ wedstrijd_id: wedstrijdId, ronde_id: rondeId }),
    })
    const data = await response.json()
    if (data.succes) setBericht(`✓ Round ${rondeNummer}: ${data.emails_verzonden} reminders sent for ${data.groepen_zonder_uitslag} matches without results.`)
    else if (data.bericht) setBericht(`✓ Round ${rondeNummer}: ${data.bericht}`)
    else setBericht(`⚠ ${data.fout ?? 'Something went wrong. Please try again.'}`)
    setAlertBezig(null)
  }

  if (laden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      <TenantNav back={{ href: `/beheer/wedstrijden/${wedstrijdId}`, label: 'Competition' }} />

      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
          <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}><CompetitieNaam naam={wedstrijdNaam} /></p>
          <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: 0 }}>Schedule</h1>
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '32px' }}>
        {bericht && (
          <div style={{ background: '#DCFCE7', border: '1px solid #BBF7D0', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px', color: '#166534', fontSize: '14px', fontWeight: 600 }}>
            {bericht}
          </div>
        )}

        {laadFout && (
          <div style={{ background: '#FEF2F2', border: '1px solid #FECACA', borderRadius: '8px', padding: '12px 16px', marginBottom: '16px', color: '#DC2626', fontSize: '14px' }}>
            ⚠ {laadFout}
          </div>
        )}

        {rondes.map(ronde => (
          <div key={ronde.id} style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', marginBottom: '16px', overflow: 'hidden' }}>
            <div style={{ background: primaryColor, padding: '12px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '12px' }}>
                <h2 style={{ color: '#ffffff', fontWeight: 700, fontSize: '14px', margin: 0 }}>Round {ronde.ronde_nummer}</h2>
                <a href={`/beheer/wedstrijden/${wedstrijdId}/rondes/${ronde.id}`} style={{ color: secondaryColor, fontWeight: 700, fontSize: '13px', textDecoration: 'none' }}>
                  {rondeLinkTekst(ronde.status)}
                </a>
                <span style={{ color: 'rgba(255,255,255,0.7)', fontSize: '12px' }}>{periode(ronde.start_datum, ronde.eind_datum)}</span>
                <span style={{ background: 'rgba(255,255,255,0.12)', color: '#ffffff', padding: '2px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 600 }}>{rondeStatusLabel(ronde.status)}</span>
                {(() => {
                  const aantal = ronde.matches.filter(m => metProbleem.has(m.id)).length
                  return aantal > 0 && (
                    <span style={{ background: '#FEE2E2', color: '#B91C1C', padding: '2px 10px', borderRadius: '20px', fontSize: '11px', fontWeight: 700 }}>{problemenTekst(aantal)}</span>
                  )
                })()}
              </div>
              {magHerinneren(ronde) && (
                <button
                  onClick={() => { setHerinneringVoor(ronde.id); setBericht('') }}
                  disabled={alertBezig === ronde.id || herinneringVoor === ronde.id}
                  style={{ background: 'rgba(232,197,71,0.15)', border: '1px solid rgba(232,197,71,0.3)', color: secondaryColor, padding: '6px 14px', borderRadius: '6px', fontSize: '12px', fontWeight: 600, cursor: 'pointer' }}
                >
                  {alertBezig === ronde.id ? 'Sending...' : '📧 Send reminder'}
                </button>
              )}
            </div>
            {magHerinneren(ronde) && herinneringVoor === ronde.id && (() => {
              const o = herinneringOntvangers(ronde)
              return (
                <div style={{ padding: '0 20px' }}>
                  <Bevestiging
                    vraag={`Send a reminder for Round ${ronde.ronde_nummer}?`}
                    competitie={wedstrijdNaam}
                    details={`An email goes to up to ${o.spelers} players in ${o.matches} ${o.matches === 1 ? 'match' : 'matches'} without results. Players without an email address are skipped. Emails cannot be taken back.`}
                    bezig={alertBezig === ronde.id}
                    onBevestig={() => stuurAlert(ronde.id, ronde.ronde_nummer)}
                    onAnnuleer={() => setHerinneringVoor(null)}
                  />
                </div>
              )
            })()}
            <div>
              {ronde.matches.map((match, i) => (
                <div key={match.id} style={{ display: 'grid', gridTemplateColumns: '90px 1fr auto', gap: '12px', padding: '12px 20px', borderBottom: '1px solid #F9FAFB', background: i % 2 === 0 ? '#ffffff' : '#FAFAFA', alignItems: 'center' }}>
                  <span style={{ fontSize: '12px', fontWeight: 700, color: '#1F5C99', display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: '4px' }}>
                    Match {match.baan_nummer}
                    {metProbleem.has(match.id) && (
                      <span style={{ background: '#FEE2E2', color: '#B91C1C', padding: '1px 8px', borderRadius: '20px', fontSize: '11px', fontWeight: 700 }}>Problem</span>
                    )}
                  </span>
                  <span style={{ fontSize: '14px', color: '#374151' }}>
                    {teamsTekst(match)}
                    {captainTekst(match) && (
                      <span style={{ display: 'block', fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>{captainTekst(match)}</span>
                    )}
                    {reserveringen[match.id] && (
                      <span style={{ display: 'block', fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>Reservation: {reserveringTekst(reserveringen[match.id])}</span>
                    )}
                    {match.invallers.length > 0 && (
                      <span style={{ display: 'block', fontSize: '12px', color: '#6B7280', marginTop: '2px' }}>{invallersTekst(match)}</span>
                    )}
                  </span>
                  <span style={{ fontSize: '14px', fontWeight: 700, color: !match.status || match.status === 'gepland' || match.status === 'gespeeld' ? '#166534' : '#9A3412', whiteSpace: 'nowrap' }}>
                    {uitkomstTekst(match)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        ))}
      </div>

    </div>
  )
}