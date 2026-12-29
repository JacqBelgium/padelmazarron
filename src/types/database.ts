// ============================================================
// Database Types — PadelMazarron v1
// ============================================================

export type AbonnementType = 'freemium' | 'premium'
export type AbonnementStatus = 'actief' | 'verlopen' | 'gepauzeerd'
// M = Man, V = Woman, X = Other.
export type Geslacht = 'M' | 'V' | 'X'
export type Categorie = 'Alle' | 'Junior' | 'Senior' | '50+'
export type SpelerStatus = 'Actief' | 'Afgemeld' | 'Geblokkeerd' | 'Verwijderd'
export type WedstrijdStatus = 'Concept' | 'Actief' | 'Afgesloten'
// Who may take part: Mannen (M only), Vrouwen (V only), Iedereen (everyone, including X).
export type CompetitieSoort = 'Mannen' | 'Vrouwen' | 'Iedereen'
export type Speelformaat = 'mixed_roulerend' | 'dubbel_heren' | 'dubbel_dames' | 'mixed_vast' | 'enkel_heren' | 'enkel_dames'
export type SchemaType = 'kort' | 'volledig'
export type RondeStatus = 'Open' | 'Volledig' | 'Afgesloten'
export type UitnodigingStatus = 'uitgenodigd' | 'bevestigd' | 'afgemeld'
export type GebruikerRol = 'admin' | 'beheerder'
export type GdprActie = 'toestemming_gegeven' | 'afmelding' | 'verwijdering_aangevraagd' | 'verwijdering_uitgevoerd' | 'inzage_aangevraagd'

export interface Club {
  id: string; naam: string; sport: string; subdomein: string | null
  logo_url: string | null; taal: string
  abonnement_type: AbonnementType; abonnement_status: AbonnementStatus
  abonnement_start: string | null; abonnement_einde: string | null
  betaald: boolean; betaald_tot: string | null
  privacyverklaring_naam: string | null; privacyverklaring_email: string | null
  is_demo?: boolean // demo clubs never get court reservation reminders
  created_at: string
}

export interface Gebruiker {
  id: string; club_id: string | null; auth_id: string | null
  email: string; naam: string; rol: GebruikerRol
  is_verwerkingsverantwoordelijke: boolean; speler_id: string | null
  created_at: string
}

export interface Speler {
  id: string; club_id: string; voornaam: string; achternaam: string
  geslacht: Geslacht; categorie: Categorie; email: string
  whatsapp: string | null; club_naam: string | null; status: SpelerStatus
  gdpr_toestemming: boolean; gdpr_datum: string | null; created_at: string
}

export interface Wedstrijd {
  id: string; club_id: string; naam: string; datum_van: string
  datum_tot: string | null; locatie: string | null; aantal_banen: number
  aanvangstijd: string | null; speelformaat: Speelformaat
  schema_type: SchemaType; max_deelnemers: number
  status: WedstrijdStatus; created_at: string
  ronde_duur_dagen?: number | null; aantal_rondes?: number | null
  speelduur_minuten?: number | null; spelregels?: string | null
  forfait_games?: number | null; toon_forfaits_publiek?: boolean | null
  // Total games per match (1 to 99); null for a legacy competition without a total.
  games_per_wedstrijd?: number | null
  // Defaults to 'Iedereen' in the database.
  competitie_soort?: CompetitieSoort | null
  // WhatsApp or Telegram invite link. Only for admins and confirmed participants; anon cannot read it.
  groepschat_link?: string | null
}

export interface Deelname {
  id: string; wedstrijd_id: string; speler_id: string
  uitnodiging_status: UitnodigingStatus; uitnodiging_token: string
  uitgenodigd_op: string | null; bevestigd_op: string | null
}

export interface Ronde {
  id: string; wedstrijd_id: string; ronde_nummer: number
  status: RondeStatus; gestart_op: string | null
  afgesloten_op: string | null; created_at: string
}

export interface Groep {
  id: string; ronde_id: string; baan_nummer: number; created_at: string
  captain_speler_id?: string | null
}

export interface GroepSpeler {
  id: string; groep_id: string; speler_id: string; is_invaller: boolean
  afwezig?: boolean; vervangt_speler_id?: string | null; niveau_onbekend_bevestigd?: boolean
}

export interface Set {
  id: string; groep_id: string; set_nummer: 1 | 2 | 3
  team1_speler1_id: string; team1_speler2_id: string
  team2_speler1_id: string; team2_speler2_id: string
  games_team1: number | null; games_team2: number | null
  ingevoerd_op: string | null; ingevoerd_door: string | null
}

export interface Punt {
  id: string; wedstrijd_id: string; ronde_id: string
  speler_id: string; set_id: string; games_gewonnen: number
  set_gewonnen: boolean; is_invaller: boolean; afwezig?: boolean
}

export interface Correctie {
  id: string; set_id: string; gecorrigeerd_door: string
  oud_games_team1: number | null; oud_games_team2: number | null
  nieuw_games_team1: number | null; nieuw_games_team2: number | null
  reden: string | null; gecorrigeerd_op: string
}

export interface Alert {
  id: string; wedstrijd_id: string; ronde_id: string; groep_id: string
  verstuurd_door: string | null; type: string; verstuurd_op: string
}

export interface GdprLog {
  id: string; speler_id: string | null; club_id: string
  actie: GdprActie; uitgevoerd_door: string | null
  notitie: string | null; created_at: string
}

// Who last changed a baanreserveringen row; a trigger copies these to baanreservering_historiek.
// Set on every write, never returned to the browser. The other columns: Baanreservering in lib/baanreservering.ts.
export interface BaanreserveringWijziger {
  gewijzigd_door: string | null // auth user id
  gewijzigd_door_rol: 'beheerder' | 'captain' | null
}

// A court problem reported by the captain (home app). One open problem per match. Service role only.
// gewijzigd_door / gewijzigd_door_rol: set on every write, read by the history trigger, never returned.
export interface BaanProbleem {
  id: string; wedstrijd_id: string; groep_id: string
  reden: 'baan_niet_gevonden' | 'geen_captain_meer' | 'spelers_reageren_niet'
  opmerking: string | null
  status: 'open' | 'opgelost'
  gemeld_door_speler_id: string | null
  aantal_meldingen: number
  gemeld_op: string; bijgewerkt_op: string
  laatste_mail_op: string | null; opgelost_op: string | null
  gewijzigd_door: string | null // auth user id
  gewijzigd_door_rol: 'beheerder' | 'captain' | null
}

// One change of the captain of a match, written by public.wijzig_captain. Service role only.
export interface CaptainWijziging {
  id: number; wedstrijd_id: string; groep_id: string
  oud_speler_id: string | null; nieuw_speler_id: string
  door: string | null // auth user id
  door_rol: 'beheerder' | 'captain'
  op: string
}

// One court reservation reminder per match and type, written by /api/cron/baan-herinneringen. Service role only.
// Unique on (wedstrijd_id, ronde_nummer, match_nummer, type).
export interface BaanHerinnering {
  id: number; wedstrijd_id: string
  ronde_id: string | null; groep_id: string | null
  ronde_nummer: number; match_nummer: number
  type: 'captain_4d' | 'initiator_2d'
  ontvanger_rol: 'captain' | 'initiator' | 'beheerder' | null
  status: 'bezig' | 'verstuurd' | 'mislukt' | 'overgeslagen'
  reden: string | null
  pogingen: number
  geclaimd_op: string
  verstuurd_op: string | null
}

// Samengestelde query types
export interface GroepMetSpelers extends Groep {
  spelers: (GroepSpeler & { speler: Speler })[]
}
export interface SetMetSpelers extends Set {
  team1_speler1: Speler; team1_speler2: Speler
  team2_speler1: Speler; team2_speler2: Speler
}
export interface RondeMetGroepen extends Ronde {
  groepen: (GroepMetSpelers & { sets: SetMetSpelers[] })[]
}
export interface PubliekeStandRij {
  wedstrijd_id: string; weergave_naam: string
  geslacht: Geslacht; totaal_games: number
  totaal_sets: number; rondes_gespeeld: number
}

// A player's request to leave an Actief competition (created in the home app). Service role only. One open request
// per player per competition. reden: only for the Initiator and club admins on the competition page.
export interface StopVerzoek {
  id: string; wedstrijd_id: string; speler_id: string; profiel_id: string | null
  reden: string | null
  status: 'open' | 'afgehandeld' | 'ingetrokken' | 'afgewezen'
  aangevraagd_op: string; afgehandeld_op: string | null
  afgehandeld_door: string | null // auth user id
  laatste_mail_op: string | null
}
