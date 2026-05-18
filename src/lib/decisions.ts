import { supabase } from '@/lib/supabase'
import { isE2EMode } from '@/lib/e2e'

export type DecisionTemplateType = 'story' | 'post' | 'reel' | 'date' | 'binary' | 'google_drive'
export type DecisionStatus = 'open' | 'closed'
export type DecisionVoteValue = 'approve' | 'reject' | 'abstain'

export interface Decision {
  id: string
  title: string
  description: string | null
  template_type: DecisionTemplateType
  status: DecisionStatus
  created_by: string | null
  deadline: string | null
  created_at: string
  updated_at: string
}

export interface DecisionVersion {
  id: string
  decision_id: string
  version_number: number
  title: string | null
  description: string | null
  media_url: string | null
  google_drive_url: string | null
  date_option: string | null
  drive_file_id: string | null
  drive_file_name: string | null
  drive_mime_type: string | null
  publication_date: string | null
  content_urls: { drive_file_id: string; drive_file_name: string; drive_mime_type: string }[] | null
  content_text: string | null
  music: string | null
  tags: string[] | null
  is_active: boolean
  created_by: string | null
  created_at: string
}

export interface DecisionVote {
  id: string
  decision_id: string
  version_id: string | null
  user_id: string
  vote: DecisionVoteValue
  created_at: string
  updated_at: string
}

export interface DecisionComment {
  id: string
  decision_id: string
  version_id: string | null
  user_id: string
  content: string
  created_at: string
  updated_at: string
}

export interface TemplateConfig {
  label: string
  description: string
  color: string
}

export const TEMPLATE_CONFIG: Record<DecisionTemplateType, TemplateConfig> = {
  story:        { label: 'Story',          description: "Validation d'une story Instagram / TikTok", color: 'bg-pink-500' },
  post:         { label: 'Post',           description: "Validation d'un post Instagram / Facebook", color: 'bg-blue-500' },
  reel:         { label: 'Reel',           description: "Validation d'un reel Instagram",            color: 'bg-purple-500' },
  date:         { label: 'Choix de date',  description: "Validation d'un choix de date",             color: 'bg-green-500' },
  binary:       { label: 'Oui / Non',      description: 'Validation binaire (oui ou non)',           color: 'bg-amber-500' },
  google_drive: { label: 'Google Drive',   description: "Validation d'un document Google Drive",     color: 'bg-teal-500' },
}

export const VOTE_CONFIG: Record<DecisionVoteValue, { label: string; color: string }> = {
  approve: { label: 'Approuver', color: 'text-emerald-500' },
  reject:  { label: 'Refuser',   color: 'text-red-500' },
  abstain: { label: "S'abstenir", color: 'text-zinc-400' },
}

// --- Decisions ---

export async function listDecisions(): Promise<Decision[]> {
  if (isE2EMode()) return []
  const { data, error } = await supabase
    .from('decisions')
    .select('*')
    .order('created_at', { ascending: false })
  if (error) throw error
  return (data ?? []) as Decision[]
}

export async function getDecision(id: string): Promise<Decision | null> {
  if (isE2EMode()) return null
  const { data, error } = await supabase.from('decisions').select('*').eq('id', id).single()
  if (error) throw error
  return data as Decision | null
}

export async function createDecision(
  draft: Omit<Decision, 'id' | 'created_at' | 'updated_at'>
): Promise<Decision> {
  const { data, error } = await supabase.from('decisions').insert(draft).select().single()
  if (error) throw error
  return data as Decision
}

export async function updateDecision(
  id: string,
  patch: Partial<Pick<Decision, 'title' | 'description' | 'status' | 'deadline'>>
): Promise<void> {
  const { error } = await supabase.from('decisions').update(patch).eq('id', id)
  if (error) throw error
}

export async function deleteDecision(id: string): Promise<void> {
  const { error } = await supabase.from('decisions').delete().eq('id', id)
  if (error) throw error
}

// --- Versions ---

export async function listDecisionVersions(decisionId: string): Promise<DecisionVersion[]> {
  if (isE2EMode()) return []
  const { data, error } = await supabase
    .from('decision_versions')
    .select('*')
    .eq('decision_id', decisionId)
    .order('version_number', { ascending: true })
  if (error) throw error
  return (data ?? []) as DecisionVersion[]
}

export async function createDecisionVersion(
  draft: Omit<DecisionVersion, 'id' | 'created_at'>
): Promise<DecisionVersion> {
  const { data, error } = await supabase.from('decision_versions').insert(draft).select().single()
  if (error) throw error
  return data as DecisionVersion
}

export async function updateDecisionVersion(
  id: string,
  patch: Partial<Pick<DecisionVersion, 'title' | 'description' | 'media_url' | 'google_drive_url' | 'date_option' | 'drive_file_id' | 'drive_file_name' | 'drive_mime_type' | 'publication_date' | 'content_urls' | 'content_text' | 'music' | 'tags' | 'is_active'>>
): Promise<void> {
  const { error } = await supabase.from('decision_versions').update(patch).eq('id', id)
  if (error) throw error
}

export async function deleteDecisionVersion(id: string): Promise<void> {
  const { error } = await supabase.from('decision_versions').delete().eq('id', id)
  if (error) throw error
}

// --- Votes ---

export async function listDecisionVotes(decisionId: string): Promise<DecisionVote[]> {
  if (isE2EMode()) return []
  const { data, error } = await supabase
    .from('decision_votes')
    .select('*')
    .eq('decision_id', decisionId)
  if (error) throw error
  return (data ?? []) as DecisionVote[]
}

export async function upsertDecisionVote(
  decisionId: string,
  userId: string,
  vote: DecisionVoteValue,
  versionId?: string | null
): Promise<void> {
  const { error } = await supabase
    .from('decision_votes')
    .upsert(
      { decision_id: decisionId, user_id: userId, vote, version_id: versionId ?? null },
      { onConflict: 'decision_id,user_id' }
    )
  if (error) throw error
}

export async function deleteDecisionVote(decisionId: string, userId: string): Promise<void> {
  const { error } = await supabase
    .from('decision_votes')
    .delete()
    .eq('decision_id', decisionId)
    .eq('user_id', userId)
  if (error) throw error
}

// --- Comments ---

export async function listDecisionComments(decisionId: string): Promise<DecisionComment[]> {
  if (isE2EMode()) return []
  const { data, error } = await supabase
    .from('decision_comments')
    .select('*')
    .eq('decision_id', decisionId)
    .order('created_at', { ascending: true })
  if (error) throw error
  return (data ?? []) as DecisionComment[]
}

export async function createDecisionComment(
  draft: Pick<DecisionComment, 'decision_id' | 'user_id' | 'content' | 'version_id'>
): Promise<DecisionComment> {
  const { data, error } = await supabase.from('decision_comments').insert(draft).select().single()
  if (error) throw error
  return data as DecisionComment
}

export async function deleteDecisionComment(id: string): Promise<void> {
  const { error } = await supabase.from('decision_comments').delete().eq('id', id)
  if (error) throw error
}
