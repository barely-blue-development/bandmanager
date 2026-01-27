import { useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { ShieldX } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useAuth } from '@/contexts/AuthContext'
import { Loader2 } from 'lucide-react'

export default function AccessDeniedPage() {
  const navigate = useNavigate()
  const { signOut, user, appUser, loading, error } = useAuth()

  useEffect(() => {
    // If the user was redirected here while membership was still loading, bounce back
    // once we know they are active.
    if (user && appUser?.is_active) {
      navigate('/', { replace: true })
    }
  }, [user, appUser, navigate])

  const handleSignOut = async () => {
    await signOut()
    navigate('/login')
  }

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    )
  }

  if (user && error) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background p-4">
        <Card className="w-full max-w-sm">
          <CardHeader className="text-center">
            <CardTitle className="text-2xl">Connexion incomplète</CardTitle>
            <CardDescription>{error}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <Button onClick={() => window.location.reload()} className="w-full">
              Réessayer
            </Button>
            <Button onClick={handleSignOut} variant="outline" className="w-full">
              Se déconnecter
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4">
      <Card className="w-full max-w-sm">
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-destructive/10">
            <ShieldX className="h-8 w-8 text-destructive" />
          </div>
          <CardTitle className="text-2xl">Accès refusé</CardTitle>
          <CardDescription>
            Votre compte ({user?.email}) n&apos;est pas autorisé à accéder à cette application.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <p className="text-center text-sm text-muted-foreground">
            Contactez un administrateur pour demander l&apos;accès.
          </p>
          <Button onClick={handleSignOut} variant="outline" className="w-full">
            Se déconnecter
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
