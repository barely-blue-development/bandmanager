// Briques de la page Profil (spec BAR-838 § 2) : sections, lignes et aides.
import { forwardRef, useId, type MouseEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ChevronRight, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'

export function ProfileSectionBlock({
  title,
  help,
  children,
}: {
  title: string
  help?: ReactNode
  children: ReactNode
}) {
  const titleId = useId()
  return (
    <section aria-labelledby={titleId} className="space-y-2">
      <h3 id={titleId} className="px-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
        {title}
      </h3>
      <div className="divide-y overflow-hidden rounded-lg border">{children}</div>
      {help}
    </section>
  )
}

/** Aide sous un groupe de lignes, reliée aux lignes concernées par `aria-describedby`. */
export function ProfileHelp({
  id,
  icon: Icon,
  children,
}: {
  id?: string
  icon: LucideIcon
  children: ReactNode
}) {
  return (
    <p id={id} className="flex gap-1.5 px-1 text-xs text-muted-foreground">
      <Icon className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

const ROW = 'flex min-h-12 w-full items-center gap-3 px-3 py-2'

interface EditableRowProps {
  to: string
  label: string
  /** Valeur affichée ; vide → « Ajouter ». `null` : ligne sans valeur (« Changer mon mot de passe »). */
  value: ReactNode | null
  /** État de navigation (écrans du profil : `FROM_PROFILE_STATE`). */
  state?: unknown
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
  describedBy?: string
  testId: string
}

/**
 * Ligne modifiable : un lien (pas un bouton), 48 px de haut. Son nom accessible combine
 * libellé et valeur (« Téléphone, 06 12 34 56 78 ») grâce à la virgule masquée.
 */
export const EditableRow = forwardRef<HTMLAnchorElement, EditableRowProps>(function EditableRow(
  { to, label, value, state, onClick, describedBy, testId },
  ref
) {
  const shown = value === null ? null : value || 'Ajouter'
  return (
    <Link
      ref={ref}
      to={to}
      state={state}
      onClick={onClick}
      aria-describedby={describedBy}
      data-testid={testId}
      className={cn(
        ROW,
        'text-left transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring'
      )}
    >
      <span className="shrink-0 text-sm font-medium">{label}</span>
      {shown !== null && (
        <>
          <span className="sr-only">, </span>
          <span className="ml-auto min-w-0 truncate text-right text-sm text-muted-foreground">{shown}</span>
        </>
      )}
      <ChevronRight className={cn('h-4 w-4 shrink-0 text-muted-foreground', shown === null && 'ml-auto')} aria-hidden="true" />
    </Link>
  )
})

interface StaticRowProps {
  label: string
  children: ReactNode
  describedBy?: string
  testId: string
}

/** Ligne en lecture seule : même gabarit, sans survol ni chevron. */
export function ReadOnlyRow({ label, children, describedBy, testId }: StaticRowProps) {
  return (
    <div className={ROW} aria-describedby={describedBy} data-testid={testId}>
      <span className="shrink-0 text-sm font-medium">{label}</span>
      <span className="ml-auto flex min-w-0 items-center justify-end gap-2 text-right text-sm text-muted-foreground">
        {children}
      </span>
    </div>
  )
}

/** Ligne empilée (e-mail) : la valeur n'est jamais tronquée. */
export function StackedRow({ label, children, describedBy, testId }: StaticRowProps) {
  return (
    <div
      className="flex min-h-12 w-full flex-col justify-center gap-0.5 px-3 py-2"
      aria-describedby={describedBy}
      data-testid={testId}
    >
      <span className="text-sm font-medium">{label}</span>
      <span className="break-all text-sm text-muted-foreground">{children}</span>
    </div>
  )
}
