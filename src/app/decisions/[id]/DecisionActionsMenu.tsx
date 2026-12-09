import { Lock, LockOpen, MoreHorizontal, Trash2 } from 'lucide-react'

import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'

interface DecisionActionsMenuProps {
  isClosed: boolean
  onToggleStatus: () => void
  onDelete: () => void
}

/** Menu ⋯ de l'en-tête du détail : Clôturer / Rouvrir, puis Supprimer (parcours §6). */
export function DecisionActionsMenu({ isClosed, onToggleStatus, onDelete }: DecisionActionsMenuProps) {
  return (
    // `modal={false}` : le menu se ferme proprement avant l'ouverture d'un AlertDialog.
    <DropdownMenu modal={false}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className="h-11 w-11 shrink-0" aria-label="Plus d'actions">
          <MoreHorizontal className="h-5 w-5" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onToggleStatus}>
          {isClosed ? <LockOpen aria-hidden="true" /> : <Lock aria-hidden="true" />}
          {isClosed ? 'Rouvrir' : 'Clôturer'}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onDelete} className="text-destructive focus:text-destructive">
          <Trash2 aria-hidden="true" />
          Supprimer
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
