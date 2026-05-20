import { useState, useEffect } from 'react'
import { Music, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/hooks/use-toast'
import { getGroupProfile, parseBandMembersInput, saveGroupProfile, stringifyBandMembers } from '@/lib/group-settings'

export function SettingsGroupPage() {
    const [bandName, setBandName] = useState('')
    const [bandMembers, setBandMembers] = useState('')
    const [isSaving, setIsSaving] = useState(false)

    useEffect(() => {
        const profile = getGroupProfile()
        setBandName(profile.bandName === 'Notre groupe' ? '' : profile.bandName)
        setBandMembers(stringifyBandMembers(profile.members))
    }, [])

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault()
        setIsSaving(true)

        try {
            saveGroupProfile({
                bandName,
                members: parseBandMembersInput(bandMembers),
            })
            toast({
                title: 'Profil du groupe enregistré',
                description: 'Le nom du groupe et la liste des membres ont été mis à jour avec succès.',
            })
        } catch (error) {
            toast({
                title: 'Erreur',
                description: 'Impossible de sauvegarder le profil du groupe.',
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
                            Le nom et les membres définis ici seront utilisés dans toute l'application.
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
                        <div className="space-y-2">
                            <Label htmlFor="band-members">Membres du groupe</Label>
                            <Textarea
                                id="band-members"
                                placeholder={"Un membre par ligne\nDD\nVeys\nLaces"}
                                value={bandMembers}
                                onChange={(e) => setBandMembers(e.target.value)}
                                className="min-h-[120px]"
                            />
                            <p className="text-sm text-muted-foreground">
                                Utilisés pour les presets rapides dans les finances. Saisissez un membre par ligne.
                            </p>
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
