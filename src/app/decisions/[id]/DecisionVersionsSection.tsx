import { Plus, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Decision, DecisionVersion } from '@/lib/decisions'
import { cn } from '@/lib/utils'
import { formatShortDate, isDateDecision } from '../decision-ui'
import { isOptionSystem } from '@/lib/decision-systems'
import { VersionContent } from './VersionContent'

function versionLabel(decision: Decision, v: DecisionVersion): string {
  if (isDateDecision(decision) && v.date_option) return formatShortDate(v.date_option)
  return `V${v.version_number}${v.title ? ` — ${v.title}` : ''}`
}

interface DecisionVersionsSectionProps {
  decision: Decision
  versions: DecisionVersion[]
  activeVersion: DecisionVersion | null
  activeVersionId: string | null
  latestVersion: DecisionVersion | null
  isClosed: boolean
  canManage: boolean
  onSelect: (versionId: string) => void
  onAdd: () => void
  onDelete: (version: DecisionVersion) => void
}

/** Sélecteur de versions et contenu de la version affichée. */
export function DecisionVersionsSection({
  decision,
  versions,
  activeVersion,
  activeVersionId,
  latestVersion,
  isClosed,
  canManage,
  onSelect,
  onAdd,
  onDelete,
}: DecisionVersionsSectionProps) {
  const viewingArchived = !!activeVersion && !!latestVersion && activeVersion.id !== latestVersion.id

  return (
    <section id="decision-versions" className="scroll-mt-4 space-y-3 pt-2">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-bold">Versions</h2>
        {canManage && !isClosed && (
          <Button variant="outline" className="min-h-11" onClick={onAdd}>
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            Ajouter une version
          </Button>
        )}
      </div>

      {versions.length > 1 && (
        <div className="flex flex-wrap gap-2" role="group" aria-label="Choisir une version">
          {versions.map((v) => (
            <button
              key={v.id}
              type="button"
              aria-pressed={activeVersionId === v.id}
              onClick={() => onSelect(v.id)}
              className={cn(
                'min-h-11 rounded-full border px-3 text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                activeVersionId === v.id
                  ? 'border-primary bg-primary/10 text-primary'
                  : 'border-border bg-muted text-muted-foreground hover:bg-accent'
              )}
            >
              {versionLabel(decision, v)}
            </button>
          ))}
        </div>
      )}

      {activeVersion && (
        <Card>
          <CardHeader className="p-4 pb-2">
            <CardTitle className="flex items-center justify-between gap-2 text-base">
              <span>{versionLabel(decision, activeVersion)}</span>
              {canManage && versions.length > 1 && (
                <Button
                  variant="ghost"
                  size="icon"
                  className="-my-2 -mr-2 h-11 w-11 text-muted-foreground hover:text-destructive"
                  aria-label={`Supprimer la version ${activeVersion.version_number}`}
                  onClick={() => onDelete(activeVersion)}
                >
                  <Trash2 className="h-5 w-5" aria-hidden="true" />
                </Button>
              )}
            </CardTitle>
            <p className="text-xs text-muted-foreground">Ajoutée le {formatShortDate(activeVersion.created_at)}</p>
            {viewingArchived && (
              <p className="text-xs text-muted-foreground" data-testid="version-archived">
                Votes de la V{activeVersion.version_number} (archivés) : seuls les votes de la V
                {latestVersion?.version_number} comptent.
              </p>
            )}
          </CardHeader>
          <CardContent className="p-4 pt-0">
            <VersionContent
              version={activeVersion}
              templateType={decision.template_type}
              isClosed={isClosed}
              optionSystem={isOptionSystem(decision.vote_system)}
            />
          </CardContent>
        </Card>
      )}
    </section>
  )
}
