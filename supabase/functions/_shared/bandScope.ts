// BAR-1172 (G13, contrat multi-groupe §4) : accès service_role borné au groupe.
//
// Les fonctions edge utilisent la clé service_role, qui contourne la RLS. Le
// client brut ne sort donc jamais de _shared (auth.ts, scheduler.ts) : les
// fonctions reçoivent seulement ce client « par groupe », qui
// - ajoute `band_id = <groupe>` à chaque lecture, modification et suppression ;
// - pose `band_id = <groupe>` sur chaque insertion et chaque upsert, et refuse
//   une ligne qui apporte son propre band_id (le groupe ne vient que d'ici) ;
// - refuse un upsert dont la cible de conflit n'inclut pas band_id (G6) ;
// - refuse toute modification de band_id (G3 ; la base la refuse aussi) ;
// - refuse les tables sans band_id (bands, app_user_identities) ;
// - n'appelle que des fonctions SQL qui prennent le groupe en p_band_id, et
//   pose ce paramètre lui-même.
// Le groupe vient de requireMember (fiche app_users active trouvée à partir du
// JWT, G12) ou de la liste des groupes pour une tâche planifiée (scheduler.ts).
// Un test statique (edge-band-scope.test.ts) interdit tout autre accès.
//
// Module sans dépendance Deno : testé par vitest (bandScope.test.ts).
import type { SupabaseClient } from 'https://esm.sh/@supabase/supabase-js@2.47.0'

/** Tables sans band_id (liste blanche G5) : jamais accessibles par ce client. */
export const TABLES_WITHOUT_BAND_ID = ['bands', 'app_user_identities'] as const

/**
 * Fonctions SQL appelables, toutes exécutables par service_role seulement et
 * bornées au groupe reçu en premier paramètre (p_band_id).
 */
export const BAND_RPCS = ['drive_media_record_revisions', 'drive_media_root_owners'] as const
export type BandRpc = (typeof BAND_RPCS)[number]

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const TABLE_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/

export function isBandId(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value)
}

/** Erreur de programmation (jamais renvoyée telle quelle au client). */
export class BandScopeError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'BandScopeError'
  }
}

/** Sous-ensemble du client supabase-js utilisé ici (facilite les tests). */
export type RawServiceClient = Pick<SupabaseClient, 'from' | 'rpc'>

type RawTable = ReturnType<RawServiceClient['from']>
type Row = Record<string, unknown>
type UpsertOptions = NonNullable<Parameters<RawTable['upsert']>[1]>

/**
 * Mêmes signatures que supabase-js (les fonctions s'écrivent comme avant), avec
 * une cible de conflit obligatoire pour l'upsert.
 */
export type BandScopedTable = Pick<RawTable, 'select' | 'insert' | 'update' | 'delete'> & {
  upsert: (rows: Row | Row[], options: UpsertOptions & { onConflict: string }) => ReturnType<RawTable['upsert']>
}

export type BandScopedClient = {
  readonly bandId: string
  from: (table: string) => BandScopedTable
  rpc: (fn: BandRpc, args: Row) => ReturnType<RawServiceClient['rpc']>
}

function withBand(row: Row, bandId: string): Row {
  if (!row || typeof row !== 'object' || Array.isArray(row)) throw new BandScopeError('row must be an object')
  if (Object.prototype.hasOwnProperty.call(row, 'band_id')) {
    // Le groupe ne vient que de requireMember / scheduler : jamais d'une donnée reçue.
    throw new BandScopeError('band_id is set by the band scope only')
  }
  return { ...row, band_id: bandId }
}

/** Colonnes de la cible de conflit d'un upsert (`a,b,c`). */
export function conflictColumns(onConflict: unknown): string[] {
  if (typeof onConflict !== 'string') return []
  return onConflict
    .split(',')
    .map((c) => c.trim())
    .filter(Boolean)
}

/** Client service_role borné au groupe `bandId`. */
export function forBand(raw: RawServiceClient, bandId: string): BandScopedClient {
  if (!isBandId(bandId)) throw new BandScopeError('invalid band id')

  const from = (table: string): BandScopedTable => {
    if (!TABLE_PATTERN.test(table) || (TABLES_WITHOUT_BAND_ID as readonly string[]).includes(table)) {
      throw new BandScopeError(`table not allowed in band scope: ${table}`)
    }
    // Signature générique de supabase-js (type du résultat déduit des colonnes) :
    // la conversion évite de la réinstancier ici ; le filtre ne change pas le type.
    const select = ((columns?: string, options?: Parameters<RawTable['select']>[1]) =>
      raw.from(table).select(columns, options).eq('band_id', bandId)) as unknown as RawTable['select']
    const insert: RawTable['insert'] = (rows: Row | Row[], options?: Parameters<RawTable['insert']>[1]) =>
      raw
        .from(table)
        .insert(Array.isArray(rows) ? rows.map((r) => withBand(r, bandId)) : withBand(rows, bandId), options)
    const upsert: BandScopedTable['upsert'] = (rows, options) => {
      // G6 : la cible de conflit inclut toujours band_id, sinon un upsert
      // pourrait viser (et réécrire) la ligne d'un autre groupe.
      if (!conflictColumns(options?.onConflict).includes('band_id')) {
        throw new BandScopeError('upsert onConflict must include band_id')
      }
      return raw
        .from(table)
        .upsert(Array.isArray(rows) ? rows.map((r) => withBand(r, bandId)) : withBand(rows, bandId), options)
    }
    const update: RawTable['update'] = (values: Row, options?: Parameters<RawTable['update']>[1]) => {
      if (!values || typeof values !== 'object' || Object.prototype.hasOwnProperty.call(values, 'band_id')) {
        throw new BandScopeError('band_id is immutable')
      }
      return raw.from(table).update(values, options).eq('band_id', bandId)
    }
    const remove: RawTable['delete'] = (options) => raw.from(table).delete(options).eq('band_id', bandId)
    return { select, insert, upsert, update, delete: remove }
  }

  const rpc = (fn: BandRpc, args: Row) => {
    if (!(BAND_RPCS as readonly string[]).includes(fn)) throw new BandScopeError(`rpc not allowed: ${fn}`)
    if (!args || typeof args !== 'object' || Object.prototype.hasOwnProperty.call(args, 'p_band_id')) {
      throw new BandScopeError('p_band_id is set by the band scope only')
    }
    return raw.rpc(fn, { p_band_id: bandId, ...args })
  }

  return Object.freeze({ bandId, from, rpc })
}
