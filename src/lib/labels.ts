// Displayed labels for stored values. The database values stay as they are (Concept/Actief/Afgesloten etc.).

// Competition: Draft / Active / Finished.
export function competitieStatusLabel(status: string | null | undefined) {
  if (status === 'Actief') return 'Active'
  if (status === 'Afgesloten') return 'Finished'
  return 'Draft'
}

// Player (the organization's list).
export function spelerStatusLabel(status: string | null | undefined) {
  if (status === 'Actief') return 'Active'
  if (status === 'Afgemeld') return 'Unsubscribed'
  if (status === 'Geblokkeerd') return 'Blocked'
  if (status === 'Verwijderd') return 'Deleted'
  return status || '-'
}

// Role of the logged-in account: gebruikers.rol 'admin' is the Super Admin, every other value an Admin.
export function rolLabel(rol: string | null | undefined) {
  return rol === 'admin' ? 'Super Admin' : 'Admin'
}

// Temporary rule until the organizations are split: a competition whose name starts with DEMO or TEST
// is shown with a TEST badge.
export function isTestCompetitie(naam: string | null | undefined) {
  return /^(demo|test)/i.test((naam ?? '').trim())
}
