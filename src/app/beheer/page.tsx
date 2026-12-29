'use client'

import React, { useEffect, useMemo, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useRouter } from 'next/navigation'
import TenantNav from '@/components/TenantNav'
import { useTenantContext } from '@/lib/TenantContext'
import { laadProbleemAantallen, problemenTekst } from '@/lib/problemen-weergave'
import { laadPlaatsVrij, plaatsVrijTekst } from '@/lib/wachtlijst-weergave'
import { laadStopActies, stopGestoptTekst, stopOpenTekst } from '@/lib/stop-verzoeken-weergave'

export default function BeheerPage() {
  const [actieveWedstrijdId, setActieveWedstrijdId] = useState<string | null>(null)
  const [laden, setLaden] = useState(true)
  // Competitions of this organization with open court problems: name and number. Empty: no card.
  const [actieNodig, setActieNodig] = useState<{ id: string; naam: string; aantal: number }[]>([])
  // Concept competitions with a free place and players on the waiting list (not demo/test). Counts only.
  const [plaatsVrij, setPlaatsVrij] = useState<{ id: string; naam: string; wachtlijst: number }[]>([])
  // Actief competitions with requests to leave, or stopped players with matches in an open round (not demo/test).
  const [stopRegels, setStopRegels] = useState<{ sleutel: string; id: string; tekst: string }[]>([])
  const router = useRouter()
  const supabase = useMemo(() => createClient(), [])
  const { primaryColor, secondaryColor, naam, laden: tenantLaden } = useTenantContext()

  useEffect(() => {
    async function laadClubgegevens() {
      try {
        const { data: { user } } = await supabase.auth.getUser()
        if (!user) {
          router.push('/login')
          return
        }


        const { data: gebruiker } = await supabase
          .from('gebruikers')
          .select('club_id')
          .eq('auth_id', user.id)
          .single()

        if (gebruiker?.club_id) {
          const { data: wedstrijd } = await supabase
            .from('wedstrijden')
            .select('id')
            .eq('club_id', gebruiker.club_id)
            .eq('status', 'Actief')
            .limit(1)
            .maybeSingle()

          setActieveWedstrijdId(wedstrijd?.id ?? null)

          const [aantallen, vrij, stop] = await Promise.all([laadProbleemAantallen(), laadPlaatsVrij(), laadStopActies()])
          setStopRegels(Object.entries(stop)
            .sort(([, a], [, b]) => a.naam.localeCompare(b.naam))
            .flatMap(([id, w]) => [
              ...w.open.map(naam => ({ sleutel: `open-${id}-${naam}`, id, tekst: stopOpenTekst(naam, w.naam) })),
              ...w.gestopt.map(g => ({ sleutel: `gestopt-${id}-${g.naam}`, id, tekst: `${w.naam}: ${stopGestoptTekst(g.naam, g.aantal)}` })),
            ]))
          setPlaatsVrij(Object.entries(vrij)
            .map(([id, w]) => ({ id, naam: w.naam, wachtlijst: w.wachtlijst }))
            .sort((a, b) => a.naam.localeCompare(b.naam)))
          const ids = Object.keys(aantallen)
          if (ids.length > 0) {
            const { data: namen } = await supabase
              .from('wedstrijden')
              .select('id, naam')
              .eq('club_id', gebruiker.club_id)
              .in('id', ids)
            setActieNodig((namen ?? [])
              .map(w => ({ id: w.id as string, naam: (w.naam as string | null) ?? 'Competition', aantal: aantallen[w.id as string] ?? 0 }))
              .filter(w => w.aantal > 0)
              .sort((a, b) => b.aantal - a.aantal || a.naam.localeCompare(b.naam)))
          }
        } else {
          setActieveWedstrijdId(null)
        }
      } catch (error) {
        console.error('Could not load club details:', error)
      } finally {
        setLaden(false)
      }
    }

    void laadClubgegevens()
  }, [router, supabase])

  async function uitloggen() {
    await supabase.auth.signOut()
    router.push('/login')
  }

  if (laden || tenantLaden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      {/* Nav */}
      <TenantNav>
        <a href="/beheer/spelers" style={{ color: secondaryColor, textDecoration: 'none', fontSize: '13px', fontWeight: 600 }}>
          Players
        </a>
        <a href="/beheer/profiel" style={{ color: secondaryColor, textDecoration: 'none', fontSize: '13px', fontWeight: 600 }}>
          Change password
        </a>
        <button
          onClick={uitloggen}
          style={{ background: 'transparent', border: '1px solid rgba(255,255,255,0.2)', color: 'rgba(255,255,255,0.6)', padding: '6px 16px', borderRadius: '6px', fontSize: '13px', cursor: 'pointer' }}
        >
          Sign out
        </button>
      </TenantNav>

      {/* Header */}
      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto' }}>
          <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}>Dashboard</p>
          <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: 0 }}>{naam}</h1>
        </div>
      </div>

      {/* Cards */}
      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '40px 32px' }}>
        {(actieNodig.length > 0 || plaatsVrij.length > 0 || stopRegels.length > 0) && (
          <div className="actie-nodig-kaart" style={{ background: '#ffffff', border: '1px solid #FECACA', borderRadius: '12px', padding: '20px 24px', marginBottom: '20px' }}>
            <h2 style={{ color: '#B91C1C', fontWeight: 800, fontSize: '16px', margin: '0 0 10px 0' }}>Action needed</h2>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: '8px' }}>
              {actieNodig.map(w => (
                <li key={w.id}>
                  <a href={`/beheer/wedstrijden/${w.id}`} style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '8px 12px', textDecoration: 'none', color: primaryColor, fontWeight: 700, fontSize: '14px' }}>
                    <span style={{ overflowWrap: 'anywhere', minWidth: 0 }}>{w.naam}</span>
                    <span style={{ background: '#FEE2E2', color: '#B91C1C', padding: '2px 10px', borderRadius: '20px', fontSize: '12px', fontWeight: 700 }}>{problemenTekst(w.aantal)}</span>
                  </a>
                </li>
              ))}
              {stopRegels.map(r => (
                <li key={r.sleutel}>
                  <a href={`/beheer/wedstrijden/${r.id}#stop-verzoeken`} style={{ display: 'block', textDecoration: 'none', color: primaryColor, fontWeight: 700, fontSize: '14px', overflowWrap: 'anywhere' }}>
                    {r.tekst}
                  </a>
                </li>
              ))}
              {plaatsVrij.map(w => (
                <li key={`vrij-${w.id}`}>
                  <a href={`/beheer/wedstrijden/${w.id}#uitnodigen`} style={{ display: 'block', textDecoration: 'none', color: primaryColor, fontWeight: 700, fontSize: '14px', overflowWrap: 'anywhere' }}>
                    {plaatsVrijTekst(w.naam, w.wachtlijst)}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        )}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))', gap: '20px' }}>

          <a href="/beheer/spelers" style={{ textDecoration: 'none' }}>
            <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '28px', cursor: 'pointer' }}>
              <div style={{ fontSize: '32px', marginBottom: '16px' }}>👥</div>
              <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '6px' }}>Players</h3>
              <p style={{ color: '#9CA3AF', fontSize: '14px', margin: 0 }}>Manage the players of your organization</p>
            </div>
          </a>

          <a href="/beheer/wedstrijden" style={{ textDecoration: 'none' }}>
            <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '28px', cursor: 'pointer' }}>
              <div style={{ fontSize: '32px', marginBottom: '16px' }}>🏆</div>
              <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '6px' }}>Competitions</h3>
              <p style={{ color: '#9CA3AF', fontSize: '14px', margin: 0 }}>Schedule and rounds</p>
            </div>
          </a>

          <a href="/beheer/locaties" style={{ textDecoration: 'none' }}>
            <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '28px', cursor: 'pointer' }}>
              <div style={{ fontSize: '32px', marginBottom: '16px' }}>📍</div>
              <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '6px' }}>Locations</h3>
              <p style={{ color: '#9CA3AF', fontSize: '14px', margin: 0 }}>Venues and their contact details</p>
            </div>
          </a>

          {actieveWedstrijdId ? (
            <a href={`/beheer/wedstrijden/${actieveWedstrijdId}/stand`} style={{ textDecoration: 'none' }}>
              <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '28px', cursor: 'pointer' }}>
                <div style={{ fontSize: '32px', marginBottom: '16px' }}>📊</div>
                <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '6px' }}>Standings</h3>
                <p style={{ color: '#9CA3AF', fontSize: '14px', margin: 0 }}>View the current standings for men and women</p>
              </div>
            </a>
          ) : (
            <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '28px' }}>
              <div style={{ fontSize: '32px', marginBottom: '16px' }}>📊</div>
              <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '6px' }}>Standings</h3>
              <p style={{ color: '#9CA3AF', fontSize: '14px', margin: 0 }}>No active competition</p>
            </div>
          )}

          <a href="/beheer/instellingen" style={{ textDecoration: 'none' }}>
            <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '28px', cursor: 'pointer' }}>
              <div style={{ fontSize: '32px', marginBottom: '16px' }}>⚙️</div>
              <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', marginBottom: '6px' }}>Settings</h3>
              <p style={{ color: '#9CA3AF', fontSize: '14px', margin: 0 }}>Organization name, colors and logo</p>
            </div>
          </a>

        </div>
      </div>

    </div>
  )
}