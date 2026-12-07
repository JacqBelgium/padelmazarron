'use client'

import React, { useEffect, useState } from 'react'
import { FORFAIT_UITLEG, forfaitTekst, forfaitTitel } from '@/lib/stand'

interface StandRij {
  speler_id: string
  naam: string
  totaal_games: number
  totaal_sets: number
  rondes_gespeeld: number
  forfaits?: number
  positie: number
}

export default function PubliekeStandPage({ params }: { params: { id: string } }) {
  const [naam, setNaam] = useState('')
  // Name of the organization behind the competition (never the initiator's name).
  const [organisatie, setOrganisatie] = useState('')
  const [rijen, setRijen] = useState<StandRij[]>([])
  // Men, Women or Everyone (the competition type).
  const [titel, setTitel] = useState('')
  const [laden, setLaden] = useState(true)
  // Only true when the route sent the forfaits field (the initiator chose to show missed rounds).
  const [toonForfaits, setToonForfaits] = useState(false)
  const [gestart, setGestart] = useState(false)

  useEffect(() => {
    fetch(`/api/pdf/stand?wedstrijd_id=${params.id}`, { cache: 'no-store' })
      .then(r => r.json())
      .then(data => {
        setNaam(data.wedstrijd)
        setOrganisatie(data.organisatie ?? '')
        setRijen(data.rijen ?? [])
        setTitel(data.titel ?? '')
        setGestart(data.gestart === true)
        setToonForfaits((data.rijen ?? []).some((r: object) => 'forfaits' in r))
        setLaden(false)
      })
  }, [])

  const pdfKop = ['#', 'Player', 'Rounds', 'Matches won', 'Games', ...(toonForfaits ? ['F'] : [])]
  const pdfRij = (r: StandRij) => [r.positie, r.naam, r.rondes_gespeeld, r.totaal_sets, r.totaal_games, ...(toonForfaits ? [forfaitTekst(r.forfaits ?? 0)] : [])]

  async function downloadPdf() {
    const { jsPDF } = await import('jspdf')
    const { default: autoTable } = await import('jspdf-autotable')
    const doc = new jsPDF()
    const paginaHoogte = doc.internal.pageSize.getHeight()
    doc.setFontSize(16)
    doc.text(naam, 14, 20)
    doc.setFontSize(10)
    let y = 28
    if (organisatie) { doc.text(`Organized by ${organisatie}`, 14, y); y += 6 }
    doc.text(`Standings generated on ${new Date().toLocaleDateString('en-GB')}`, 14, y)
    y += 10
    // One list (Men, Women or Everyone); an empty list is left out.
    if (rijen.length > 0) {
      doc.setFontSize(12)
      doc.setTextColor(31, 92, 153)
      doc.text(titel, 14, y)
      doc.setTextColor(0, 0, 0)
      y += 4
      autoTable(doc, {
        startY: y,
        head: [pdfKop],
        body: rijen.map(pdfRij),
        theme: 'striped',
        headStyles: { fillColor: [31, 92, 153] },
      })
      // Legend for F, only when the missed-rounds column is shown.
      if (toonForfaits) {
        let legendaY = (doc as any).lastAutoTable.finalY + 8
        if (legendaY > paginaHoogte - 25) { doc.addPage(); legendaY = 20 }
        doc.setFontSize(9)
        doc.setTextColor(100, 100, 100)
        doc.text(FORFAIT_UITLEG, 14, legendaY, { maxWidth: 182 })
        doc.setTextColor(0, 0, 0)
      }
    }
    // Footer on every page.
    const paginas = doc.getNumberOfPages()
    for (let p = 1; p <= paginas; p++) {
      doc.setPage(p)
      doc.setFontSize(8)
      doc.setTextColor(150, 150, 150)
      doc.text('Powered by RacketComp', 14, paginaHoogte - 10)
    }
    doc.setTextColor(0, 0, 0)
    doc.save('standings-' + naam.replace(/\s+/g, '-') + '.pdf')
  }

  // Never an empty group: without participants only a short message is shown, without a heading.
  function StandTabel({ rijen, titel }: { rijen: StandRij[], titel: string }) {
    if (rijen.length === 0) return <p style={{ color: '#6B7280', fontSize: '15px', textAlign: 'center' }}>No participants yet.</p>
    return (
      <div style={{ marginBottom: '32px' }}>
        <h2 style={{ color: '#0A1628', fontWeight: 800, fontSize: '16px', marginBottom: '12px', letterSpacing: '-0.5px' }}>
          {titel}
        </h2>
        <div style={{ background: '#ffffff', border: '1px solid #E5E7EB', borderRadius: '12px', overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ background: '#0A1628' }}>
                <th style={{ padding: '10px 16px', textAlign: 'left', color: '#E8C547', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>#</th>
                <th style={{ padding: '10px 16px', textAlign: 'left', color: '#E8C547', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>Player</th>
                <th style={{ padding: '10px 16px', textAlign: 'center', color: '#E8C547', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>Rounds</th>
                <th style={{ padding: '10px 16px', textAlign: 'center', color: '#E8C547', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>Matches won</th>
                <th style={{ padding: '10px 16px', textAlign: 'center', color: '#E8C547', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>Games</th>
                {toonForfaits && <th title="Missed rounds" style={{ padding: '10px 16px', textAlign: 'center', color: '#E8C547', fontSize: '11px', fontWeight: 700, letterSpacing: '1px', textTransform: 'uppercase' }}>F</th>}
              </tr>
            </thead>
            <tbody>
              {rijen.map((rij, i) => (
                <tr key={`${i}-${rij.naam}`} style={{ borderBottom: '1px solid #F3F4F6', background: i % 2 === 0 ? '#ffffff' : '#F9FAFB' }}>
                  <td style={{ padding: '12px 16px', fontWeight: 800, color: '#9CA3AF', fontSize: '14px' }}>{rij.positie}</td>
                  <td style={{ padding: '12px 16px', fontWeight: 600, color: '#0A1628', fontSize: '14px' }}>{rij.naam}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'center', color: '#6B7280', fontSize: '14px' }}>{rij.rondes_gespeeld}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'center', color: '#6B7280', fontSize: '14px' }}>{rij.totaal_sets}</td>
                  <td style={{ padding: '12px 16px', textAlign: 'center', fontWeight: 800, color: '#1F5C99', fontSize: '16px' }}>{rij.totaal_games}</td>
                  {toonForfaits && <td title={forfaitTitel(rij.forfaits ?? 0) || undefined} style={{ padding: '12px 16px', textAlign: 'center', color: '#DC2626', fontWeight: 700, fontSize: '13px', whiteSpace: 'nowrap' }}>{forfaitTekst(rij.forfaits ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    )
  }

  if (laden) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', fontFamily: 'Inter, sans-serif', background: '#0A1628' }}>
        <div style={{ color: '#E8C547', fontSize: '16px' }}>Loading standings...</div>
      </div>
    )
  }

  return (
    <div style={{ fontFamily: 'Inter, sans-serif', minHeight: '100vh', background: '#F5F7FA' }}>

      {/* Header */}
      <div style={{ background: '#0A1628', padding: '40px 24px', textAlign: 'center' }}>
        <a href="/" style={{ color: 'rgba(255,255,255,0.4)', textDecoration: 'none', fontSize: '13px', display: 'block', marginBottom: '12px' }}>
          ← RacketComp
        </a>
        <div style={{ color: '#E8C547', fontWeight: 700, fontSize: '11px', letterSpacing: '2px', textTransform: 'uppercase', marginBottom: '8px' }}>
          Standings
        </div>
        <h1 style={{ color: '#ffffff', fontSize: 'clamp(22px, 4vw, 36px)', fontWeight: 900, letterSpacing: '-1px', margin: '0 0 8px 0' }}>
          {naam}
        </h1>
        <p style={{ color: 'rgba(255,255,255,0.7)', fontSize: '14px', margin: '0 0 24px 0' }}>
          {organisatie ? `Organized by ${organisatie} · ` : ''}{new Date().toLocaleDateString('en-GB')}
        </p>
        <div style={{ display: 'flex', justifyContent: 'center', gap: '12px', flexWrap: 'wrap' }}>
          {gestart && <button
            onClick={downloadPdf}
            style={{
              background: '#E8C547', color: '#0A1628',
              padding: '10px 24px', borderRadius: '8px',
              border: 'none', fontWeight: 700, fontSize: '14px', cursor: 'pointer',
            }}
          >
            Download PDF
          </button>}
          
            <a href={`/schema/${params.id}`}
            style={{
              background: 'transparent', color: '#ffffff',
              padding: '10px 24px', borderRadius: '8px',
              border: '1px solid rgba(255,255,255,0.3)',
              textDecoration: 'none', fontWeight: 600, fontSize: '14px',
            }}
          >
            Schedule →
          </a>
        </div>
      </div>

      {/* Standings */}
      <div style={{ maxWidth: '800px', margin: '0 auto', padding: '40px 24px' }}>
        {gestart ? (
          <>
            <StandTabel rijen={rijen} titel={titel} />
            {toonForfaits && rijen.length > 0 && (
              <p style={{ color: '#6B7280', fontSize: '13px', lineHeight: 1.5, margin: 0 }}>{FORFAIT_UITLEG}</p>
            )}
          </>
        ) : (
          <p style={{ color: '#6B7280', fontSize: '15px', textAlign: 'center' }}>This competition has not started yet.</p>
        )}
      </div>

      {/* Footer */}
      <footer style={{ textAlign: 'center', padding: '32px', color: '#9CA3AF', fontSize: '13px' }}>
        <a href="/" style={{ color: '#9CA3AF', textDecoration: 'none' }}>Powered by RacketComp</a>
        {' · '}
        <a href="/privacy" style={{ color: '#9CA3AF', textDecoration: 'none' }}>Privacy</a>
      </footer>

    </div>
  )
}