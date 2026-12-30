import * as React from 'react'
import { Eye, EyeOff } from 'lucide-react'
import { Input, type InputProps } from '@/components/ui/input'
import { cn } from '@/lib/utils'

export interface PasswordInputProps extends Omit<InputProps, 'type'> {
  /** `data-testid` du bouton « Afficher / Masquer le mot de passe ». */
  toggleTestId?: string
}

/**
 * Champ de mot de passe avec bouton « Afficher / Masquer » (44 px, à droite du champ). Repris de
 * l'écran « Changer mon mot de passe » du profil (BAR-843) pour l'écran du nouveau mot de passe
 * (BAR-1182). Le mot de passe n'est jamais corrigé ni mis en majuscule par le clavier.
 */
const PasswordInput = React.forwardRef<HTMLInputElement, PasswordInputProps>(
  ({ className, id, toggleTestId, ...props }, ref) => {
    const [shown, setShown] = React.useState(false)
    return (
      <div className="relative">
        <Input
          ref={ref}
          id={id}
          type={shown ? 'text' : 'password'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          className={cn('pr-12', className)}
          {...props}
        />
        <button
          type="button"
          onClick={() => setShown((previous) => !previous)}
          aria-label={shown ? 'Masquer le mot de passe' : 'Afficher le mot de passe'}
          aria-pressed={shown}
          aria-controls={id}
          className="absolute right-0 top-0 flex h-11 w-11 items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid={toggleTestId}
        >
          {shown ? <EyeOff className="h-4 w-4" aria-hidden="true" /> : <Eye className="h-4 w-4" aria-hidden="true" />}
        </button>
      </div>
    )
  }
)
PasswordInput.displayName = 'PasswordInput'

export { PasswordInput }
