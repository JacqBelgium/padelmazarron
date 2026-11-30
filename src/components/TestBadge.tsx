import React from 'react'
import { isTestCompetitie } from '@/lib/labels'

// TEST badge next to a competition name that starts with DEMO or TEST (temporary rule).
export function TestBadge({ naam }: { naam: string | null | undefined }) {
  if (!isTestCompetitie(naam)) return null
  return (
    <span style={{ display: 'inline-block', marginLeft: '8px', verticalAlign: 'middle', background: '#F97316', color: '#ffffff', padding: '2px 8px', borderRadius: '6px', fontSize: '11px', fontWeight: 800, letterSpacing: '1px', lineHeight: 1.4 }}>
      TEST
    </span>
  )
}

// Competition name with its TEST badge.
export function CompetitieNaam({ naam }: { naam: string | null | undefined }) {
  return <>{naam}<TestBadge naam={naam} /></>
}
