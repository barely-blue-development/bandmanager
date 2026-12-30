import { useState, useEffect } from 'react'
import { Music, Save } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card'
import { toast } from '@/hooks/use-toast'
import { useAuth } from '@/contexts/AuthContext'
import { getGroupProfile, parseBandMembersInput, saveGroupProfile, stringifyBandMembers } from '@/lib/group-settings'

export function SettingsGroupPage() {
    // Multi-groupe (BAR-1173) : le nom vient du groupe du compte (`bands.name`). Il ne se modifie
    // pas ici pendant la bêta (création et renommage d'un groupe en SQL). Sans groupe lisible, on
    // garde le nom saisi sur cet appareil, comme avant.
    // La liste des membres saisie sur l'appareil est rangée par groupe (G20) : un compte d'un autre
    // groupe, dans le même navigateur, ne voit pas celle-ci.
    const { band } = useAuth()
    const accountBandName = band?.name ?? null
    const bandId = band?.id ?? null
    const bandSlug = band?.slug ?? null
    const [bandName, setBandName] = useState('')
    const [bandMembers, setBandMembers] = useState('')
    const [isSaving, setIsSaving] = useState(false)

    // Relu quand le groupe change, pas à chaque relecture du profil (même groupe) : la saisie en
    // cours n'est pas écrasée.
    useEffect(() => {
        const profile = getGroupProfile(bandId && bandSlug ? { id: bandId, slug: bandSlug } : null)
        setBandName(profile.bandName === 'Notre groupe' ? '' : profile.bandName)
        setBandMembers(stringifyBandMembers(profile.members))
    }, [bandId, bandSlug])

    const handleSave = async (e: React.FormEvent) => {
        e.preventDefault()
        setIsSaving(true)

        try {
            saveGroupProfile(
                { bandName: accountBandName ?? bandName, members: parseBandMembersInput(bandMembers) },
                bandId && bandSlug ? { id: bandId, slug: bandSlug } : null
            )
            toast({
                title: 'Profil du groupe enregistré',
                description: accountBandName
                    ? 'La liste des membres a été mise à jour avec succès.'
                    : 'Le nom du groupe et la liste des membres ont été mis à jour avec succès.',
            })
        } catch {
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
                            {/* Avec le groupe du compte, seul ce qui est saisi ici (les membres) est modifiable. */}
                            {accountBandName
                                ? "Les membres définis ici seront utilisés dans toute l'application."
                                : "Le nom et les membres définis ici seront utilisés dans toute l'application."}
                        </CardDescription>
                    </CardHeader>
                    <CardContent className="space-y-4">
                        <div className="space-y-2">
                            <Label htmlFor="band-name">Nom du groupe</Label>
                            {accountBandName ? (
                                <>
                                    <Input
                                        id="band-name"
                                        value={accountBandName}
                                        readOnly
                                        aria-describedby="band-name-help"
                                        className="bg-muted/50"
                                    />
                                    <p id="band-name-help" className="text-sm text-muted-foreground">
                                        C’est le groupe de votre compte. Son nom ne se modifie pas depuis l’application
                                        pendant la bêta.
                                    </p>
                                </>
                            ) : (
                                <Input
                                    id="band-name"
                                    placeholder="Entrez le nom de votre groupe"
                                    value={bandName}
                                    onChange={(e) => setBandName(e.target.value)}
                                />
                            )}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="band-members">Membres du groupe</Label>
                            <Textarea
                                id="band-members"
                                placeholder={"Un membre par ligne\nCamille\nSacha\nAlex"}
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
                            <Save className="h-4 w-4" />
                            {isSaving ? 'Enregistrement...' : 'Enregistrer'}
                        </Button>
                    </CardFooter>
                </Card>
            </form>
        </div>
    )
}
