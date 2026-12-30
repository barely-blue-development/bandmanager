#!/usr/bin/env node
// Recette BAR-1172, critère 5 : les fonctions edge multi-groupe DÉPLOYÉES sur la
// base Test, jouées avec deux vrais comptes de chaque groupe (Barely Blue, Démo).
//
// Ce que le script prouve, appel réel par appel réel :
// - un membre de Démo n'obtient ni ne modifie rien de Barely Blue, et
//   inversement (concerts, préparation, notifications, abonnements push, Drive,
//   Gmail) ; un concert de l'autre groupe répond comme un concert inexistant ;
// - une notification de concert ne part qu'aux abonnés du groupe du concert
//   (G17) : des abonnements factices, un par groupe, servent de témoins ;
// - un jeton d'admin (a fortiori de membre) ne déclenche pas la tâche planifiée
//   des rappels.
//
// Un contrôle d'étanchéité ne vaut que s'il a son contrôle positif : quand le
// positif manque (ex. aucun fichier Drive servi à Barely Blue), le contrôle
// négatif correspondant est « INCOMPLET », jamais « OK ».
//
// Base Test seulement : le script refuse toute autre URL (et tout ce qui n'est
// pas HTTPS). Il n'écrit que des données de recette et les retire à la fin
// (abonnements push factices, concert temporaire de Démo s'il n'y en a aucun).
// Il n'affiche ni jeton, ni mot de passe, ni e-mail, ni identifiant Drive :
// seulement des statuts et des comptes.
//
// À savoir avant de lancer :
// - E3 et E6 envoient une vraie notification « Nouveau concert ajouté » à tous
//   les abonnés réels de chaque groupe sur Test (en plus des témoins).
// - « Autre groupe » se reconnaît au domaine des e-mails Démo
//   (@demo-bandmanager.test). Si DEMO_*_EMAIL utilise un autre domaine, A3, C2
//   et C6 passent en KO (jamais en faux OK).
//
// Variables (noms seulement, jamais de valeur dans une tâche ou un journal) :
//   RECETTE_SUPABASE_URL, RECETTE_SUPABASE_ANON_KEY (ou RECETTE_SUPABASE_PUBLISHABLE_KEY)
//   RECETTE_ADMIN_EMAIL, RECETTE_ADMIN_PASSWORD, RECETTE_MEMBRE_EMAIL, RECETTE_MEMBRE_PASSWORD
//   DEMO_ADMIN_PASSWORD, DEMO_MEMBRE_PASSWORD (e-mails Démo fixes, surchargeables
//   par DEMO_ADMIN_EMAIL / DEMO_MEMBRE_EMAIL)
//   facultatif : RECETTE_INACTIF_EMAIL, RECETTE_INACTIF_PASSWORD (contrôles « fiche inactive »)
//
// Usage : node supabase/tests/recette/bar1172_edge_deux_groupes.mjs
// Code de sortie : 0 si aucun KO (des contrôles « INCOMPLET » peuvent rester),
// 1 si au moins un KO, 2 si la configuration est incomplète ou hors base Test.
import { createECDH, randomBytes, randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'

const TEST_PROJECT_REF = 'fjicharmrcxzngaacgke'
const DEMO_DOMAIN = '@demo-bandmanager.test'
const NOT_FOUND = { error: 'Concert not found' }

// ---------------------------------------------------------------- configuration

function readEnv(name) {
  const value = process.env[name]
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

const rawUrl = readEnv('RECETTE_SUPABASE_URL')
const anonKey = readEnv('RECETTE_SUPABASE_ANON_KEY') ?? readEnv('RECETTE_SUPABASE_PUBLISHABLE_KEY')

const accounts = {
  bbAdmin: { label: 'Barely Blue admin', band: 'barely-blue', emailVar: 'RECETTE_ADMIN_EMAIL', passwordVar: 'RECETTE_ADMIN_PASSWORD' },
  bbMembre: { label: 'Barely Blue membre', band: 'barely-blue', emailVar: 'RECETTE_MEMBRE_EMAIL', passwordVar: 'RECETTE_MEMBRE_PASSWORD' },
  demoAdmin: { label: 'Démo admin', band: 'demo', emailVar: 'DEMO_ADMIN_EMAIL', passwordVar: 'DEMO_ADMIN_PASSWORD', defaultEmail: `admin${DEMO_DOMAIN}` },
  demoMembre: { label: 'Démo membre', band: 'demo', emailVar: 'DEMO_MEMBRE_EMAIL', passwordVar: 'DEMO_MEMBRE_PASSWORD', defaultEmail: `membre${DEMO_DOMAIN}` },
}
const inactif = { label: 'Barely Blue inactif', band: 'barely-blue', emailVar: 'RECETTE_INACTIF_EMAIL', passwordVar: 'RECETTE_INACTIF_PASSWORD' }

function resolveAccount(acc) {
  return { ...acc, email: readEnv(acc.emailVar) ?? acc.defaultEmail ?? null, password: readEnv(acc.passwordVar) }
}

const missing = []
if (!rawUrl) missing.push('RECETTE_SUPABASE_URL')
if (!anonKey) missing.push('RECETTE_SUPABASE_ANON_KEY (ou RECETTE_SUPABASE_PUBLISHABLE_KEY)')
for (const key of Object.keys(accounts)) {
  accounts[key] = resolveAccount(accounts[key])
  if (!accounts[key].email) missing.push(accounts[key].emailVar)
  if (!accounts[key].password) missing.push(accounts[key].passwordVar)
}
if (missing.length > 0) {
  console.error(`Configuration incomplète. Variables absentes (noms seulement) : ${missing.join(', ')}`)
  process.exit(2)
}
// Seuls le schéma et l'hôte comptent : HTTPS obligatoire (les mots de passe
// partent dans le premier appel), et la base d'appel est l'origine seule
// (pas de chemin ni de « / » final repris de la variable).
let parsedUrl = null
try {
  parsedUrl = new URL(rawUrl)
} catch {
  parsedUrl = null
}
if (!parsedUrl || parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== `${TEST_PROJECT_REF}.supabase.co`) {
  console.error('Refus : RECETTE_SUPABASE_URL ne désigne pas la base Test « Band Manager – Test » en HTTPS. Rien n’a été appelé.')
  process.exit(2)
}
const baseUrl = parsedUrl.origin
const inactifAccount = resolveAccount(inactif)
const withInactif = !!(inactifAccount.email && inactifAccount.password)

// ---------------------------------------------------------------- résultats

const results = []
function record(id, label, outcome, detail = '') {
  results.push({ id, label, outcome, detail })
}
function expect(id, label, condition, detail = '') {
  record(id, label, condition ? 'OK' : 'KO', detail)
  return condition
}
function incomplete(id, label, detail) {
  record(id, label, 'INCOMPLET', detail)
}

// ---------------------------------------------------------------- appels HTTP

async function signIn(acc) {
  const res = await fetch(`${baseUrl}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: acc.email, password: acc.password }),
  })
  const body = await res.json().catch(() => null)
  return { status: res.status, token: res.ok && typeof body?.access_token === 'string' ? body.access_token : null }
}

async function rest(acc, path, { method = 'GET', body, prefer } = {}) {
  const headers = { apikey: anonKey, Authorization: `Bearer ${acc.token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (prefer) headers.Prefer = prefer
  const res = await fetch(`${baseUrl}/rest/v1/${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    json = null
  }
  return { status: res.status, json }
}

async function callFn(acc, name, { method = 'POST', body, suffix = '' } = {}) {
  const headers = { apikey: anonKey, Authorization: `Bearer ${acc.token}` }
  if (body !== undefined) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${baseUrl}/functions/v1/${name}${suffix}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const type = res.headers.get('content-type') ?? ''
  let json = null
  if (type.includes('application/json')) json = await res.json().catch(() => null)
  else await res.arrayBuffer().catch(() => null)
  return { status: res.status, json }
}

const sameBody = (a, b) => isDeepStrictEqual(a, b)
const describe = (r) => `${r.status} ${r.json && typeof r.json === 'object' && 'error' in r.json ? r.json.error : ''}`.trim()

// Abonnement Web Push factice mais bien formé : vraie clé P-256 (le chiffrement
// web-push réussit), endpoint FCM inexistant. Un envoi vers lui laisse une trace
// (ligne supprimée, last_failure_at ou last_success_at renseigné).
function fakeSubscription() {
  const ecdh = createECDH('prime256v1')
  return {
    endpoint: `https://fcm.googleapis.com/fcm/send/recette-bar1172-${randomUUID()}`,
    expirationTime: null,
    keys: { p256dh: ecdh.generateKeys().toString('base64url'), auth: randomBytes(16).toString('base64url') },
  }
}

async function ownSubscription(acc, endpoint) {
  const r = await rest(acc, `push_subscriptions?select=id,last_success_at,last_failure_at&endpoint=eq.${encodeURIComponent(endpoint)}`)
  if (r.status !== 200 || !Array.isArray(r.json)) return { readable: false, row: null }
  return { readable: true, row: r.json[0] ?? null }
}
const untouched = (s) => s.readable && !!s.row && !s.row.last_success_at && !s.row.last_failure_at
const touched = (s) => s.readable && (!s.row || !!s.row.last_success_at || !!s.row.last_failure_at)

// ---------------------------------------------------------------- recette

const created = { demoConcertId: null, subscriptions: [] }

async function run() {
  const { bbAdmin, bbMembre, demoAdmin, demoMembre } = accounts
  const all = [bbAdmin, bbMembre, demoAdmin, demoMembre]

  // A. Connexion et groupe vu par chaque compte (RLS).
  for (const acc of all) {
    const s = await signIn(acc)
    acc.token = s.token
    if (!expect('A1', `connexion ${acc.label}`, !!s.token, `HTTP ${s.status}`)) return
  }
  const activeEmails = {}
  for (const acc of all) {
    const bands = await rest(acc, 'bands?select=slug')
    const slugs = Array.isArray(bands.json) ? bands.json.map((b) => b.slug) : []
    expect('A2', `${acc.label} ne voit que son groupe`, sameBody(slugs, [acc.band]), `${slugs.length} groupe(s) visible(s)`)
    const members = await rest(acc, 'app_users?select=email&is_active=eq.true')
    const emails = Array.isArray(members.json) ? members.json.map((m) => m.email) : []
    activeEmails[acc.band] = emails
    const foreign = emails.filter((e) => e.endsWith(DEMO_DOMAIN) !== (acc.band === 'demo')).length
    expect('A3', `${acc.label} : fiches actives de son groupe seulement`, members.status === 200 && foreign === 0, `${emails.length} fiche(s), ${foreign} d'un autre groupe`)
  }

  // B. Concerts de référence : un concert Barely Blue existant, un concert Démo
  // (existant, sinon temporaire, retiré à la fin).
  const bbConcerts = await rest(bbMembre, 'concerts?select=id&order=date_start.desc&limit=1')
  const bbConcertId = bbConcerts.json?.[0]?.id ?? null
  let demoConcertId = (await rest(demoAdmin, 'concerts?select=id&limit=1')).json?.[0]?.id ?? null
  if (!demoConcertId) {
    const far = new Date(Date.now() + 400 * 24 * 3600 * 1000).toISOString()
    const ins = await rest(demoAdmin, 'concerts?select=id', { method: 'POST', body: { date_start: far }, prefer: 'return=representation' })
    demoConcertId = ins.json?.[0]?.id ?? null
    created.demoConcertId = demoConcertId
    expect('B0', 'concert temporaire créé dans Démo (admin Démo)', ins.status === 201 && !!demoConcertId, `HTTP ${ins.status}`)
  }
  if (!bbConcertId || !demoConcertId) {
    incomplete('B1', 'concerts de référence', `Barely Blue : ${bbConcertId ? 'oui' : 'aucun'} ; Démo : ${demoConcertId ? 'oui' : 'aucun'}`)
    return
  }
  const crossRead = await rest(bbMembre, `concerts?select=id&id=eq.${demoConcertId}`)
  expect('B1', 'Barely Blue ne lit pas le concert de Démo (RLS)', crossRead.status === 200 && crossRead.json?.length === 0)
  const crossRead2 = await rest(demoMembre, `concerts?select=id&id=eq.${bbConcertId}`)
  expect('B2', 'Démo ne lit pas le concert de Barely Blue (RLS)', crossRead2.status === 200 && crossRead2.json?.length === 0)

  // C. concert-preparation-members.
  const cpm = (acc, concertId, action = 'list', extra = {}) =>
    callFn(acc, 'concert-preparation-members', { body: { action, concertId, ...extra } })
  const bbList = await cpm(bbMembre, bbConcertId)
  const bbStatuses = bbList.json?.statuses ?? []
  const bbListEmails = bbStatuses.map((s) => s.memberEmail).sort()
  expect('C1', 'membre BB : liste de préparation de son concert', bbList.status === 200 && bbStatuses.length > 0, `HTTP ${bbList.status}, ${bbStatuses.length} membre(s)`)
  expect('C2', 'liste BB = fiches actives BB, aucune de Démo', sameBody(bbListEmails, [...activeEmails['barely-blue']].sort()) && !bbListEmails.some((e) => e.endsWith(DEMO_DOMAIN)))
  const demoOnBb = await cpm(demoMembre, bbConcertId)
  expect('C3', 'membre Démo → concert BB : 404 « Concert not found »', demoOnBb.status === 404 && sameBody(demoOnBb.json, NOT_FOUND), describe(demoOnBb))
  const demoOnNone = await cpm(demoMembre, randomUUID())
  expect('C4', 'même réponse qu’un concert inexistant', demoOnNone.status === demoOnBb.status && sameBody(demoOnNone.json, demoOnBb.json), describe(demoOnNone))
  // C5 / C8 : la preuve est le 404. set-completed écrit la ligne de l'APPELANT,
  // qui n'apparaîtrait de toute façon pas dans la liste de l'autre groupe (bâtie
  // sur ses fiches actives) ; la base l'interdit aussi (clé étrangère composite
  // (concert_id, band_id) → concerts). La liste inchangée n'est qu'un témoin.
  const demoWrite = await cpm(demoAdmin, bbConcertId, 'set-completed', { isCompleted: true })
  const bbListAfter = await cpm(bbMembre, bbConcertId)
  expect('C5', 'admin Démo → set-completed sur un concert BB : 404 (liste BB inchangée)', demoWrite.status === 404 && sameBody(bbListAfter.json?.statuses, bbStatuses), describe(demoWrite))
  const demoList = await cpm(demoMembre, demoConcertId)
  const demoStatuses = demoList.json?.statuses ?? []
  expect('C6', 'membre Démo : liste de son concert = fiches Démo seulement', demoList.status === 200 && demoStatuses.length === activeEmails.demo.length && demoStatuses.every((s) => s.memberEmail.endsWith(DEMO_DOMAIN)), `HTTP ${demoList.status}, ${demoStatuses.length} membre(s)`)
  const bbOnDemo = await cpm(bbMembre, demoConcertId)
  expect('C7', 'membre BB → concert Démo : même 404', bbOnDemo.status === 404 && sameBody(bbOnDemo.json, NOT_FOUND), describe(bbOnDemo))
  const bbWrite = await cpm(bbAdmin, demoConcertId, 'set-completed', { isCompleted: true })
  const demoListAfter = await cpm(demoMembre, demoConcertId)
  expect('C8', 'admin BB → set-completed sur un concert Démo : 404 (liste Démo inchangée)',bbWrite.status === 404 && sameBody(demoListAfter.json?.statuses, demoStatuses), describe(bbWrite))

  // D. push-notifications : abonnements rangés dans le groupe de l'appelant.
  for (const acc of all) {
    const st = await callFn(acc, 'push-notifications', { body: { action: 'status' } })
    expect('D1', `${acc.label} : statut push`, st.status === 200 && typeof st.json?.subscriptionCount === 'number', `HTTP ${st.status}`)
  }
  const subscribe = async (acc, id) => {
    const sub = fakeSubscription()
    const r = await callFn(acc, 'push-notifications', { body: { action: 'subscribe', subscription: sub } })
    if (r.status === 200) created.subscriptions.push({ acc, endpoint: sub.endpoint })
    const own = await ownSubscription(acc, sub.endpoint)
    expect(id, `${acc.label} : abonnement témoin enregistré dans son groupe`, r.status === 200 && untouched(own), describe(r))
    return sub.endpoint
  }
  const d1 = await subscribe(demoMembre, 'D2')
  // D3 / D4 : status et unsubscribe filtrent aussi par l'e-mail de l'appelant.
  // Ils prouvent l'isolement entre utilisateurs (qui implique celui entre
  // groupes), pas à eux seuls le filtre par groupe : ce dernier est prouvé par
  // E1 à E7 et par les tests unitaires de la PR #182.
  const bbSeesD1 = await callFn(bbMembre, 'push-notifications', { body: { action: 'status', endpoint: d1 } })
  expect('D3', 'BB ne voit pas l’abonnement Démo (statut par endpoint)', bbSeesD1.status === 200 && bbSeesD1.json?.subscribed === false, describe(bbSeesD1))
  const bbDropsD1 = await callFn(bbMembre, 'push-notifications', { body: { action: 'unsubscribe', endpoint: d1 } })
  expect('D4', 'BB ne supprime pas l’abonnement Démo', bbDropsD1.status === 200 && untouched(await ownSubscription(demoMembre, d1)), describe(bbDropsD1))
  const b1 = await subscribe(bbMembre, 'D5')
  const demoReadsB1 = await ownSubscription(demoMembre, b1)
  expect('D6', 'Démo ne lit pas l’abonnement BB (RLS)', demoReadsB1.readable && demoReadsB1.row === null)

  // E. concert-notifications : témoins de chaque groupe.
  const notify = (acc, concertId) => callFn(acc, 'concert-notifications', { body: { action: 'concert-created', concertId } })
  const n1 = await notify(demoAdmin, bbConcertId)
  expect('E1', 'admin Démo → notification d’un concert BB : 404, rien d’envoyé', n1.status === 404 && sameBody(n1.json, NOT_FOUND) && untouched(await ownSubscription(bbMembre, b1)), describe(n1))
  const n2 = await notify(bbAdmin, demoConcertId)
  expect('E2', 'admin BB → notification d’un concert Démo : 404, rien d’envoyé', n2.status === 404 && sameBody(n2.json, NOT_FOUND) && untouched(await ownSubscription(demoMembre, d1)), describe(n2))
  const n3 = await notify(bbAdmin, bbConcertId)
  expect('E3', 'admin BB → son concert : 200, le témoin BB est visé (contrôle positif)', n3.status === 200 && n3.json?.ok === true && touched(await ownSubscription(bbMembre, b1)), `${describe(n3)} delivered=${n3.json?.delivered ?? '?'}`)
  expect('E4', 'le témoin Démo n’a rien reçu de la notification BB (G17)', untouched(await ownSubscription(demoMembre, d1)))
  const b2 = await subscribe(bbMembre, 'E5')
  const n4 = await notify(demoAdmin, demoConcertId)
  expect('E6', 'admin Démo → son concert : 200, le témoin Démo est visé (contrôle positif)', n4.status === 200 && n4.json?.ok === true && touched(await ownSubscription(demoMembre, d1)), `${describe(n4)} delivered=${n4.json?.delivered ?? '?'}`)
  expect('E7', 'le témoin BB n’a rien reçu de la notification Démo (G17)', untouched(await ownSubscription(bbMembre, b2)))

  // F. drive-media : fichiers des décisions de Barely Blue.
  // F2 et F4 (Démo ne reçoit aucun fichier BB) ne prouvent l'étanchéité que si
  // F1 a montré qu'au moins un fichier est servi à BB : sans racine Drive BB
  // (BAR-1243), Drive ne sert personne et « non_partage » partout ne prouve rien.
  // Ils passent alors en INCOMPLET.
  const elements = await rest(bbMembre, 'decision_elements?select=drive_file_id&drive_file_id=not.is.null&limit=200')
  const ids = [...new Set((elements.json ?? []).map((e) => e.drive_file_id))].slice(0, 25)
  if (ids.length === 0) {
    incomplete('F0', 'Démo ne lit aucun média des décisions BB (RLS)', 'aucun fichier Drive dans les décisions de Barely Blue')
    incomplete('F1', 'drive-media', 'aucun fichier Drive dans les décisions de Barely Blue')
  } else {
    // Filtré sur les fichiers de BB : Démo peut avoir ses propres médias.
    const inList = ids.map((id) => `"${id.replaceAll('"', '')}"`).join(',')
    const demoElements = await rest(demoMembre, `decision_elements?select=drive_file_id&drive_file_id=in.(${encodeURIComponent(inList)})&limit=1`)
    expect('F0', 'Démo ne lit aucun média des décisions BB (RLS)', demoElements.status === 200 && demoElements.json?.length === 0, `HTTP ${demoElements.status}`)
    const check = (acc, list) => callFn(acc, 'drive-media', { suffix: '/check', body: list })
    const tally = (r) => {
      const counts = {}
      for (const item of r.json?.results ?? []) counts[item.status] = (counts[item.status] ?? 0) + 1
      return counts
    }
    const bbCheck = await check(bbMembre, ids)
    const bbCounts = tally(bbCheck)
    const okId = (bbCheck.json?.results ?? []).find((r) => r.status === 'ok')?.id ?? null
    if (bbCheck.status !== 200) expect('F1', 'membre BB : état des fichiers BB', false, describe(bbCheck))
    else if (okId) expect('F1', 'membre BB : au moins un fichier BB servi (contrôle positif)', true, JSON.stringify(bbCounts))
    else incomplete('F1', 'membre BB : aucun fichier servi (racine Drive BB enregistrée ? BAR-1243)', JSON.stringify(bbCounts))
    const servedIds = new Set((bbCheck.json?.results ?? []).filter((r) => r.status === 'ok').map((r) => r.id))
    const demoCheck = await check(demoMembre, ids)
    const demoCounts = tally(demoCheck)
    const demoAll = demoCheck.json?.results ?? []
    const demoServed = demoAll.filter((r) => servedIds.has(r.id))
    const f2Label = 'membre Démo : chaque fichier BB, dont ceux servis à BB, répond « non_partage »'
    const f2Detail = `${JSON.stringify(demoCounts)}, servis à BB : ${servedIds.size}`
    if (!okId) incomplete('F2', f2Label, `sans contrôle positif F1 : ${f2Detail}`)
    else if (demoAll.some((r) => r.status === 'indisponible')) incomplete('F2', f2Label, `Google indisponible : ${f2Detail}`)
    else
      expect(
        'F2',
        f2Label,
        demoCheck.status === 200 &&
          demoAll.length === ids.length &&
          demoServed.length === servedIds.size &&
          demoAll.every((r) => r.status === 'non_partage' && Object.keys(r).length === 2),
        f2Detail,
      )
    const unknownId = `recette${randomBytes(12).toString('hex')}`
    const demoUnknown = await check(demoMembre, [unknownId])
    expect('F3', 'même réponse qu’un fichier inexistant', demoUnknown.status === 200 && demoUnknown.json?.results?.[0]?.status === 'non_partage')
    const f4Label = 'membre Démo → miniature d’un fichier servi à BB : 404 « not_shared »'
    if (!okId) incomplete('F4', f4Label, 'sans contrôle positif F1')
    else {
      const thumb = await callFn(demoMembre, 'drive-media', { method: 'GET', suffix: `?file=${encodeURIComponent(okId)}&size=s220` })
      expect('F4', f4Label, thumb.status === 404 && thumb.json?.error === 'not_shared', describe(thumb))
    }
  }

  // G. Gmail (Test : aucun jeton ni client OAuth, contrôle limité).
  for (const acc of [demoMembre, bbMembre]) {
    const st = await callFn(acc, 'gmail-auth', { body: { action: 'checkStatus' } })
    expect('G1', `${acc.label} : statut Gmail de son groupe`, st.status === 200 && typeof st.json?.connected === 'boolean', `HTTP ${st.status}, connecté=${st.json?.connected}`)
    if (acc === demoMembre) expect('G2', 'Démo : Gmail non connecté (le jeton BB ne lui sert pas)', st.json?.connected === false)
  }
  const sync = await callFn(demoMembre, 'gmail-sync', { body: {} })
  expect('G3', 'membre Démo → gmail-sync : 409 « Gmail not connected »', sync.status === 409, describe(sync))
  const thread = await callFn(demoMembre, 'gmail-thread', { body: { threadId: '18c0ffee12345678' } })
  expect('G4', 'membre Démo → gmail-thread : 409 « Gmail not connected »', thread.status === 409, describe(thread))
  const authUrl = await callFn(demoMembre, 'gmail-auth', { body: { action: 'auth_url', redirect_uri: 'https://band-manager.org/' } })
  expect('G5', 'membre Démo → gmail-auth auth_url : 403 (admin seulement)', authUrl.status === 403, describe(authUrl))

  // H. Tâche planifiée : même un jeton d'admin ne la déclenche pas (secret partagé).
  for (const acc of [bbAdmin, demoAdmin]) {
    const r = await callFn(acc, 'concert-preparation-reminders', { body: {} })
    expect('H1', `${acc.label} (jeton d'admin) → concert-preparation-reminders : 401`, r.status === 401, describe(r))
  }

  // I. Fiche inactive (facultatif).
  if (withInactif) {
    const s = await signIn(inactifAccount)
    inactifAccount.token = s.token
    if (expect('I0', 'connexion compte inactif', !!s.token, `HTTP ${s.status}`)) {
      const r1 = await cpm(inactifAccount, bbConcertId)
      expect('I1', 'compte inactif → concert-preparation-members : 403', r1.status === 403, describe(r1))
      const r2 = await callFn(inactifAccount, 'push-notifications', { body: { action: 'status' } })
      expect('I2', 'compte inactif → push-notifications : 403', r2.status === 403, describe(r2))
    }
  } else {
    incomplete('I0', 'compte inactif', 'RECETTE_INACTIF_EMAIL / RECETTE_INACTIF_PASSWORD absentes : contrôles sautés')
  }
}

async function cleanup() {
  for (const { acc, endpoint } of created.subscriptions) {
    await callFn(acc, 'push-notifications', { body: { action: 'unsubscribe', endpoint } }).catch(() => null)
    const left = await ownSubscription(acc, endpoint).catch(() => ({ readable: false, row: null }))
    expect('Z1', `${acc.label} : abonnement témoin retiré`, left.readable && left.row === null)
  }
  if (created.demoConcertId) {
    // Une erreur réseau ici ne doit pas sortir du finally : les résultats
    // s'affichent toujours, Z2 passe simplement en KO (HTTP 0).
    const del = await rest(accounts.demoAdmin, `concerts?id=eq.${created.demoConcertId}&select=id`, { method: 'DELETE', prefer: 'return=representation' }).catch(() => ({ status: 0, json: null }))
    expect('Z2', 'concert temporaire de Démo supprimé', del.status === 200 && del.json?.length === 1, `HTTP ${del.status}`)
  }
}

try {
  await run()
} catch (error) {
  record('X', 'erreur inattendue', 'KO', error instanceof Error ? error.name : 'Error')
} finally {
  await cleanup()
}

const width = Math.max(...results.map((r) => r.label.length))
for (const r of results) console.log(`${r.outcome.padEnd(9)} ${r.id.padEnd(3)} ${r.label.padEnd(width)}  ${r.detail}`)
const count = (o) => results.filter((r) => r.outcome === o).length
console.log(`\n${count('OK')} OK, ${count('KO')} KO, ${count('INCOMPLET')} incomplet(s) — base Test, ${new Date().toISOString()}`)
process.exit(count('KO') > 0 ? 1 : 0)
