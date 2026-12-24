// Éléments communs des écrans du profil : gabarit d'édition, messages d'erreur, logo Google et
// erreur de chargement (écran 05). Squelette (04) : ProfileSkeleton.tsx ; notifications : profile-toasts.tsx.
import { forwardRef, type ReactNode } from 'react'
import { CircleAlert, CloudOff, RotateCw, type LucideIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

/** Champ en erreur : bordure rouge lisible (AA) dans les deux thèmes, jamais `text-destructive`. */
export const FIELD_ERROR_BORDER = 'border-red-700 dark:border-red-400'

/** Message sous un champ, relié au champ par `aria-describedby`. */
export function FieldError({ id, children }: { id: string; children: ReactNode }) {
  return (
    <p id={id} className="flex items-start gap-1.5 text-sm text-red-700 dark:text-red-400">
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </p>
  )
}

/** Message général, en tête du formulaire (écran 14 bis). Sans fond plein (contraste, § 5). */
export const FormAlert = forwardRef<HTMLDivElement, { children: ReactNode; className?: string }>(function FormAlert(
  { children, className },
  ref
) {
  return (
    <div
      ref={ref}
      role="alert"
      className={cn(
        'flex items-start gap-2 rounded-md border border-red-700/40 p-3 text-sm text-red-700 dark:border-red-400/40 dark:text-red-400',
        className
      )}
    >
      <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
})

/** Encadré d'information d'un écran d'édition (téléphone visible, règle du mot de passe). */
export function InfoBox({
  id,
  icon: Icon,
  className,
  children,
}: {
  id?: string
  icon: LucideIcon
  className?: string
  children: ReactNode
}) {
  return (
    <div id={id} className={cn('flex gap-2 rounded-md border p-3 text-sm text-muted-foreground', className)}>
      <Icon className="mt-0.5 h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
      <span>{children}</span>
    </div>
  )
}

/** Gabarit commun des écrans d'édition (mobile) : titre, description, puis le formulaire. */
export function EditScreen({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <div>
      <div className="mb-6">
        <h2 className="text-xl font-semibold">{title}</h2>
        {description && <p className="mt-1 text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </div>
  )
}

/** Logo G officiel de Google, en couleurs (Lucide n'a pas de logo Google). */
export function GoogleLogo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 48 48" className={cn('h-4 w-4 shrink-0', className)} aria-hidden="true" focusable="false">
      <path
        fill="#FFC107"
        d="M43.6 20.1H42V20H24v8h11.3c-1.6 4.7-6.1 8-11.3 8-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"
      />
      <path
        fill="#FF3D00"
        d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"
      />
      <path
        fill="#4CAF50"
        d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"
      />
      <path
        fill="#1976D2"
        d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"
      />
    </svg>
  )
}

/**
 * Écran 05 : le profil n'a pas pu être chargé. « Se déconnecter » reste disponible : il est
 * passé en `children`, sous l'encadré.
 */
export function ProfileLoadError({ onRetry, children }: { onRetry: () => void; children?: ReactNode }) {
  return (
    <div className="space-y-6" data-testid="profile-load-error">
      <div>
        <h2 className="text-xl font-semibold">Profil</h2>
        <p className="text-sm text-muted-foreground">Gérez vos informations personnelles.</p>
      </div>
      <div role="alert" className="flex flex-col items-center gap-3 rounded-lg border p-6 text-center">
        <CloudOff className="h-8 w-8 text-muted-foreground" aria-hidden="true" />
        <div className="space-y-1">
          <p className="font-medium">Impossible de charger votre profil</p>
          <p className="text-sm text-muted-foreground">Vérifiez votre connexion, puis réessayez.</p>
        </div>
        <Button variant="outline" className="w-full" onClick={onRetry} data-testid="profile-load-retry">
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Réessayer
        </Button>
      </div>
      {children}
    </div>
  )
}

/** Ligne d'une notification du profil : icône puis texte (écrans 06 et 16). */
export function ToastLine({ icon: Icon, iconClassName, children }: { icon: LucideIcon; iconClassName: string; children: ReactNode }) {
  return (
    <span className="flex items-center gap-3">
      <Icon className={cn('h-5 w-5 shrink-0', iconClassName)} aria-hidden="true" />
      <span>{children}</span>
    </span>
  )
}
