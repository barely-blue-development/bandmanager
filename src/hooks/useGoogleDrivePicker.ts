import { useCallback } from 'react'

import { isE2EMode } from '@/lib/e2e'
import { E2E_DRIVE_FILES } from '@/lib/e2e-publications'

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface DriveFile {
  id: string
  name: string
  mimeType: string
}

const API_KEY = import.meta.env.VITE_GOOGLE_API_KEY as string | undefined
const CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined
const SCOPE = 'https://www.googleapis.com/auth/drive.readonly'
// Effacé à la déconnexion (G20, `account-device-data.ts`).
export const DRIVE_PICKER_LAST_FOLDER_KEY = 'drive_picker_last_folder'

let gapiPickerReady = false
let gisReady = false

function loadScript(src: string): Promise<void> {
  return new Promise((resolve) => {
    if (document.querySelector(`script[src="${src}"]`)) {
      resolve()
      return
    }
    const s = document.createElement('script')
    s.src = src
    s.async = true
    s.defer = true
    s.onload = () => resolve()
    document.head.appendChild(s)
  })
}

async function ensureGapi(): Promise<void> {
  if (gapiPickerReady) return
  await loadScript('https://apis.google.com/js/api.js')
  await new Promise<void>((resolve) => (window as any).gapi.load('picker', { callback: resolve }))
  gapiPickerReady = true
}

async function ensureGis(): Promise<void> {
  if (gisReady) return
  await loadScript('https://accounts.google.com/gsi/client')
  gisReady = true
}

export function useGoogleDrivePicker() {
  const openPicker = useCallback((
    onPick: (file: DriveFile) => void,
    onCancel?: () => void,
  ) => {
    // Harnais E2E (BAR-216) : faux sélecteur, 3 fichiers dont le 3ᵉ n'est pas partagé.
    if (isE2EMode()) {
      E2E_DRIVE_FILES.forEach((f) => onPick(f))
      return
    }
    if (!API_KEY || !CLIENT_ID) {
      console.error('[Drive Picker] VITE_GOOGLE_API_KEY ou VITE_GOOGLE_CLIENT_ID manquant')
      return
    }

    void (async () => {
      await Promise.all([ensureGapi(), ensureGis()])

      const goog = (window as any).google
      const tokenClient = goog.accounts.oauth2.initTokenClient({
        client_id: CLIENT_ID,
        scope: SCOPE,
        callback: (resp: { access_token?: string; error?: string }) => {
          if (resp.error || !resp.access_token) {
            onCancel?.()
            return
          }

          const lastFolder = localStorage.getItem(DRIVE_PICKER_LAST_FOLDER_KEY) ?? 'root'

          const view = new goog.picker.DocsView()
          view.setIncludeFolders(true)
          view.setSelectFolderEnabled(false)
          view.setParent(lastFolder)

          const sharedDrivesView = new goog.picker.DocsView()
          sharedDrivesView.setIncludeFolders(true)
          sharedDrivesView.setSelectFolderEnabled(false)
          sharedDrivesView.setEnableDrives(true)

          const picker = new goog.picker.PickerBuilder()
            .enableFeature(goog.picker.Feature.SUPPORT_DRIVES)
            .setDeveloperKey(API_KEY!)
            .setOAuthToken(resp.access_token)
            .addView(view)
            .addView(sharedDrivesView)
            .setCallback((data: { action: string; docs?: Array<{ id: string; name: string; mimeType: string; parentId?: string }> }) => {
              if (data.action === goog.picker.Action.PICKED && data.docs?.[0]) {
                const { id, name, mimeType, parentId } = data.docs[0]
                if (parentId) localStorage.setItem(DRIVE_PICKER_LAST_FOLDER_KEY, parentId)
                onPick({ id, name, mimeType })
              } else if (data.action === 'cancel') {
                onCancel?.()
              }
            })
            .build()

          picker.setVisible(true)
        },
      })

      tokenClient.requestAccessToken({ prompt: '' })
    })()
  }, [])

  return { openPicker }
}
