#!/usr/bin/env node
// Sessions ouvertes par un lien d'e-mail : vérification sur la base de TEST, avec de vrais liens
// (BAR-1182, condition de la revue sécurité BAR-1230). Rejoue dans Chromium, à 375 px :
//   A. « Mot de passe oublié », onglet fermé puis appli rouverte : la session du lien ne mène qu'au
//      nouveau mot de passe, et c'est son jeton qui le dit ; « Annuler » la ferme côté serveur.
//   B. « Mot de passe oublié », nouveau mot de passe enregistré : la session du lien est fermée, son
//      jeton de rafraîchissement est refusé ; le nouveau mot de passe ouvre une session, l'ancien non.
//   C. Confirmation d'inscription : arrivée sur /login sans session, jeton de rafraîchissement du
//      lien refusé ; le mot de passe choisi à l'inscription ouvre une session.
// Les liens viennent de l'API d'administration de Supabase Auth (`generate_link`) : c'est le lien
// que contiendrait l'e-mail, sans envoi. Deux comptes jetables (`@example.com`) sont créés, puis
// supprimés à la fin, même en cas d'échec ou d'arrêt demandé (Ctrl-C, SIGTERM envoyé par
// `with-vite.sh` quand on l'arrête) ; leurs adresses sont affichées au début.
//
// Usage, depuis la racine du dépôt, après `npm ci` et les étapes Chromium de GUIDE.md
// (« Tests E2E (Playwright) dans un run d'agent ») :
//   export SUPABASE_URL=https://fjicharmrcxzngaacgke.supabase.co
//   export SUPABASE_ANON_KEY=…           # clé publique de la base de test
//   export SUPABASE_SERVICE_ROLE_KEY=…   # clé service de la base de test, jamais affichée
//   VITE_SUPABASE_URL="$SUPABASE_URL" VITE_SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
//     bash scripts/with-vite.sh --port 5199 -- sh -c 'node scripts/verif-liens-email-test.mjs "$CAPTURE_BASE_URL"'
// Sans les deux clés dans l'environnement, le script les demande à la CLI Supabase connectée, en
// mémoire seulement : celle du dépôt (`node_modules/.bin/supabase`, dépendance de dev ; le conteneur
// de run n'en a pas dans le `PATH`), sinon celle du `PATH`.
// L'appli servie par Vite doit être branchée sur la même base : toute requête vers une autre base
// Supabase est bloquée et fait échouer la vérification. Ce blocage ne vise que les adresses
// `https://*.supabase.co`, en mode local aussi : la base locale répond sur `localhost` et n'est donc
// jamais bloquée, alors qu'une appli restée branchée sur une base hébergée (prod comprise) l'est.
// Répétition sans base ni clé : faux Supabase Auth local, `scripts/verif-liens-email-faux-auth.mjs`.
//
// Bases acceptées : Test (`fjicharmrcxzngaacgke`) ou un Supabase local (`supabase start`). Jamais la prod.
// Affiche seulement des codes HTTP, des codes d'erreur, les méthodes `amr` des jetons et des adresses
// sans jeton : ni jeton, ni clé, ni mot de passe.
// Code de sortie : 0 si tout est conforme ; 1 sinon, arrêt demandé compris ; 2 si la configuration
// est incomplète.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const TEST_REF = 'fjicharmrcxzngaacgke'
const TEST_URL = `https://${TEST_REF}.supabase.co`
const TIMEOUT = 30_000

// Textes de l'appli (src/app/login/LoginPage.tsx), début seulement.
const PASSWORD_RESET_NOTICE = 'Mot de passe enregistré, et tous vos appareils sont déconnectés.'
const EMAIL_CONFIRMED_NOTICE = 'Adresse e-mail confirmée.'
// Méthodes d'une session ouverte par un lien d'e-mail (src/lib/auth-links.ts, `isEmailLinkSession`).
const EMAIL_LINK_METHODS = new Set(['otp', 'magiclink', 'recovery'])

function stop(message) {
  console.error(`ERREUR : ${message}`)
  process.exit(2)
}

// ─── Configuration ───────────────────────────────────────────────────────────

const supabaseUrl = (process.env.SUPABASE_URL || TEST_URL).replace(/\/+$/, '')
const supabaseOrigin = new URL(supabaseUrl).origin
const isLocal = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(supabaseOrigin)
if (supabaseOrigin !== TEST_URL && !isLocal) {
  stop(`base refusée (${new URL(supabaseUrl).host}) : base de test ${TEST_REF} ou Supabase local seulement, jamais la prod.`)
}

const appUrl = (process.argv[2] || process.env.APP_URL || '').replace(/\/+$/, '')
if (!/^https?:\/\//.test(appUrl)) {
  stop('adresse de l’appli manquante (argument ou APP_URL) : voir l’usage en tête du script.')
}

/** CLI Supabase du dépôt (dépendance de dev), sinon celle du `PATH`. */
function supabaseCli() {
  const local = fileURLToPath(new URL('../node_modules/.bin/supabase', import.meta.url))
  return existsSync(local) ? local : 'supabase'
}

/** Clés de la base de test lues par la CLI Supabase, si l'environnement ne les donne pas. */
function keysFromCli() {
  if (isLocal) return {}
  // Lancée dans un dossier neuf, privé, supprimé ensuite. Depuis la racine du dépôt, la CLI réécrirait
  // `supabase/.temp/cli-latest`, suivi par git ; un dossier partagé comme `/tmp` pourrait contenir
  // un `supabase` déposé par un autre.
  const cwd = mkdtempSync(join(tmpdir(), 'verif-liens-'))
  try {
    const out = execFileSync(supabaseCli(), ['projects', 'api-keys', '--project-ref', TEST_REF, '-o', 'json'], {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: TIMEOUT,
    })
    const keys = JSON.parse(out)
    const find = (name, type) => keys.find((key) => key.name === name)?.api_key ?? keys.find((key) => key.type === type)?.api_key
    return { anon: find('anon', 'publishable'), service: find('service_role', 'secret') }
  } catch {
    return {}
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

const usable = (key) => typeof key === 'string' && /^[A-Za-z0-9._-]{20,}$/.test(key)
let anonKey = process.env.SUPABASE_ANON_KEY
let serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
if (!usable(anonKey) || !usable(serviceKey)) {
  const cli = keysFromCli()
  anonKey = usable(anonKey) ? anonKey : cli.anon
  serviceKey = usable(serviceKey) ? serviceKey : cli.service
}
if (!usable(anonKey) || !usable(serviceKey)) {
  stop('SUPABASE_ANON_KEY et SUPABASE_SERVICE_ROLE_KEY (base de test) manquent, et la CLI Supabase ne les a pas données.')
}

// ─── Messages sans secret ────────────────────────────────────────────────────

/**
 * Texte sans secret. Playwright peut recopier l'adresse d'une page, fragment compris. Sont masqués :
 * les paramètres qui portent une session ou un lien (`access_token`, `refresh_token`,
 * `provider_token`, `token`, `token_hash`, `code`, mais pas `error_code`), les jetons JWT et les deux clés.
 */
function redact(text) {
  let clean = String(text)
    .replace(/(?<![\w-])((?:access|refresh|provider(?:_refresh)?)_token|token(?:_hash)?|code)=[^&\s'"#]+/g, '$1=<masqué>')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jeton masqué>')
  for (const key of [serviceKey, anonKey]) if (key) clean = clean.split(key).join('<clé masquée>')
  return clean
}

/** Première ligne d'une erreur, sans secret. */
const errorText = (error) => redact((error instanceof Error ? error.message : String(error)).split('\n')[0])

// ─── Appels à Supabase Auth ──────────────────────────────────────────────────

let stopping = null // signal reçu (voir « Fin du script »)

/**
 * Après un arrêt demandé, le script n'appelle plus la base que pour supprimer les comptes jetables.
 * L'appli s'arrête aussi : `finish()` ferme le navigateur avant la suppression.
 */
function ensureRunning(method) {
  if (stopping && method !== 'DELETE') throw new Error(`arrêt demandé (${stopping})`)
}

async function authCall(method, path, { key = anonKey, token, body } = {}) {
  ensureRunning(method)
  const headers = { apikey: key, Authorization: `Bearer ${token ?? key}` }
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${supabaseUrl}/auth/v1${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT),
  })
  const text = await res.text()
  let json = null
  try {
    json = text ? JSON.parse(text) : null
  } catch {
    // Corps non JSON : seul le code HTTP compte.
  }
  return { status: res.status, json }
}

const adminCall = (method, path, body) => authCall(method, path, { key: serviceKey, body })
const errorCode = (res) => res.json?.error_code ?? res.json?.error ?? ''
const outcome = (res) => `${res.status}${errorCode(res) ? ` ${errorCode(res)}` : ''}`

/** Méthodes de connexion portées par le jeton (claim `amr`), sans vérifier sa signature. */
function amrMethods(accessToken) {
  try {
    const payload = JSON.parse(Buffer.from(accessToken.split('.')[1], 'base64url').toString('utf8'))
    return (payload.amr ?? []).map((entry) => (typeof entry === 'string' ? entry : entry?.method)).filter(Boolean)
  } catch {
    return []
  }
}

const strongPassword = () => `${randomBytes(15).toString('base64url')}aA1!`
const createdUsers = new Map() // id → adresse
const pendingUserCalls = new Set() // appels qui peuvent créer un compte, encore en cours

/**
 * Appel d'administration qui rend un compte : création (`/admin/users`) ou lien d'e-mail
 * (`generate_link`, qui crée le compte à l'inscription). Le compte est noté pour la suppression.
 * La fin du script attend les appels en cours : un compte créé pendant un arrêt est supprimé lui
 * aussi.
 */
function adminUserCall(path, body) {
  const call = adminCall('POST', path, body).then((res) => {
    const id = res.json?.id ?? res.json?.user?.id
    if (res.status === 200 && id) createdUsers.set(id, body.email)
    return res
  })
  pendingUserCalls.add(call)
  const done = () => pendingUserCalls.delete(call)
  call.then(done, done)
  return call
}

async function createUser(email, password) {
  const res = await adminUserCall('/admin/users', { email, password, email_confirm: true })
  if (res.status !== 200 || !res.json?.id) throw new Error(`création du compte jetable : ${outcome(res)}`)
}

/**
 * Lien d'e-mail produit par l'API d'administration, ouvert comme le ferait le navigateur : la
 * redirection de `/verify` porte la session dans le fragment. On garde le fragment pour l'appli, le
 * jeton de rafraîchissement pour la suite, et les méthodes `amr` du jeton d'accès.
 */
async function emailLink(type, email, path, password) {
  const res = await adminUserCall('/admin/generate_link', {
    type,
    email,
    ...(password ? { password } : {}),
    redirect_to: `${appUrl}${path}`,
  })
  if (res.status !== 200 || !res.json?.action_link) throw new Error(`generate_link ${type} : ${outcome(res)}`)
  const action = new URL(res.json.action_link)
  if (action.origin !== supabaseOrigin) throw new Error(`lien ${type} hors de la base vérifiée (${action.host})`)
  ensureRunning('GET')
  const verify = await fetch(action, { redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT) })
  const location = verify.headers.get('location')
  if (!location) throw new Error(`lien ${type} : ${verify.status}, sans redirection`)
  const target = new URL(location)
  const fragment = new URLSearchParams(target.hash.slice(1))
  const refused = fragment.get('error_code') ?? fragment.get('error') ?? target.searchParams.get('error_code') ?? target.searchParams.get('error')
  if (refused) throw new Error(`lien ${type} refusé par le serveur : ${refused}`)
  const accessToken = fragment.get('access_token')
  const refreshToken = fragment.get('refresh_token')
  if (!accessToken || !refreshToken) throw new Error(`lien ${type} : pas de session dans la redirection`)
  return {
    fragment: target.hash,
    refreshToken,
    amr: amrMethods(accessToken),
    // Adresse de retour retenue par le serveur : la Site URL si `redirect_to` n'est pas autorisée.
    returnedTo: `${target.origin}${target.pathname}`,
  }
}

const refresh = (refreshToken) => authCall('POST', '/token?grant_type=refresh_token', { body: { refresh_token: refreshToken } })

/** Connexion par mot de passe ; la session ouverte est refermée aussitôt. */
async function signIn(email, password) {
  const res = await authCall('POST', '/token?grant_type=password', { body: { email, password } })
  if (res.json?.access_token) await authCall('POST', '/logout?scope=local', { token: res.json.access_token })
  return res
}

// ─── Navigateur ──────────────────────────────────────────────────────────────

const foreignBases = new Set()

async function newContext(browser) {
  const context = await browser.newContext({
    viewport: { width: 375, height: 812 },
    isMobile: true,
    hasTouch: true,
    locale: 'fr-FR',
    timezoneId: 'Europe/Paris',
    // Sans service worker, toutes les requêtes de la page passent par Playwright.
    serviceWorkers: 'block',
  })
  await context.route(/^https:\/\/[^/]+\.supabase\.co\//, (route) => {
    const { origin, host } = new URL(route.request().url())
    if (origin === supabaseOrigin) return route.continue()
    foreignBases.add(host)
    return route.abort()
  })
  return context
}

const isAuthRequest = (response, method, path) =>
  response.request().method() === method && response.url().startsWith(`${supabaseUrl}/auth/v1${path}`)

/**
 * Fait l'action et rend les codes HTTP des réponses d'auth qu'elle doit provoquer, dans l'ordre des
 * `[méthode, chemin]` demandés. Les attentes sont posées avant l'action, sinon une réponse rapide
 * passerait avant elles. L'action et ses attentes sont suivies par un seul `Promise.all` : si l'une
 * échoue, les autres ont déjà un gestionnaire, et leur rejet plus tardif (délai, page fermée)
 * n'arrête pas Node avant le nettoyage (S1 de la revue BAR-1236).
 */
async function authStatuses(page, action, ...requests) {
  const responses = requests.map(([method, path]) =>
    page.waitForResponse((response) => isAuthRequest(response, method, path), { timeout: TIMEOUT }),
  )
  const [, ...received] = await Promise.all([Promise.resolve().then(action), ...responses])
  return received.map((response) => response.status())
}

const storedSessions = (page) =>
  page.evaluate(() => Object.keys(window.localStorage).filter((key) => /^sb-.+-auth-token$/.test(key)).length)

// ─── Vérifications ───────────────────────────────────────────────────────────

const results = []
function check(id, label, ok, detail) {
  results.push({ id, ok })
  console.log(`${ok ? '✅' : '❌'} ${id} ${label}${detail ? ` — ${detail}` : ''}`)
}

function info(label, detail) {
  console.log(`ℹ️  ${label} — ${detail}`)
}

/**
 * Une partie qui échoue (délai dépassé, lien refusé…) est notée, et la suite continue. Après un
 * arrêt demandé, aucune partie ne commence, et l'erreur que l'arrêt provoque (navigateur fermé)
 * n'est pas notée : la ligne « Arrêt » la remplace.
 */
async function part(id, label, run) {
  if (stopping) return
  try {
    await run()
  } catch (error) {
    if (!stopping) check(id, label, false, `interrompu : ${errorText(error)}`)
  }
}

// ─── Fin du script ───────────────────────────────────────────────────────────
// Une seule fois, quelle que soit la cause : fin des parties, erreur hors des parties, arrêt demandé
// (SIGINT, SIGTERM, SIGHUP). Le navigateur est fermé, les comptes jetables sont supprimés, puis le
// bilan est affiché. `with-vite.sh` laisse 5 s à la commande après son SIGTERM, avant SIGKILL : la
// fermeture est donc bornée à 2 s. Une base qui ne répond plus peut faire dépasser ce délai ; la
// ligne « Comptes jetables supprimés » manque alors, et les adresses affichées au début servent.

let browser = null
let finishing = null

async function deleteAccounts() {
  // Un compte est noté à la fin de l'appel qui le crée : on attend les appels en cours.
  await Promise.allSettled([...pendingUserCalls])
  let deleted = 0
  for (const [id, email] of createdUsers) {
    try {
      const res = await adminCall('DELETE', `/admin/users/${id}`)
      if (res.status === 200) deleted += 1
      else console.log(`⚠️ compte jetable ${email} non supprimé : ${outcome(res)}`)
    } catch (error) {
      console.log(`⚠️ compte jetable ${email} non supprimé : ${errorText(error)}`)
    }
  }
  console.log(`Comptes jetables supprimés : ${deleted}/${createdUsers.size}`)
}

function report() {
  if (foreignBases.size > 0) check('Z', 'l’appli n’a parlé qu’à la base vérifiée', false, `requêtes bloquées vers : ${[...foreignBases].join(', ')}`)
  const failed = results.filter((result) => !result.ok).length
  const conform = failed === 0 && results.length > 0
  console.log(conform ? `Conforme : ${results.length} vérifications.` : `NON CONFORME : ${failed} sur ${results.length}.`)
  process.exit(conform ? 0 : 1)
}

function finish() {
  finishing ??= (async () => {
    try {
      // Navigateur d'abord : l'appli cesse d'appeler la base pendant la suppression.
      await Promise.race([browser?.close().catch(() => {}), delay(2_000)])
      await deleteAccounts()
    } finally {
      report()
    }
  })()
  return finishing
}

for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) {
  process.on(signal, () => {
    if (stopping) {
      console.log(`⚠️ ${signal} reçu de nouveau : sortie sans attendre la suppression des comptes jetables.`)
      process.exit(1)
    }
    stopping = signal
    // Reçu pendant la suppression des comptes : les vérifications étaient finies, le bilan reste juste.
    if (!finishing) check('Arrêt', `${signal} reçu : vérification interrompue`, false)
    void finish()
  })
}

// Filet : une promesse rejetée que rien n'attend est notée comme un échec, et le script va jusqu'au
// nettoyage et au bilan. Sans ce gestionnaire, Node 24 s'arrête aussitôt, sans exécuter `finally`.
process.on('unhandledRejection', (reason) => {
  if (!stopping) check('Rejet', 'promesse rejetée sans gestionnaire', false, errorText(reason))
})

// ─── Parcours ────────────────────────────────────────────────────────────────

const stamp = `${Date.now()}`
const emailA = `verif-lien-${stamp}-a@example.com`
const emailC = `verif-lien-${stamp}-c@example.com`
const passwordA0 = strongPassword()
const passwordA1 = strongPassword()
const passwordC = strongPassword()

console.log(`Base : ${new URL(supabaseUrl).host}${isLocal ? ' (locale)' : ' (test)'} · appli : ${appUrl}`)
console.log(`Comptes jetables de ce lancement : ${emailA}, ${emailC}`)
try {
  browser = await chromium.launch({
    // Les signaux sont traités plus haut. Par défaut, Playwright ferme lui-même le navigateur, et
    // sur Ctrl-C il arrête Node sans attendre la suppression des comptes.
    handleSIGINT: false,
    handleSIGTERM: false,
    handleSIGHUP: false,
  })

  await part('A', '« mot de passe oublié », onglet rouvert puis « Annuler »', async () => {
    await createUser(emailA, passwordA0)
    const link = await emailLink('recovery', emailA, '/reset-password')
    check('A1', 'jeton du lien « mot de passe oublié »', link.amr.some((m) => EMAIL_LINK_METHODS.has(m)), `amr : ${link.amr.join(', ') || 'absent'} ; retour : ${link.returnedTo}`)
    const context = await newContext(browser)
    const first = await context.newPage()
    await first.goto(`${appUrl}/reset-password${link.fragment}`)
    await first.getByTestId('reset-password-form').waitFor({ timeout: TIMEOUT })
    await first.close()
    // Nouvel onglet : l'indicateur de l'onglet n'y est plus, c'est le jeton gardé qui aiguille.
    const page = await context.newPage()
    await page.goto(`${appUrl}/concerts`)
    await page.waitForURL(/\/reset-password$/, { timeout: TIMEOUT })
    await page.getByTestId('reset-password-form').waitFor({ timeout: TIMEOUT })
    check('A2', 'nouvel onglet : /concerts mène au nouveau mot de passe', true)
    const [logoutStatus] = await authStatuses(page, () => page.getByTestId('reset-password-cancel').click(), ['POST', '/logout'])
    await page.waitForURL(/\/login$/, { timeout: TIMEOUT })
    const left = await storedSessions(page)
    check('A3', '« Annuler » : /login, session fermée', logoutStatus === 204 && left === 0, `POST /logout ${logoutStatus}, sessions gardées : ${left}`)
    await context.close()
    const after = await refresh(link.refreshToken)
    check('A4', 'jeton de rafraîchissement du lien refusé après « Annuler »', after.status === 400, outcome(after))
  })

  await part('B', '« mot de passe oublié », nouveau mot de passe enregistré', async () => {
    if (![...createdUsers.values()].includes(emailA)) await createUser(emailA, passwordA0)
    const link = await emailLink('recovery', emailA, '/reset-password')
    const context = await newContext(browser)
    const page = await context.newPage()
    await page.goto(`${appUrl}/reset-password${link.fragment}`)
    await page.getByTestId('reset-password-form').waitFor({ timeout: TIMEOUT })
    await page.getByTestId('reset-password-next').fill(passwordA1)
    await page.getByTestId('reset-password-confirm').fill(passwordA1)
    const [updateStatus, logoutStatus] = await authStatuses(
      page,
      () => page.getByTestId('reset-password-save').click(),
      ['PUT', '/user'],
      ['POST', '/logout'],
    )
    await page.waitForURL(/\/login$/, { timeout: TIMEOUT })
    await page.getByText(PASSWORD_RESET_NOTICE).waitFor({ timeout: TIMEOUT })
    const left = await storedSessions(page)
    check('B1', 'enregistré depuis le lien, session fermée, /login avec le message', updateStatus === 200 && logoutStatus === 204 && left === 0, `PUT /user ${updateStatus}, POST /logout ${logoutStatus}, sessions gardées : ${left}`)
    await context.close()
    const after = await refresh(link.refreshToken)
    check('B2', 'ancien jeton de rafraîchissement du lien refusé', after.status === 400, outcome(after))
    const withNew = await signIn(emailA, passwordA1)
    const withOld = await signIn(emailA, passwordA0)
    check('B3', 'nouveau mot de passe accepté, ancien refusé', withNew.status === 200 && withOld.status === 400, `nouveau ${outcome(withNew)} ; ancien ${outcome(withOld)}`)
  })

  await part('C', 'confirmation d’inscription', async () => {
    const link = await emailLink('signup', emailC, '/login', passwordC)
    // Pour mémoire : ce jeton ouvrirait une session de lien (`otp`), d'où sa fermeture par l'appli.
    info('C1 jeton du lien de confirmation', `amr : ${link.amr.join(', ') || 'absent'} ; retour : ${link.returnedTo}`)
    const context = await newContext(browser)
    const page = await context.newPage()
    const [logoutStatus] = await authStatuses(page, () => page.goto(`${appUrl}/login${link.fragment}`), ['POST', '/logout'])
    await page.getByText(EMAIL_CONFIRMED_NOTICE).waitFor({ timeout: TIMEOUT })
    const prefilled = (await page.getByLabel('Adresse email').inputValue()) === emailC
    const left = await storedSessions(page)
    const hashLeft = new URL(page.url()).hash !== ''
    check('C2', '/login : adresse confirmée et remplie, sans session, jetons retirés de l’adresse', logoutStatus === 204 && left === 0 && !hashLeft && prefilled, `POST /logout ${logoutStatus}, sessions gardées : ${left}, fragment ${hashLeft ? 'resté' : 'retiré'}, adresse ${prefilled ? 'remplie' : 'absente'}`)
    await context.close()
    const after = await refresh(link.refreshToken)
    check('C3', 'jeton de rafraîchissement du lien de confirmation refusé', after.status === 400, outcome(after))
    const signedIn = await signIn(emailC, passwordC)
    check('C4', 'connexion avec le mot de passe de l’inscription', signedIn.status === 200, outcome(signedIn))
  })
} catch (error) {
  // Hors des parties : Chromium qui ne démarre pas, par exemple.
  if (!stopping) check('Script', 'erreur hors des parties A, B et C', false, errorText(error))
} finally {
  await finish()
}
