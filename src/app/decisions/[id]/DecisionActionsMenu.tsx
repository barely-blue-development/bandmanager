import { Lock, MoreHorizontal, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface DecisionActionsMenuProps {
  /** Décision close : seule « Supprimer » reste proposée. */
  isClosed: boolean
  onClose: () => void
  onDelete: () => void
  /** Libellé de la clôture : « Retirer la publication » pour une publication (lot 4, BAR-406). */
  closeLabel?: string
}

/**
 * Menu ⋯ de l'en-tête du détail : Clôturer, puis Supprimer (parcours §6).
 * La clôture est définitive depuis le lot 2 (BAR-141) : plus de « Rouvrir ».
 */
export function DecisionActionsMenu({
  isClosed,
  onClose,
  onDelete,
  closeLabel = 'Clôturer',
}: DecisionActionsMenuProps) {
  return (
    // `modal={false}` : le menu se ferme proprement avant l'ouverture d'un AlertDialog.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label="Plus d'actions">
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        {!isClosed && (
          <>
            <DropdownMenuItem onSelect={onClose}>
              <Lock aria-hidden="true" />
              {closeLabel}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
          </>
        )}
        <DropdownMenuItem onSelect={onDelete} className="text-destructive focus:text-destructive">
          <Trash2 aria-hidden="true" />
          Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
