import { useMemo, useState } from 'react'
import { format, parseISO } from 'date-fns'
import { fr } from 'date-fns/locale'

import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/hooks/use-toast'
import type { ConcertPreparationMembers } from '@/hooks/useConcertPreparationMembers'

function formatChecklistDate(iso: string | null) {
  if (!iso) return null

  try {
    return format(parseISO(iso), "d MMM 'à' HH:mm", { locale: fr })
  } catch {
    return iso
  }
}

interface MemberChecklistCardProps {
  members: ConcertPreparationMembers
  currentEmail: string | null | undefined
}

/**
 * Bloc « Checklist des membres » de la page Préparation. Statuts illisibles (fonction edge en
 * échec) : le bloc le dit et propose « Réessayer », le reste de la page reste utilisable (BAR-965).
 */
export function MemberChecklistCard({ members, currentEmail }: MemberChecklistCardProps) {
  const { statuses, loadState, isRetrying, retry, setCompleted } = members
  const [isSaving, setIsSaving] = useState(false)

  const currentMemberStatus = useMemo(
    () => statuses.find((status) => status.memberEmail === currentEmail) ?? null,
    [currentEmail, statuses]
  )
  const completedMembersCount = useMemo(() => statuses.filter((status) => status.isCompleted).length, [statuses])

  const onSetChecklistCompleted = async (isCompleted: boolean) => {
    setIsSaving(true)
    try {
      await setCompleted(isCompleted)
      toast({
        title: isCompleted ? 'Checklist marquée comme remplie' : 'Checklist remise en attente',
      })
    } catch (e) {
      toast({ title: 'Erreur', description: (e as Error).message, variant: 'destructive' })
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <Card data-testid="preparation-members">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">Checklist des membres</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {loadState === 'error' ? (
          // Même présentation que les blocs en erreur des décisions (BAR-174) ; seul le message
          // est annoncé, sans le bouton (Zoé, BAR-948).
          <div className="space-y-3 py-2 text-center" data-testid="preparation-members-error">
            <p role="alert" className="text-sm text-muted-foreground">
              Impossible de charger la checklist des membres.
            </p>
            <Button variant="outline" className="min-h-11" onClick={retry} disabled={isRetrying} aria-busy={isRetrying}>
              {isRetrying ? 'Chargement…' : 'Réessayer'}
            </Button>
          </div>
        ) : loadState === 'loading' ? (
          // La page Préparation attend `useConcertPreparationMembers` avant de rendre la carte :
          // cet état ne s'y affiche donc pas.
          <p className="text-sm text-muted-foreground">Chargement…</p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="rounded-md border px-2 py-1">Membres: {statuses.length}</span>
              <span className="rounded-md border px-2 py-1 text-emerald-600">Checklist validée: {completedMembersCount}</span>
              <span className="rounded-md border px-2 py-1 text-amber-600">
                En attente: {Math.max(statuses.length - completedMembersCount, 0)}
              </span>
            </div>

            {currentEmail ? (
              <div className="rounded-lg border p-4">
                <p className="font-medium">Votre validation</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  Quand vous avez fini votre vérification, marquez votre checklist comme remplie pour arrêter les rappels push.
                </p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <Button
                    onClick={() => void onSetChecklistCompleted(true)}
                    disabled={isSaving || currentMemberStatus?.isCompleted}
                  >
                    J&apos;ai rempli ma checklist
                  </Button>
                  <Button
                    variant="outline"
                    onClick={() => void onSetChecklistCompleted(false)}
                    disabled={isSaving || !currentMemberStatus?.isCompleted}
                  >
                    Remettre en attente
                  </Button>
                </div>
                {currentMemberStatus?.completedAt ? (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Validée le {formatChecklistDate(currentMemberStatus.completedAt)}.
                  </p>
                ) : null}
              </div>
            ) : null}

            <div className="space-y-2">
              {statuses.map((status) => (
                <div key={status.memberEmail} className="flex items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium">{status.memberName || status.memberEmail}</p>
                    <p className="truncate text-muted-foreground">{status.memberEmail}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    {status.completedAt ? (
                      <span className="hidden text-xs text-muted-foreground sm:inline">{formatChecklistDate(status.completedAt)}</span>
                    ) : null}
                    <Badge variant={status.isCompleted ? 'default' : 'secondary'} className={status.isCompleted ? 'bg-emerald-600 text-white' : ''}>
                      {status.isCompleted ? 'Remplie' : 'En attente'}
                    </Badge>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
