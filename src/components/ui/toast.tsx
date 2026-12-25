import * as React from 'react'
import * as ToastPrimitives from '@radix-ui/react-toast'
import { cva, type VariantProps } from 'class-variance-authority'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'

const ToastProvider = ToastPrimitives.Provider

/**
 * Quand la notification qui a le focus se ferme (« Réessayer », « Annuler », croix, Échap), Radix
 * place le focus sur la liste des notifications. Or il met en pause les minuteurs de toutes les
 * notifications tant que le focus est dans la liste : la suivante (« Enregistré » après
 * « Réessayer », « Vote rétabli » après « Annuler ») ne se fermait plus seule, jusqu'à un toucher
 * ailleurs (BAR-975). La liste n'affiche qu'une notification à la fois (TOAST_LIMIT de
 * use-toast) : on rend le focus à la page, ce qui relance les minuteurs. F8, qui place le focus
 * sur la liste depuis la page, n'est pas concerné.
 */
function releaseFocusOfClosedToast(event: React.FocusEvent<HTMLOListElement>) {
  const list = event.currentTarget
  const from = event.relatedTarget
  if (event.target === list && from instanceof Node && list.contains(from)) list.blur()
}

// Téléphone : en bas, au-dessus de la navigation basse (MobileNav : 4rem + zone sûre, masquée
// à partir de md). En haut, la notification masquait l'en-tête et le bouton retour (BAR-406).
// Bureau (md) : en bas à droite, comme avant.
// Une barre d'action fixée en bas (« Valider mon vote », « Tout est OK ») publie sa hauteur
// dans --bottom-bar-h (hooks/useBottomBarHeight) : la notification passe au-dessus d'elle.
// Quand la barre apparaît ou disparaît, la notification glisse au lieu de sauter (BAR-432).
const ToastViewport = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Viewport>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Viewport>
>(({ className, onFocus, ...props }, ref) => (
  <ToastPrimitives.Viewport
    ref={ref}
    className={cn(
      'fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom)+var(--bottom-bar-h,0px))] z-[100] flex max-h-screen w-full flex-col p-4 transition-[bottom] duration-200 ease-out motion-reduce:transition-none md:bottom-[var(--bottom-bar-h,0px)] md:left-auto md:max-w-[420px]',
      className
    )}
    onFocus={(event) => {
      onFocus?.(event)
      releaseFocusOfClosedToast(event)
    }}
    {...props}
  />
))
ToastViewport.displayName = ToastPrimitives.Viewport.displayName

const toastVariants = cva(
  'group pointer-events-auto relative flex w-full items-center justify-between space-x-4 overflow-hidden rounded-md border p-6 pr-8 shadow-lg transition-all data-[swipe=cancel]:translate-x-0 data-[swipe=end]:translate-x-[var(--radix-toast-swipe-end-x)] data-[swipe=move]:translate-x-[var(--radix-toast-swipe-move-x)] data-[swipe=move]:transition-none data-[state=open]:animate-in data-[state=closed]:animate-out data-[swipe=end]:animate-out data-[state=closed]:fade-out-80 data-[state=closed]:slide-out-to-right-full data-[state=open]:slide-in-from-bottom-full',
  {
    variants: {
      variant: {
        // Sombre : posée sur le contenu, la notification avait le fond de la page et une bordure
        // presque invisible ; elle ressemblait à une carte de la liste (Susan, BAR-431).
        default: 'border bg-background text-foreground dark:bg-secondary dark:border-muted-foreground/30',
        destructive: 'destructive group border-destructive bg-destructive text-destructive-foreground',
      },
    },
    defaultVariants: {
      variant: 'default',
    },
  }
)

const Toast = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Root>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Root> & VariantProps<typeof toastVariants>
>(({ className, variant, ...props }, ref) => {
  return <ToastPrimitives.Root ref={ref} className={cn(toastVariants({ variant }), className)} {...props} />
})
Toast.displayName = ToastPrimitives.Root.displayName

const ToastAction = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Action>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Action>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Action
    ref={ref}
    className={cn(
      // Sombre : la notification a le fond `secondary`, de la même couleur que --border. Bordure
      // et survol passent sur `muted-foreground` pour que « Annuler » reste un bouton visible.
      // Cible tactile de 44 px pour toutes les actions, plus seulement « Tout est OK » (Susan, BAR-461).
      'inline-flex min-h-11 shrink-0 items-center justify-center rounded-md border bg-transparent px-3 text-sm font-medium ring-offset-background transition-colors hover:bg-secondary dark:border-muted-foreground/30 dark:hover:bg-muted-foreground/20 focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:pointer-events-none disabled:opacity-50 group-[.destructive]:border-muted/40 group-[.destructive]:hover:border-destructive/30 group-[.destructive]:hover:bg-destructive group-[.destructive]:hover:text-destructive-foreground group-[.destructive]:focus:ring-destructive',
      className
    )}
    {...props}
  />
))
ToastAction.displayName = ToastPrimitives.Action.displayName

const ToastClose = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Close>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Close>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Close
    ref={ref}
    className={cn(
      'absolute right-2 top-2 rounded-md p-1 text-foreground/50 opacity-0 transition-opacity hover:text-foreground focus:opacity-100 focus:outline-none focus:ring-2 group-hover:opacity-100 group-[.destructive]:text-red-300 group-[.destructive]:hover:text-red-50 group-[.destructive]:focus:ring-red-400 group-[.destructive]:focus:ring-offset-red-600',
      // Notification qui ne se ferme pas seule (`persistent`, « Réessayer ») : croix toujours
      // visible, y compris sur téléphone où le survol n'existe pas, cible de 44 px, couleur AA
      // (WCAG 2.5.7 : fermer sans glisser). Le toast réserve sa place avec pr-12 (Susan, BAR-966).
      'group-[.persistent]:right-1 group-[.persistent]:top-1 group-[.persistent]:inline-flex group-[.persistent]:size-11 group-[.persistent]:items-center group-[.persistent]:justify-center group-[.persistent]:p-0 group-[.persistent]:text-muted-foreground group-[.persistent]:opacity-100 group-[.persistent]:hover:text-foreground',
      className
    )}
    toast-close=""
    aria-label="Fermer"
    {...props}
  >
    <X className="h-4 w-4" />
  </ToastPrimitives.Close>
))
ToastClose.displayName = ToastPrimitives.Close.displayName

const ToastTitle = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Title>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Title>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Title ref={ref} className={cn('text-sm font-semibold', className)} {...props} />
))
ToastTitle.displayName = ToastPrimitives.Title.displayName

const ToastDescription = React.forwardRef<
  React.ElementRef<typeof ToastPrimitives.Description>,
  React.ComponentPropsWithoutRef<typeof ToastPrimitives.Description>
>(({ className, ...props }, ref) => (
  <ToastPrimitives.Description ref={ref} className={cn('text-sm opacity-90', className)} {...props} />
))
ToastDescription.displayName = ToastPrimitives.Description.displayName

type ToastProps = React.ComponentPropsWithoutRef<typeof Toast>

type ToastActionElement = React.ReactElement<typeof ToastAction>

export {
  type ToastProps,
  type ToastActionElement,
  ToastProvider,
  ToastViewport,
  Toast,
  ToastTitle,
  ToastDescription,
  ToastClose,
  ToastAction,
}
