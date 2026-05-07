import { useState, useEffect } from 'react'
import { Music, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/hooks/use-toast'

export function SettingsGroupPage() {
    const [bandName, setBandName] = useState('')
    const [isSaving, setIsSaving] = useState(false)

    useEffect(() => {
        // Load initial band name
        const storedName = localStorage.getItem('band_name') || ''
        setBandName(storedName)
    }, [])

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault()
        setIsSaving(true)

        try {
            // Simulate saving or save to localStorage for now
            localStorage.setItem('band_name', bandName)
            toast({
                title: 'Nom du groupe enregistré',
                description: 'Le nom du groupe a été mis à jour avec succès.',
            })
        } catch (error) {
            toast({
                title: 'Erreur',
                description: 'Impossible de sauvegarder le nom du groupe.',
                variant: 'destructive',
            })
        } finally {
            setIsSaving(false)
        }
    }

    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Groupe</h2>
                <p className="text-sm text-muted-foreground">
                    Configurez les informations générales de votre groupe de musique.
                </p>
            </div>

            <form onSubmit={handleSave}>
                <Card className="border-dashed">
                    <CardHeader>
                        <div className="flex items-center gap-2">
                            <Music className="h-5 w-5 text-muted-foreground" />
                            <CardTitle>Identité du groupe</CardTitle>
                        </div>
                        <CardDescription>
                            Le nom défini ici sera utilisé dans toute l'application.
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="band-name">Nom du groupe</Label>
                            <Input
                                id="band-name"
                                placeholder="Entrez le nom de votre groupe"
                                value={bandName}
                                onChange={(e) => setBandName(e.target.value)}
                            />
                        </div>
                    </CardContent>
                    <CardFooter className="flex justify-end border-t border-dashed p-4">
                        <Button type="submit" disabled={isSaving}>
                            <Save className="mr-2 h-4 w-4" />
                            {isSaving ? 'Enregistrement...' : 'Enregistrer'}
                        </Button>
                    </CardFooter>
                </Card>
            </form>
        </div>
    )
}
