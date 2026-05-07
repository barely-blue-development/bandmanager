import { SettingsContactRoles } from '@/components/features/settings/SettingsContactRoles'

export function SettingsRolesPage() {
    return (
        <div className="space-y-6">
            <div>
                <h2 className="text-xl font-semibold">Rôles de contact</h2>
                <p className="text-sm text-muted-foreground">
                    Gérez les rôles disponibles lors de la création ou modification de contacts.
                </p>
            </div>

            <SettingsContactRoles />
        </div>
    )
}
