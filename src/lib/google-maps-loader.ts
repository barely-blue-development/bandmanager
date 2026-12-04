
const apiKey = import.meta.env.VITE_GOOGLE_MAPS_API_KEY

let googleMapsLoader: Promise<void> | null = null

export function loadGoogleMaps(): Promise<void> {
    if (typeof window !== 'undefined' && window.google?.maps?.places) {
        return Promise.resolve()
    }
    if (googleMapsLoader) return googleMapsLoader

    if (!apiKey) {
        return Promise.reject(new Error('Clé API Google Maps manquante'))
    }

    googleMapsLoader = new Promise<void>((resolve, reject) => {
        // Use the callback parameter to know exactly when the API is fully ready
        const callbackName = '__googleMapsCallback_' + Date.now()
        const callbacks = window as unknown as Record<string, (() => void) | undefined>
        callbacks[callbackName] = () => {
                delete callbacks[callbackName]
                resolve()
            }

        const script = document.createElement('script')
        script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places&callback=${callbackName}`
        script.async = true
        script.onerror = () => {
            delete callbacks[callbackName]
            googleMapsLoader = null
            reject(new Error('Chargement Google Maps impossible'))
        }
        document.head.appendChild(script)
    })

    return googleMapsLoader
}
