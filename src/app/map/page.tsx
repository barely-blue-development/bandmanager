import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { MapPin } from 'lucide-react'

export default function MapPage() {
  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold">Carte</h1>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <MapPin className="h-4 w-4" />
            Carte interactive
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            La carte affichera vos concerts et lieux sur Google Maps.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}
