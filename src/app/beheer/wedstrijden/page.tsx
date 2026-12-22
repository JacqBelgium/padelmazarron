'use client'

import React, { useEffect, useState } from 'react'
import { createClient } from '@/lib/supabase/client'
import { useDemo } from '@/lib/useDemo'
import type { Wedstrijd } from '@/types/database'
import { aantalRondesVan } from '@/lib/wedstrijd-instellingen'

// The number of existing rounds comes along with the competition (embedded count).
type WedstrijdMetRondes = Wedstrijd & { rondes?: { count: number }[] }
import { competitieStatusLabel } from '@/lib/labels'
import { CompetitieNaam } from '@/components/TestBadge'
import TenantNav from '@/components/TenantNav'
import { useTenantContext } from '@/lib/TenantContext'
import { laadProbleemAantallen, problemenTekst } from '@/lib/problemen-weergave'

export default function WedstrijdenPage() {
  const [wedstrijden, setWedstrijden] = useState<WedstrijdMetRondes[]>([])
  const [laden, setLaden] = useState(true)
  // Open court problems per competition of this organization (one request for the whole list).
  const [problemen, setProblemen] = useState<Record<string, number>>({})
  const supabase = createClient()
  const { primaryColor, secondaryColor, naam: organisatieNaam } = useTenantContext()
  const { isDemo } = useDemo()

  useEffect(() => { laadWedstrijden(); laadProbleemAantallen().then(setProblemen) }, [])

  async function laadWedstrijden() {
    try {
      const { data: { user } } = await supabase.auth.getUser()
      if (!user) {
        setWedstrijden([])
        return
      }

      const { data: gebruiker, error: gebruikerError } = await supabase
        .from('gebruikers')
        .select('club_id')
        .eq('auth_id', user.id)
        .single()

      if (gebruikerError || !gebruiker?.club_id) {
        if (gebruikerError) console.error('Could not load user club:', gebruikerError)
        setWedstrijden([])
        return
      }

      const { data, error } = await supabase
        .from('wedstrijden')
        .select('*, rondes(count)')
        .eq('club_id', gebruiker.club_id)
        .order('created_at', { ascending: false })

      if (error) console.error('Could not load competitions:', error)
      setWedstrijden(data ?? [])
    } catch (error) {
      console.error('Could not load competitions:', error)
      setWedstrijden([])
    } finally {
      setLaden(false)
    }
  }

  const statusKleur = (status: string) => {
    if (status === 'Actief') return { bg: '#DCFCE7', color: '#166534' }
    if (status === 'Afgesloten') return { bg: '#F1F5F9', color: '#475569' }
    return { bg: '#FEF9C3', color: '#854D0E' }
  }


  if (laden) return (
    <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: primaryColor }}>
      <div style={{ color: secondaryColor }}>Loading...</div>
    </div>
  )

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      <TenantNav back={{ href: '/beheer', label: 'Dashboard' }} />


      <div style={{ background: primaryColor, padding: '32px', borderTop: '1px solid rgba(255,255,255,0.05)' }}>
        <div style={{ maxWidth: '900px', margin: '0 auto', display: 'flex', justifyContent: 'space-between', alignItems: 'flex-end' }}>
          <div>
            <p style={{ color: secondaryColor, fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}>{organisatieNaam}</p>
            <h1 style={{ color: '#ffffff', fontSize: '28px', fontWeight: 900, letterSpacing: '-1px', margin: 0 }}>Competitions</h1>
          </div>
          {!isDemo && (
            <a href="/beheer/wedstrijden/nieuw" style={{ background: secondaryColor, color: primaryColor, padding: '10px 24px', borderRadius: '8px', textDecoration: 'none', fontWeight: 700, fontSize: '14px' }}>
              + New competition
            </a>
          )}
        </div>
      </div>

      <div style={{ maxWidth: '900px', margin: '0 auto', padding: '40px 32px' }}>
        {wedstrijden.length === 0 ? (
          <div className="wedstrijd-empty-state" style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '60px', textAlign: 'center' }}>
            <p style={{ color: '#9CA3AF', marginBottom: '20px' }}>No competitions yet.</p>
            {!isDemo && (
              <a href="/beheer/wedstrijden/nieuw" style={{ background: secondaryColor, color: primaryColor, padding: '10px 24px', borderRadius: '8px', textDecoration: 'none', fontWeight: 700 }}>
                Create first competition
              </a>
            )}
          </div>
        ) : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
            {wedstrijden.map(w => {
              const s = statusKleur(w.status)
              return (
                <div key={w.id} style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', padding: '24px', display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: '12px' }}>
                  <div style={{ minWidth: 0 }}>
                    <h3 style={{ color: primaryColor, fontWeight: 800, fontSize: '16px', margin: '0 0 6px 0' }}><CompetitieNaam naam={w.naam} /></h3>
                    <p style={{ color: '#9CA3AF', fontSize: '13px', margin: 0 }}>
                      {w.datum_van} · {aantalRondesVan(w, w.rondes?.[0]?.count ?? 0)} rounds · {w.max_deelnemers} participants
                    </p>
                  </div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '16px' }}>
                    {problemen[w.id] > 0 && (
                      <span style={{ background: '#FEE2E2', color: '#B91C1C', padding: '4px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 700 }}>
                        {problemenTekst(problemen[w.id])}
                      </span>
                    )}
                    <span style={{ background: s.bg, color: s.color, padding: '4px 12px', borderRadius: '20px', fontSize: '12px', fontWeight: 600 }}>
                      {competitieStatusLabel(w.status)}
                    </span>
                    <a href={`/beheer/wedstrijden/${w.id}`} style={{ color: '#1F5C99', textDecoration: 'none', fontSize: '13px', fontWeight: 600 }}>
                      {isDemo ? 'View →' : 'Manage →'}
                    </a>
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </div>

    </div>
  )
}