// Écrans d'édition du téléphone (routes enfants de /settings/profile, spec BAR-838 § 1 et 3) :
// chaque écran remplace la page, sans feuille ni modale. Succès : retour au profil + « Enregistré ».
import { EditScreen } from './profile-ui'
import { InstrumentsForm, NameForm, PhoneForm } from './ProfileForms'
import { useReturnToProfile, useScrollToTopOnMount, type ProfileRowKey } from './profile-return'
import { showSavedToast } from './profile-toasts'

const NBSP = '\u00a0'

function useBackWithSavedToast(row: ProfileRowKey) {
  const returnToProfile = useReturnToProfile(row)
  return () => {
    returnToProfile()
    showSavedToast()
  }
}

/** Écrans 07 et 08. */
export function ProfileNameScreen() {
  useScrollToTopOnMount()
  const onSaved = useBackWithSavedToast('name')
  return (
    <EditScreen
      title="Nom affiché"
      description={`C’est le nom que voient les autres membres${NBSP}: votes, matériel, encaissements.`}
    >
      <NameForm layout="screen" onSaved={onSaved} />
    </EditScreen>
  )
}

/** Écrans 09 et 10. */
export function ProfileInstrumentsScreen() {
  useScrollToTopOnMount()
  const onSaved = useBackWithSavedToast('instruments')
  return (
    <EditScreen title="Instrument(s)" description="Choisissez tout ce que vous faites dans le groupe.">
      <InstrumentsForm layout="screen" onSaved={onSaved} />
    </EditScreen>
  )
}

/** Écrans 11 et 12. */
export function ProfilePhoneScreen() {
  useScrollToTopOnMount()
  const onSaved = useBackWithSavedToast('phone')
  return (
    <EditScreen title="Téléphone" description="Facultatif. Pour qu’on puisse vous appeler en coulisses ou sur la route.">
      <PhoneForm layout="screen" onSaved={onSaved} />
    </EditScreen>
  )
}
