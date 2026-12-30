#!/usr/bin/env node
// Faux Supabase Auth, en mémoire, pour répéter `scripts/verif-liens-email-test.mjs` en local, sans
// base ni clé (BAR-1267). Il imite seulement les routes dont le script et l'appli ont besoin sur
// /login et /reset-password :
//   - comptes et liens d'administration ;
//   - `/verify` ;
//   - sessions et jetons de rafraîchissement ;
//   - `/user` et `/logout`.
// Les requêtes `/rest/v1` reçoivent une réponse vide. Ce faux serveur sert à tester le script
// lui-même (parcours, nettoyage, bilan) : seule la base de test fait foi pour le comportement de
// Supabase.
//
// Usage, depuis la racine du dépôt, après les étapes Chromium de GUIDE.md. Dans un run d'agent, tout
// dans une seule commande : chaque commande a son propre shell, et rien ne doit rester en arrière-plan.
//   node scripts/verif-liens-email-faux-auth.mjs [--port 54399] [--panne put-user] > /tmp/faux-auth.log 2>&1 &
//   FAUX_AUTH_PID=$!
//   export SUPABASE_URL=http://127.0.0.1:54399
//   export SUPABASE_ANON_KEY=faux-anon-local-00000000 SUPABASE_SERVICE_ROLE_KEY=faux-service-local-00000000
//   VITE_SUPABASE_URL="$SUPABASE_URL" VITE_SUPABASE_ANON_KEY="$SUPABASE_ANON_KEY" \
//     bash scripts/with-vite.sh --port 5199 -- sh -c 'node scripts/verif-liens-email-test.mjs "$CAPTURE_BASE_URL"'
//   curl -s http://127.0.0.1:54399/faux/comptes   # comptes restants, [] si le nettoyage a eu lieu
//   kill "$FAUX_AUTH_PID"                         # arrête le faux serveur
// `--panne put-user` : PUT /auth/v1/user ne répond jamais. La partie B échoue alors au milieu,
// après le clic sur « Enregistrer », quand l'attente de la réponse dépasse son délai.
// Chaque requête reçue est affichée (méthode, chemin, code), sans jeton.
import { createServer } from 'node:http'
import { randomBytes, randomUUID } from 'node:crypto'
import { parseArgs } from 'node:util'

const { values: options } = parseArgs({
  options: {
    port: { type: 'string', default: '54399' },
    panne: { type: 'string' },
  },
})
if (options.panne && options.panne !== 'put-user') {
  console.error(`ERREUR : panne inconnue (${options.panne}) ; seule « put-user » existe.`)
  process.exit(2)
}
const port = Number(options.port)
const origin = `http://127.0.0.1:${port}`

// Clés factices, sans valeur ailleurs : le script de vérification les lit dans l'environnement.
const ANON_KEY = 'faux-anon-local-00000000'
const SERVICE_KEY = 'faux-service-local-00000000'

const users = new Map() // id → { id, email, password, confirmedAt, createdAt }
const sessions = new Map() // id → { userId, method }
const refreshTokens = new Map() // jeton → { sessionId, used }
const linkTokens = new Map() // jeton → { type, userId, used }
const stalled = new Set() // réponses retenues par la panne

const now = () => Math.floor(Date.now() / 1000)
const base64url = (value) => Buffer.from(JSON.stringify(value)).toString('base64url')

function userJson(user) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    email_confirmed_at: user.confirmedAt,
    confirmed_at: user.confirmedAt,
    app_metadata: { provider: 'email', providers: ['email'] },
    user_metadata: {},
    identities: [],
    created_at: user.createdAt,
    updated_at: user.createdAt,
  }
}

/** Jeton d'accès au format de Supabase Auth (claims `amr`, `session_id`), signature factice. */
function accessToken(user, sessionId, method) {
  const header = base64url({ alg: 'HS256', typ: 'JWT' })
  const payload = base64url({
    aud: 'authenticated',
    exp: now() + 3600,
    iat: now(),
    sub: user.id,
    email: user.email,
    role: 'authenticated',
    aal: 'aal1',
    amr: [{ method, timestamp: now() }],
    session_id: sessionId,
  })
  return `${header}.${payload}.ZmF1eA`
}

function newRefreshToken(sessionId) {
  const token = randomBytes(12).toString('base64url')
  refreshTokens.set(token, { sessionId, used: false })
  return token
}

/** Nouvelle session : `otp` pour un lien d'e-mail, `password` pour une connexion par mot de passe. */
function openSession(user, method) {
  const sessionId = randomUUID()
  sessions.set(sessionId, { userId: user.id, method })
  return {
    access_token: accessToken(user, sessionId, method),
    refresh_token: newRefreshToken(sessionId),
    expires_in: 3600,
    expires_at: now() + 3600,
    token_type: 'bearer',
    user: userJson(user),
  }
}

/** Session du jeton d'accès présenté (`Authorization: Bearer …`), si elle est encore ouverte. */
function sessionOf(req) {
  const token = (req.headers.authorization ?? '').replace(/^Bearer /, '')
  try {
    const { session_id: id } = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'))
    const session = sessions.get(id)
    return session ? { id, ...session } : null
  } catch {
    return null
  }
}

function closeSessions(userId, keep = null) {
  for (const [id, session] of sessions) if (session.userId === userId && id !== keep) sessions.delete(id)
}

const findByEmail = (email) => [...users.values()].find((user) => user.email === email)

function readBody(req) {
  return new Promise((resolve) => {
    let raw = ''
    req.on('data', (chunk) => (raw += chunk))
    req.on('end', () => {
      try {
        resolve(raw ? JSON.parse(raw) : {})
      } catch {
        resolve({})
      }
    })
  })
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, origin)
  const path = url.pathname
  const shown = `${req.method} ${path}${url.search.replace(/((?:^|[?&])(?:token|code)=)[^&]+/g, '$1…')}`
  const cors = {
    'Access-Control-Allow-Origin': req.headers.origin ?? '*',
    'Access-Control-Allow-Headers': req.headers['access-control-request-headers'] ?? '*',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Expose-Headers': 'content-range,x-supabase-api-version',
  }
  const send = (status, body, headers = {}) => {
    console.log(`${shown} → ${status}`)
    res.writeHead(status, { ...cors, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers })
    res.end(body === undefined ? undefined : JSON.stringify(body))
  }

  if (req.method === 'OPTIONS') return send(204)
  if (path === '/faux/comptes' && req.method === 'GET') return send(200, [...users.values()].map((user) => user.email))
  // Comme chez Supabase, `/verify` est ouvert : le lien est suivi depuis l'e-mail, sans clé.
  const open = path === '/auth/v1/verify'
  if (!open && ![ANON_KEY, SERVICE_KEY].includes(req.headers.apikey)) return send(401, { message: 'Invalid API key' })
  const isAdmin = req.headers.apikey === SERVICE_KEY && req.headers.authorization === `Bearer ${SERVICE_KEY}`
  const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {}

  if (path.startsWith('/rest/v1/')) return send(200, req.method === 'GET' ? [] : null)

  if (path.startsWith('/auth/v1/admin/')) {
    if (!isAdmin) return send(403, { error_code: 'not_admin' })
    if (path === '/auth/v1/admin/users' && req.method === 'POST') {
      if (findByEmail(body.email)) return send(422, { error_code: 'email_exists' })
      const createdAt = new Date().toISOString()
      const user = { id: randomUUID(), email: body.email, password: body.password, confirmedAt: body.email_confirm ? createdAt : null, createdAt }
      users.set(user.id, user)
      return send(200, userJson(user))
    }
    if (path.startsWith('/auth/v1/admin/users/') && req.method === 'DELETE') {
      const id = path.slice('/auth/v1/admin/users/'.length)
      if (!users.delete(id)) return send(404, { error_code: 'user_not_found' })
      closeSessions(id)
      return send(200, {})
    }
    if (path === '/auth/v1/admin/generate_link' && req.method === 'POST') {
      let user = findByEmail(body.email)
      if (body.type === 'signup') {
        if (user?.confirmedAt) return send(422, { error_code: 'email_exists' })
        if (!user) {
          user = { id: randomUUID(), email: body.email, password: body.password, confirmedAt: null, createdAt: new Date().toISOString() }
          users.set(user.id, user)
        }
      } else if (body.type !== 'recovery') {
        return send(400, { error_code: 'validation_failed' })
      } else if (!user) {
        return send(404, { error_code: 'user_not_found' })
      }
      const token = randomBytes(16).toString('hex')
      linkTokens.set(token, { type: body.type, userId: user.id, used: false })
      const link = new URL('/auth/v1/verify', origin)
      link.search = new URLSearchParams({ token, type: body.type, redirect_to: body.redirect_to }).toString()
      return send(200, { ...userJson(user), action_link: link.href, verification_type: body.type, redirect_to: body.redirect_to })
    }
    return send(404, { error_code: 'not_found' })
  }

  // Lien de l'e-mail (flux implicite) : redirection 303, session dans le fragment.
  if (path === '/auth/v1/verify' && req.method === 'GET') {
    const redirectTo = url.searchParams.get('redirect_to')
    const link = linkTokens.get(url.searchParams.get('token'))
    if (!link || link.used || !users.has(link.userId)) {
      const error = new URLSearchParams({ error: 'access_denied', error_code: 'otp_expired', error_description: 'Email link is invalid or has expired' })
      return send(303, undefined, { Location: `${redirectTo}#${error}` })
    }
    link.used = true
    const user = users.get(link.userId)
    if (link.type === 'signup') user.confirmedAt = new Date().toISOString()
    const session = openSession(user, 'otp')
    const fragment = new URLSearchParams({
      access_token: session.access_token,
      expires_at: String(session.expires_at),
      expires_in: String(session.expires_in),
      refresh_token: session.refresh_token,
      token_type: 'bearer',
      type: link.type,
    })
    return send(303, undefined, { Location: `${redirectTo}#${fragment}` })
  }

  if (path === '/auth/v1/user') {
    const session = sessionOf(req)
    if (!session) return send(403, { error_code: 'session_not_found' })
    const user = users.get(session.userId)
    if (req.method === 'GET') return send(200, userJson(user))
    if (req.method === 'PUT') {
      if (options.panne === 'put-user') {
        console.log(`${shown} → (aucune réponse : panne put-user)`)
        stalled.add(res)
        return
      }
      if (body.password) {
        user.password = body.password
        closeSessions(user.id, session.id) // comme Supabase Auth : toutes les sessions sauf celle-ci
      }
      return send(200, userJson(user))
    }
  }

  if (path === '/auth/v1/logout' && req.method === 'POST') {
    const session = sessionOf(req)
    if (!session) return send(403, { error_code: 'session_not_found' })
    const scope = url.searchParams.get('scope') ?? 'global'
    if (scope === 'local') sessions.delete(session.id)
    else if (scope === 'others') closeSessions(session.userId, session.id)
    else closeSessions(session.userId)
    return send(204)
  }

  if (path === '/auth/v1/token' && req.method === 'POST') {
    const grant = url.searchParams.get('grant_type')
    if (grant === 'refresh_token') {
      const refresh = refreshTokens.get(body.refresh_token)
      if (!refresh || !sessions.has(refresh.sessionId)) return send(400, { error_code: 'refresh_token_not_found' })
      if (refresh.used) return send(400, { error_code: 'refresh_token_already_used' })
      refresh.used = true
      const session = sessions.get(refresh.sessionId)
      const user = users.get(session.userId)
      return send(200, {
        access_token: accessToken(user, refresh.sessionId, session.method),
        refresh_token: newRefreshToken(refresh.sessionId),
        expires_in: 3600,
        expires_at: now() + 3600,
        token_type: 'bearer',
        user: userJson(user),
      })
    }
    if (grant === 'password') {
      const user = findByEmail(body.email)
      if (!user || user.password !== body.password) return send(400, { error_code: 'invalid_credentials' })
      if (!user.confirmedAt) return send(400, { error_code: 'email_not_confirmed' })
      return send(200, openSession(user, 'password'))
    }
  }

  return send(404, { error_code: 'not_found' })
})

server.listen(port, '127.0.0.1', () => {
  console.log(`Faux Supabase Auth sur ${origin}${options.panne ? ` (panne : ${options.panne})` : ''}`)
})

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    const left = [...users.values()].map((user) => user.email)
    console.log(`Arrêt du faux Supabase Auth. Comptes restants : ${left.length}${left.length ? ` (${left.join(', ')})` : ''}`)
    for (const res of stalled) res.destroy()
    process.exit(0)
  })
}
