import { ChevronDown, ExternalLink, FileText, MessageCircleQuestion, type LucideIcon } from 'lucide-react'
import { betaLinks, type BetaLinkId } from '../../lib/beta-links'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '../ui/dropdown-menu'

const ICONS: Record<BetaLinkId, LucideIcon> = {
  feedback: MessageCircleQuestion,
  terms: FileText,
}

/**
 * Menu « Bêta » de l'en-tête (BAR-1186) : « Un problème, une idée ? » et « Conditions de la
 * bêta », liens externes ouverts dans un nouvel onglet. L'en-tête est affiché sur toutes les
 * pages, au téléphone comme au bureau : le testeur trouve le lien sans quitter l'écran en cours.
 * Les libellés complets ne tiennent ni dans un onglet de la barre du bas ni dans l'en-tête à
 * 375 px (Léa, BAR-1185) : ils sont dans le menu, sur une ligne de 44 px chacun.
 * Sans adresse https configurée, rien n'est rendu : ni bouton, ni espace dans l'en-tête.
 */
export function BetaMenu() {
  const links = betaLinks()
  if (links.length === 0) return null

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          className="gap-1 px-2 data-[state=open]:bg-accent data-[state=open]:text-accent-foreground"
          data-testid="beta-menu-trigger"
        >
          Bêta
          <ChevronDown className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" collisionPadding={8}>
        {links.map(({ id, label, href }) => {
          const Icon = ICONS[id]
          return (
            <DropdownMenuItem key={id} asChild className="cursor-pointer">
              <a href={href} target="_blank" rel="noopener noreferrer" data-testid={`beta-${id}-link`}>
                <Icon aria-hidden="true" />
                <span className="flex-1">{label}</span>
                <ExternalLink className="text-muted-foreground" aria-hidden="true" />
                <span className="sr-only"> (nouvel onglet)</span>
              </a>
            </DropdownMenuItem>
          )
        })}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
