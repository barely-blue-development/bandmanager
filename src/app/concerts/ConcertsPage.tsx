import { Card, CardContent, CardHeader, CardTitle } from '../../components/ui/card'
import { Music } from 'lucide-react'

export function ConcertsPage() {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold">Concerts</h1>
        <p className="text-muted-foreground">Gérez vos concerts à venir et passés.</p>
      </div>

      <Card>
        <CardHeader className="text-center">
          <div className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-full bg-primary/10">
            <Music className="h-8 w-8 text-primary" />
          </div>
          <CardTitle>Aucun concert</CardTitle>
        </CardHeader>
        <CardContent className="text-center text-muted-foreground">
          <p>Les concerts apparaîtront ici une fois créés.</p>
        </CardContent>
      </Card>
    </div>
  )
}
