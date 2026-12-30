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
// supprimés à la fin, même en cas d'échec.
//
// Usage, depuis la racine du dépôt, après `npm ci` et les étapes Chromium de GUIDE.md
// (« Tests E2E (Playwright) dans un run d'agent ») :
//   export SUPABASE_URL=https://fjicharmrcxzngaacgke.supabase.co
//   export SUPABASE_ANON_KEY=…           # clé publique de la base de test
//   export SUPABASE_SERVICE_ROLE_KEY=…   # clé service de la base de test, jamais affichée
//   VITE_SUPABASE_URL="$SUPABASE_URL" VITE_SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
//     bash scripts/with-vite.sh --port 5199 -- sh -c 'node scripts/verif-liens-email-test.mjs "$CAPTURE_BASE_URL"'
// Sans les deux clés dans l'environnement, le script les demande à la CLI Supabase (connectée), en
// mémoire seulement. L'appli servie par Vite doit être branchée sur la même base : toute requête vers
// une autre base Supabase est bloquée et fait échouer la vérification.
//
// Bases acceptées : Test (`fjicharmrcxzngaacgke`) ou un Supabase local (`supabase start`). Jamais la prod.
// Affiche seulement des codes HTTP, des codes d'erreur, les méthodes `amr` des jetons et des adresses
// sans jeton : ni jeton, ni clé, ni mot de passe.
// Code de sortie : 0 si tout est conforme, 1 sinon, 2 si la configuration est incomplète.
import { chromium } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'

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

/** Clés de la base de test lues par la CLI Supabase, si l'environnement ne les donne pas. */
function keysFromCli() {
  if (isLocal) return {}
  try {
    const out = execFileSync('supabase', ['projects', 'api-keys', '--project-ref', TEST_REF, '-o', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    const keys = JSON.parse(out)
    const find = (name, type) => keys.find((key) => key.name === name)?.api_key ?? keys.find((key) => key.type === type)?.api_key
    return { anon: find('anon', 'publishable'), service: find('service_role', 'secret') }
  } catch {
    return {}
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

// ─── Appels à Supabase Auth ──────────────────────────────────────────────────

async function authCall(method, path, { key = anonKey, token, body } = {}) {
  const headers = { apikey: key, Authorization: `Bearer ${token ?? key}` }
  if (body) headers['Content-Type'] = 'application/json'
  const res = await fetch(`${supabaseUrl}/auth/v1${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    redirect: 'manual',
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

async function createUser(email, password) {
  const res = await adminCall('POST', '/admin/users', { email, password, email_confirm: true })
  if (res.status !== 200 || !res.json?.id) throw new Error(`création du compte jetable : ${outcome(res)}`)
  createdUsers.set(res.json.id, email)
}

/**
 * Lien d'e-mail produit par l'API d'administration, ouvert comme le ferait le navigateur : la
 * redirection de `/verify` porte la session dans le fragment. On garde le fragment pour l'appli, le
 * jeton de rafraîchissement pour la suite, et les méthodes `amr` du jeton d'accès.
 */
async function emailLink(type, email, path, password) {
  const res = await adminCall('POST', '/admin/generate_link', {
    type,
    email,
    ...(password ? { password } : {}),
    redirect_to: `${appUrl}${path}`,
  })
  if (res.status !== 200 || !res.json?.action_link) throw new Error(`generate_link ${type} : ${outcome(res)}`)
  const userId = res.json.id ?? res.json.user?.id
  if (userId) createdUsers.set(userId, email)
  const action = new URL(res.json.action_link)
  if (action.origin !== supabaseOrigin) throw new Error(`lien ${type} hors de la base vérifiée (${action.host})`)
  const verify = await fetch(action, { redirect: 'manual' })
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
const waitForLogout = (page) => page.waitForResponse((r) => isAuthRequest(r, 'POST', '/logout'), { timeout: TIMEOUT })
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

/** Message d'erreur sans jeton : Playwright peut recopier l'adresse du lien, fragment compris. */
const redact = (text) =>
  text
    .replace(/((?:access|refresh|provider)_token=)[^&\s'"]+/g, '$1<masqué>')
    .replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+/g, '<jeton masqué>')

/** Une partie qui échoue (délai dépassé, lien refusé…) est notée, et la suite continue. */
async function part(id, label, run) {
  try {
    await run()
  } catch (error) {
    const message = error instanceof Error ? error.message.split('\n')[0] : String(error)
    check(id, label, false, `interrompu : ${redact(message)}`)
  }
}

const stamp = `${Date.now()}`
const emailA = `verif-lien-${stamp}-a@example.com`
const emailC = `verif-lien-${stamp}-c@example.com`
const passwordA0 = strongPassword()
const passwordA1 = strongPassword()
const passwordC = strongPassword()

console.log(`Base : ${new URL(supabaseUrl).host}${isLocal ? ' (locale)' : ' (test)'} · appli : ${appUrl}`)
const browser = await chromium.launch()
try {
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
    const logout = waitForLogout(page)
    await page.getByTestId('reset-password-cancel').click()
    const logoutStatus = (await logout).status()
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
    const update = page.waitForResponse((r) => isAuthRequest(r, 'PUT', '/user'), { timeout: TIMEOUT })
    const logout = waitForLogout(page)
    await page.getByTestId('reset-password-save').click()
    const updateStatus = (await update).status()
    const logoutStatus = (await logout).status()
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
    const logout = waitForLogout(page)
    await page.goto(`${appUrl}/login${link.fragment}`)
    const logoutStatus = (await logout).status()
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
} finally {
  await browser.close()
  let deleted = 0
  for (const [id, email] of createdUsers) {
    const res = await adminCall('DELETE', `/admin/users/${id}`)
    if (res.status === 200) deleted += 1
    else console.log(`⚠️ compte jetable ${email} non supprimé : ${outcome(res)}`)
  }
  console.log(`Comptes jetables supprimés : ${deleted}/${createdUsers.size}`)
}

if (foreignBases.size > 0) check('Z', 'l’appli n’a parlé qu’à la base vérifiée', false, `requêtes bloquées vers : ${[...foreignBases].join(', ')}`)
const failed = results.filter((result) => !result.ok).length
console.log(failed === 0 ? `Conforme : ${results.length} vérifications.` : `NON CONFORME : ${failed} sur ${results.length}.`)
process.exit(failed === 0 ? 0 : 1)
