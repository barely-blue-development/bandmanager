/**
 * Harnais `?__e2e` des publications (BAR-214, specs BAR-216). Uniquement en mode E2E
 * (`isE2EMode()`, jamais en production). Joue le rôle de la base : états d'élément et de
 * publication selon les règles de BAR-213 (veto > fichier Drive modifié [BAR-224] > à
 * modifier > validé par tous les votants attendus, auteur exclu), report des votes par
 * empreinte, verdict figé à la publication.
 * Stocké avec les décisions E2E (même clé localStorage).
 */
import { E2E_BAND_ID, getE2EUser } from '@/lib/e2e'
import {
  e2eDecisionRow,
  e2eVersionRow,
  readE2EDecisions,
  writeE2EDecisions,
  type E2EDecisionsDb,
} from '@/lib/e2e-decisions'
import type { Decision, DecisionVersion } from '@/lib/decisions'
import type {
  ElementState,
  ElementVote,
  ElementVoteValue,
  PublicationElement,
  PublicationState,
  PublicationStateValue,
  SavePublicationResult,
} from '@/lib/publications'

const E2E_EMAIL = 'e2e@example.com'
const OTHER = '00000000-0000-0000-0000-000000000002'
/** Membres actifs : l'utilisateur E2E et trois autres. */
const MEMBERS: Array<{ uid: string; email: string }> = [
  { uid: '00000000-0000-0000-0000-000000000001', email: E2E_EMAIL },
  { uid: OTHER, email: 'lea@example.com' },
  { uid: '00000000-0000-0000-0000-000000000003', email: 'sam@example.com' },
  { uid: '00000000-0000-0000-0000-000000000004', email: 'noa@example.com' },
]
const CREATED = '2026-12-01T10:00:00.000Z'
const FUTURE_DATE = '2099-06-20T16:00:00.000Z'
const FUTURE_DEADLINE = '2099-06-19T16:00:00.000Z'

/** Faux sélecteur Drive : 3 fichiers, le 3ᵉ n'est pas partagé avec le groupe. */
export const E2E_DRIVE_FILES = [
  { id: 'e2eScene00001', name: 'scene-rex.jpg', mimeType: 'image/jpeg' },
  { id: 'e2eFoule00002', name: 'foule.jpg', mimeType: 'image/jpeg' },
  { id: 'e2ePrive00003', name: 'perso.jpg', mimeType: 'image/jpeg' },
]
export const isE2EPrivateFile = (id: string) => id.includes('Prive')
/** Vidéo récente : Drive n'a pas encore de miniature (404 no_thumbnail → processing, BAR-237). */
export const isE2EVideoWithoutThumbnail = (id: string) => id.includes('Video')
/**
 * Dernière révision observée par le serveur pour un fichier (drive_file_revisions, BAR-224),
 * simulée : un id contenant « Modif » est passé en r2 après l'envoi au vote (BAR-465).
 */
function observedRevision(fileId: string | null): string | null {
  if (!fileId) return null
  return fileId.includes('Modif') ? 'h:r2' : 'h:r1'
}

export interface E2EPublicationsDb {
  elements: PublicationElement[]
  elementVotes: ElementVote[]
  meta: Record<string, { published_at?: string; published_url?: string | null; withdrawn?: boolean }>
}

type Db = E2EDecisionsDb & Partial<E2EPublicationsDb>
type VersionRow = DecisionVersion & { is_draft?: boolean }

function fingerprint(e: Partial<PublicationElement>): string {
  switch (e.kind) {
    case 'media':
      // BAR-224 : la révision entre dans l'empreinte (fichier modifié = votes non reportés).
      return `media:${e.drive_file_id}:${e.format}:${e.drive_revision}`
    case 'caption':
      return `caption:${e.caption}`
    case 'tags':
      return `tags:${(e.tags ?? []).join(',')}`
    case 'music':
      return `music:${e.music_title}|${e.music_artist}|${e.music_url}`
    default:
      return `date:${e.publication_date}`
  }
}

function row(decisionId: string, versionId: string, e: Partial<PublicationElement>): PublicationElement {
  const base: PublicationElement = {
    id: `${versionId}-${e.kind}-${e.position ?? 1}`,
    band_id: E2E_BAND_ID,
    decision_id: decisionId,
    version_id: versionId,
    kind: 'caption',
    position: 1,
    drive_file_id: null,
    drive_revision: null,
    file_name: null,
    mime_type: null,
    media_type: null,
    format: null,
    legacy_url: null,
    caption: null,
    tags: null,
    music_title: null,
    music_artist: null,
    music_url: null,
    publication_date: null,
    fingerprint: '',
    created_at: CREATED,
    ...e,
  }
  // Comme le déclencheur de la base : révision observée copiée à la création de l'élément.
  if (base.kind === 'media' && base.drive_revision === null)
    base.drive_revision = observedRevision(base.drive_file_id)
  return { ...base, fingerprint: fingerprint(base) }
}

function fullContent(
  decisionId: string,
  versionId: string,
  caption = 'Samedi on remet ça au Rex 🎸 Places au bar.'
) {
  return [
    ...E2E_DRIVE_FILES.slice(0, 2).map((f, i) =>
      row(decisionId, versionId, {
        kind: 'media',
        position: i + 1,
        drive_file_id: f.id,
        file_name: f.name,
        mime_type: f.mimeType,
        media_type: 'photo',
        format: 'post',
      })
    ),
    row(decisionId, versionId, {
      kind: 'media',
      position: 3,
      drive_file_id: 'e2eVideo00004',
      file_name: 'balance.mp4',
      mime_type: 'video/mp4',
      media_type: 'video',
      format: 'post',
    }),
    row(decisionId, versionId, { kind: 'caption', caption }),
    row(decisionId, versionId, { kind: 'tags', tags: ['#live', '#rex', '@lerex'] }),
    row(decisionId, versionId, {
      kind: 'music',
      music_title: 'Blue Hour',
      music_artist: 'Barely Blue',
      music_url: null,
    }),
    row(decisionId, versionId, { kind: 'publication_date', publication_date: FUTURE_DATE }),
  ]
}

function vote(
  el: PublicationElement,
  member: (typeof MEMBERS)[number],
  value: ElementVoteValue,
  comment: string | null = null
): ElementVote {
  return {
    id: `${el.id}-${member.uid}`,
    band_id: E2E_BAND_ID,
    decision_id: el.decision_id,
    version_id: el.version_id,
    element_id: el.id,
    user_id: member.uid,
    voter_email: member.email,
    value,
    comment,
    carried_from: null,
    created_at: CREATED,
    updated_at: CREATED,
  }
}

/** Amorces de BAR-216 (en-tête de e2e/decisions-publication.spec.ts). */
export function seedE2EPublications(): {
  decisions: Decision[]
  versions: DecisionVersion[]
  pubs: E2EPublicationsDb
} {
  const decisions: Decision[] = []
  const versions: DecisionVersion[] = []
  const pubs: E2EPublicationsDb = { elements: [], elementVotes: [], meta: {} }
  const me = getE2EUser().id
  const others = MEMBERS.slice(1)

  const add = (id: string, title: string, extra: Partial<Decision> = {}, n = 1) => {
    decisions.push(
      e2eDecisionRow(id, title, 'element_review', {
        subject: 'social_post',
        vote_system: 'element_review',
        deadline: FUTURE_DEADLINE,
        ...extra,
      })
    )
    for (let i = 1; i <= n; i++) versions.push(e2eVersionRow(id, i))
    const elements = fullContent(id, `${id}-v${n}`)
    pubs.elements.push(...elements)
    return elements
  }
  const find = (els: PublicationElement[], kind: PublicationElement['kind']) =>
    els.find((e) => e.kind === kind)!

  add('e2e-pub-vote', 'Post du concert au Rex')
  add('e2e-pub-own', 'Ma story de la balance', { created_by: me })

  const veto = add('e2e-pub-veto', 'Post affiche de janvier')
  // others[0] (Léa) est l'autrice : son vote ne compterait pas (règle 1).
  pubs.elementVotes.push(
    vote(find(veto, 'caption'), others[1], 'veto', 'La date est fausse : c’est le 20, pas le 19.')
  )

  const ready = add('e2e-pub-ready', 'Post prêt à partir', { created_by: me })
  for (const el of ready) for (const m of others) pubs.elementVotes.push(vote(el, m, 'ok'))

  const blocked = add('e2e-pub-blocked', 'Reel de la tournée')
  pubs.elementVotes.push(vote(find(blocked, 'music'), others[1], 'veto', 'Droits non réglés sur ce morceau.'))

  // Version 2 : seule la légende change ; les autres éléments gardent leurs votes (report).
  const v1 = fullContent('e2e-pub-v2', 'e2e-pub-v2-v1', 'On joue samedi au Rex')
  pubs.elements.push(...v1)
  pubs.elementVotes.push(vote(find(v1, 'caption'), others[1], 'change', 'Ajouter l’heure.'))
  const v2 = add('e2e-pub-v2', 'Post annonce (corrigé)', {}, 2)
  const caption2 = find(v2, 'caption')
  caption2.caption = 'On joue samedi 20h au Rex !'
  caption2.fingerprint = fingerprint(caption2)
  for (const el of v1.filter((e) => e.kind !== 'caption'))
    for (const m of others.slice(1)) {
      const target = pubs.elements.find(
        (e) => e.version_id === 'e2e-pub-v2-v2' && e.fingerprint === el.fingerprint
      )!
      pubs.elementVotes.push({ ...vote(target, m, 'ok'), carried_from: `${el.id}-${m.uid}` })
    }

  const expired = add('e2e-pub-expired', 'Post resté sans réponse', {
    created_by: me,
    deadline: '2026-12-01T17:00:00.000Z',
  })
  pubs.elementVotes.push(vote(find(expired, 'caption'), others[0], 'ok'))

  // BAR-465 : un fichier Drive a changé depuis l'envoi. L'auteur voit « Fichier Drive modifié »
  // au lieu de « Prête à publier » (tout le reste est validé) ; un votant voit la même alerte.
  const changeFile = (els: PublicationElement[], position: number, id: string) => {
    const media = els.find((e) => e.kind === 'media' && e.position === position)!
    media.drive_file_id = id
    media.drive_revision = 'h:r1' // révision à l'envoi ; observée depuis : r2
    media.fingerprint = fingerprint(media)
  }
  const modified = add('e2e-pub-modifie', 'Carrousel de la release party', { created_by: me })
  changeFile(modified, 2, 'e2eFouleModif02')
  for (const el of modified) for (const m of others) pubs.elementVotes.push(vote(el, m, 'ok'))

  const modifiedVote = add('e2e-pub-modifie-vote', 'Story des coulisses')
  changeFile(modifiedVote, 1, 'e2eSceneModif01')
  for (const el of modifiedVote) for (const m of others.slice(1)) pubs.elementVotes.push(vote(el, m, 'ok'))

  return { decisions, versions, pubs }
}

// --- Lecture / écriture ---

function read(): Db & E2EPublicationsDb {
  const db = readE2EDecisions() as Db
  return { ...db, elements: db.elements ?? [], elementVotes: db.elementVotes ?? [], meta: db.meta ?? {} }
}

function write(db: Db) {
  writeE2EDecisions(db)
}

function authorEmail(d: Decision): string | undefined {
  return MEMBERS.find((m) => m.uid === d.created_by)?.email
}

function expectedVoters(d: Decision): string[] {
  const author = authorEmail(d)
  return MEMBERS.map((m) => m.email).filter((e) => e !== author)
}

function latestVersion(db: Db, decisionId: string): VersionRow | undefined {
  return (db.versions as VersionRow[])
    .filter((v) => v.decision_id === decisionId && !v.is_draft)
    .sort((a, b) => b.version_number - a.version_number)[0]
}

function draftVersion(db: Db, decisionId: string): VersionRow | undefined {
  return (db.versions as VersionRow[]).find((v) => v.decision_id === decisionId && v.is_draft)
}

function statesOf(db: ReturnType<typeof read>, d: Decision, versionId: string): ElementState[] {
  const expected = expectedVoters(d)
  const v = db.versions.find((x) => x.id === versionId)
  return db.elements
    .filter((e) => e.version_id === versionId)
    .map((e) => {
      const votes = db.elementVotes.filter((x) => x.element_id === e.id && expected.includes(x.voter_email))
      const ok = votes.filter((x) => x.value === 'ok').length
      const change = votes.filter((x) => x.value === 'change').length
      const veto = votes.filter((x) => x.value === 'veto').length
      return {
        element_id: e.id,
        version_id: versionId,
        version_number: v?.version_number ?? 1,
        kind: e.kind,
        position: e.position,
        ok,
        change,
        veto,
        voters_expected: expected.length,
        pending: Math.max(expected.length - votes.length, 0),
        status:
          veto > 0
            ? 'blocked'
            : e.kind === 'media' &&
                e.drive_revision !== null &&
                observedRevision(e.drive_file_id) !== e.drive_revision
              ? 'content_changed'
              : change > 0
                ? 'changes_requested'
                : ok >= expected.length
                  ? 'validated'
                  : 'pending',
        my_vote:
          db.elementVotes.find((x) => x.element_id === e.id && x.voter_email === E2E_EMAIL)?.value ?? null,
      } satisfies ElementState
    })
}

export function e2eGetPublicationState(decisionId: string): PublicationState | null {
  const db = read()
  const d = db.decisions.find((x) => x.id === decisionId)
  if (!d) return null
  const lv = latestVersion(db, decisionId)
  const states = lv ? statesOf(db, d, lv.id) : []
  const meta = db.meta[decisionId] ?? {}
  const count = (s: string) => states.filter((x) => x.status === s).length
  const passed = !!d.deadline && Date.now() >= new Date(d.deadline).getTime()
  const state: PublicationStateValue = meta.published_at
    ? 'published'
    : meta.withdrawn
      ? 'withdrawn'
      : d.status === 'draft'
        ? 'draft'
        : count('blocked') > 0
          ? 'blocked'
          : count('content_changed') > 0
            ? 'content_changed'
            : count('changes_requested') > 0
              ? 'changes_requested'
              : states.length > 0 && count('validated') === states.length
                ? 'ready'
                : passed
                  ? 'deadline_passed'
                  : 'in_review'
  const isAuthor = d.created_by === getE2EUser().id
  return {
    decision_id: d.id,
    created_by: d.created_by,
    state,
    version_id: lv?.id ?? null,
    version_number: lv?.version_number ?? null,
    elements_count: states.length,
    validated_count: count('validated'),
    changes_count: count('changes_requested'),
    blocked_count: count('blocked'),
    pending_count: count('pending'),
    voters_expected: expectedVoters(d).length,
    my_remaining_count: isAuthor ? null : states.filter((x) => !x.my_vote).length,
    deadline: d.deadline,
    deadline_passed: passed,
    draft_version_id: draftVersion(db, decisionId)?.id ?? null,
    closed_at: meta.published_at ?? null,
    published_url: meta.published_url ?? null,
    published_at: meta.published_at ?? null,
    content_changed_count: count('content_changed'),
  }
}

export function e2eListPublicationElements(decisionId: string): PublicationElement[] {
  return read().elements.filter((e) => e.decision_id === decisionId)
}

export function e2eListElementStates(versionId: string): ElementState[] {
  const db = read()
  const v = db.versions.find((x) => x.id === versionId)
  const d = v && db.decisions.find((x) => x.id === v.decision_id)
  return d ? statesOf(db, d, versionId) : []
}

export function e2eListElementVotes(versionId: string): ElementVote[] {
  return read().elementVotes.filter((v) => v.version_id === versionId)
}

function refuse(code: string): never {
  throw Object.assign(new Error(code), { code: 'P0001' })
}

function assertCanVote(db: ReturnType<typeof read>, decisionId: string) {
  const d = db.decisions.find((x) => x.id === decisionId)
  if (!d) refuse('decision_not_found')
  if (d.created_by === getE2EUser().id) refuse('decision_vote_author')
  if (d.status === 'closed' || db.meta[decisionId]?.published_at) refuse('decision_closed')
  if (d.deadline && Date.now() >= new Date(d.deadline).getTime()) refuse('decision_deadline_passed')
}

export function e2eCastElementVote(
  decisionId: string,
  versionId: string,
  elementId: string,
  value: ElementVoteValue,
  comment?: string | null
) {
  const db = read()
  assertCanVote(db, decisionId)
  if (value !== 'ok' && !comment?.trim()) refuse('decision_element_comment_required')
  const now = new Date().toISOString()
  const existing = db.elementVotes.find((v) => v.element_id === elementId && v.voter_email === E2E_EMAIL)
  if (existing) Object.assign(existing, { value, comment: value === 'ok' ? null : comment, updated_at: now })
  else {
    const el = db.elements.find((e) => e.id === elementId)
    if (!el || el.version_id !== versionId) refuse('decision_element_not_found')
    db.elementVotes.push({
      ...vote(el, MEMBERS[0], value, value === 'ok' ? null : (comment ?? null)),
      created_at: now,
      updated_at: now,
    })
  }
  write(db)
}

export function e2eApproveRemaining(decisionId: string, versionId: string): number {
  const db = read()
  assertCanVote(db, decisionId)
  const todo = db.elements.filter(
    (e) =>
      e.version_id === versionId &&
      !db.elementVotes.some((v) => v.element_id === e.id && v.voter_email === E2E_EMAIL)
  )
  db.elementVotes.push(...todo.map((e) => vote(e, MEMBERS[0], 'ok')))
  write(db)
  return todo.length
}

export function e2eMarkPublished(decisionId: string, url: string | null) {
  const state = e2eGetPublicationState(decisionId)
  // Même ordre que la base (BAR-224) : fichier modifié, puis « pas prête ».
  if (state && state.content_changed_count > 0) refuse('publication_media_changed')
  if (state?.state !== 'ready') refuse('publication_not_ready')
  const db = read()
  db.meta[decisionId] = { published_at: new Date().toISOString(), published_url: url }
  const d = db.decisions.find((x) => x.id === decisionId)
  if (d) d.status = 'closed'
  write(db)
}

export function e2eWithdraw(decisionId: string) {
  const db = read()
  db.meta[decisionId] = { ...db.meta[decisionId], withdrawn: true }
  const d = db.decisions.find((x) => x.id === decisionId)
  if (d) d.status = 'closed'
  write(db)
}

/** save_publication : version brouillon, contenu remplacé à chaque enregistrement. */
export function e2eSavePublication(
  decisionId: string | null,
  title: string,
  content: {
    media?: Array<Record<string, unknown>>
    caption?: string | null
    tags?: string[] | null
    music?: { title: string; artist: string | null; url: string | null } | null
    publication_date?: string | null
  },
  clientRequestId: string
): SavePublicationResult {
  const db = read()
  let d = decisionId
    ? db.decisions.find((x) => x.id === decisionId)
    : db.decisions.find((x) => x.client_request_id === clientRequestId)
  if (!d) {
    d = e2eDecisionRow(`e2e-pub-${clientRequestId.slice(0, 8)}`, title || 'Publication', 'element_review', {
      subject: 'social_post',
      vote_system: 'element_review',
      status: 'draft',
      created_by: getE2EUser().id,
      client_request_id: clientRequestId,
      deadline: null,
    })
    db.decisions.unshift(d)
  } else if (d.status === 'draft' && title) d.title = title
  let v = draftVersion(db, d.id)
  if (!v) {
    const n = (latestVersion(db, d.id)?.version_number ?? 0) + 1
    v = { ...e2eVersionRow(d.id, n), title, is_draft: true }
    db.versions.push(v)
  }
  const did = d.id
  const vid = v.id
  db.elements = db.elements.filter((e) => e.version_id !== vid)
  ;(content.media ?? []).forEach((m, i) =>
    db.elements.push(
      row(did, vid, {
        kind: 'media',
        position: i + 1,
        drive_file_id: String(m.drive_file_id ?? ''),
        file_name: (m.name as string) ?? null,
        mime_type: (m.mime_type as string) ?? null,
        media_type: (m.media_type as 'photo' | 'video') ?? 'photo',
        format: (m.format as PublicationElement['format']) ?? 'post',
      })
    )
  )
  if (content.caption) db.elements.push(row(did, vid, { kind: 'caption', caption: content.caption }))
  if (content.tags?.length) db.elements.push(row(did, vid, { kind: 'tags', tags: content.tags }))
  if (content.music?.title)
    db.elements.push(
      row(did, vid, {
        kind: 'music',
        music_title: content.music.title,
        music_artist: content.music.artist,
        music_url: content.music.url,
      })
    )
  if (content.publication_date)
    db.elements.push(row(did, vid, { kind: 'publication_date', publication_date: content.publication_date }))
  write(db)
  return { decision_id: did, version_id: vid, version_number: v.version_number, status: d.status }
}

/** submit_publication : envoi, report des votes des éléments de même empreinte. */
export function e2eSubmitPublication(decisionId: string, versionId: string, deadlineIso: string | null) {
  const db = read()
  const d = db.decisions.find((x) => x.id === decisionId)
  const v = (db.versions as VersionRow[]).find((x) => x.id === versionId)
  if (!d || !v) refuse('decision_not_found')
  const prev = latestVersion(db, decisionId)
  const date = db.elements.find(
    (e) => e.version_id === versionId && e.kind === 'publication_date'
  )?.publication_date
  v.is_draft = false
  if (prev) {
    for (const ne of db.elements.filter((e) => e.version_id === versionId)) {
      const pe = db.elements.find((e) => e.version_id === prev.id && e.fingerprint === ne.fingerprint)
      if (!pe) continue
      for (const pv of db.elementVotes.filter((x) => x.element_id === pe.id))
        db.elementVotes.push({
          ...pv,
          id: `${ne.id}-${pv.user_id}`,
          element_id: ne.id,
          version_id: versionId,
          carried_from: pv.id,
        })
    }
  }
  d.status = 'open'
  d.title = v.title ?? d.title
  d.deadline =
    deadlineIso ??
    (date ? new Date(new Date(date).getTime() - 24 * 60 * 60 * 1000).toISOString() : FUTURE_DEADLINE)
  write(db)
  return {
    decision_id: decisionId,
    version_id: versionId,
    version_number: v.version_number,
    deadline: d.deadline,
  }
}

export function e2eSetDeadline(decisionId: string, deadline: string | null) {
  const db = read()
  const d = db.decisions.find((x) => x.id === decisionId)
  if (d) d.deadline = deadline
  write(db)
}
