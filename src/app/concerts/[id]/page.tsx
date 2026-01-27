import { useParams } from 'react-router-dom'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'

export default function ConcertDetailPage() {
  const { id } = useParams()

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Détails du concert</h1>

      <Card>
        <CardHeader>
          <CardTitle>Concert #{id}</CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-muted-foreground">
            Cette page affichera les détails complets du concert.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
