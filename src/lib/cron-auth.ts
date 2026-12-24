import { createHash, timingSafeEqual } from 'node:crypto'

// Cron routes: allowed only with "Authorization: Bearer <CRON_SECRET>". A missing or empty secret refuses everything,
// so "Bearer undefined" never gets in. Both sides are hashed first: equal length for timingSafeEqual, and the
// secret's length is not revealed. The secret is never logged.
export function cronToegestaan(request: Request): boolean {
  const geheim = process.env.CRON_SECRET?.trim()
  if (!geheim) {
    console.error('CRON_SECRET is not set; cron request refused.')
    return false
  }
  const ontvangen = createHash('sha256').update(request.headers.get('authorization') ?? '').digest()
  const verwacht = createHash('sha256').update(`Bearer ${geheim}`).digest()
  return timingSafeEqual(ontvangen, verwacht)
}
