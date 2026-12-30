import { useAuth } from '@/contexts/AuthContext'
import { getBandDisplayName } from '@/lib/group-settings'

/**
 * Nom du groupe pour les concerts et les finances (ligne « notre groupe » de la programmation,
 * payeur ou bénéficiaire « groupe ») : celui du groupe du compte (`bands.name`, BAR-1173), sinon
 * le nom saisi sur cet appareil, sinon « Notre groupe ».
 */
export function useBandName(): string {
  const { band } = useAuth()
  return band?.name.trim() || getBandDisplayName()
}
