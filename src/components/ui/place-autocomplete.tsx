import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Input, type InputProps } from '@/components/ui/input'
import { loadGoogleMaps } from '@/lib/google-maps-loader'
import { MapPin } from 'lucide-react'

// BAR-1247 (décision RGPD de BAR-1246) : l'API Google n'est chargée qu'à la première saisie
// d'au moins 3 caractères, après le délai de frappe ; jamais à l'ouverture du formulaire.
// Si elle ne se charge pas, le champ reste un champ texte normal.
const MIN_CHARS = 3
const DEBOUNCE_MS = 300
const SUGGESTIONS_NOTICE = 'Suggestions d’adresse fournies par Google'

export interface PlaceDetails {
    name?: string
    formatted_address?: string
    address_components?: google.maps.places.GeocoderAddressComponent[]
    geometry?: google.maps.places.PlaceGeometry
    website?: string
    formatted_phone_number?: string
}

interface PlaceAutocompleteProps extends Omit<InputProps, 'onChange'> {
    onPlaceSelect: (place: PlaceDetails) => void
    value?: string
    onChange?: (e: React.ChangeEvent<HTMLInputElement>) => void
}

export function PlaceAutocomplete({
    onPlaceSelect,
    value,
    onChange,
    'aria-describedby': describedBy,
    ...props
}: PlaceAutocompleteProps) {
    const [predictions, setPredictions] = useState<google.maps.places.AutocompletePrediction[]>([])
    const [showDropdown, setShowDropdown] = useState(false)
    const [activeIndex, setActiveIndex] = useState(-1)

    const autocompleteServiceRef = useRef<google.maps.places.AutocompleteService | null>(null)
    const placesServiceRef = useRef<google.maps.places.PlacesService | null>(null)
    const attrDivRef = useRef<HTMLDivElement | null>(null)
    const dropdownRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
    // Chargement unique par ouverture du champ : `false` s'il a échoué (champ texte simple).
    const servicesRef = useRef<Promise<boolean> | null>(null)
    const latestInputRef = useRef('')
    const mountedRef = useRef(true)
    const noticeId = useId()

    // Formulaire fermé : plus de frappe en attente, donc aucun chargement après coup.
    useEffect(() => {
        mountedRef.current = true
        return () => {
            mountedRef.current = false
            if (debounceRef.current) clearTimeout(debounceRef.current)
            if (attrDivRef.current?.parentNode) attrDivRef.current.parentNode.removeChild(attrDivRef.current)
            attrDivRef.current = null
        }
    }, [])

    // Close dropdown on outside click
    useEffect(() => {
        const handler = (e: MouseEvent) => {
            if (
                dropdownRef.current &&
                !dropdownRef.current.contains(e.target as Node) &&
                inputRef.current &&
                !inputRef.current.contains(e.target as Node)
            ) {
                setShowDropdown(false)
            }
        }
        document.addEventListener('mousedown', handler)
        return () => document.removeEventListener('mousedown', handler)
    }, [])

    const ensureServices = useCallback((): Promise<boolean> => {
        if (!servicesRef.current) {
            servicesRef.current = loadGoogleMaps().then(
                () => {
                    const places = window.google?.maps?.places
                    if (!places || !mountedRef.current) return false
                    autocompleteServiceRef.current = new places.AutocompleteService()
                    // PlacesService needs a div for attributions
                    if (!attrDivRef.current) {
                        attrDivRef.current = document.createElement('div')
                        attrDivRef.current.style.display = 'none'
                        document.body.appendChild(attrDivRef.current)
                    }
                    placesServiceRef.current = new places.PlacesService(attrDivRef.current)
                    return true
                },
                (error: unknown) => {
                    console.warn('[Google Maps] suggestions indisponibles :', (error as Error)?.message ?? error)
                    return false
                }
            )
        }
        return servicesRef.current
    }, [])

    const fetchPredictions = useCallback(
        async (inputValue: string) => {
            const ready = await ensureServices()
            // Saisie modifiée ou formulaire fermé pendant le chargement : la frappe suivante s'en charge.
            if (!ready || !mountedRef.current || inputValue !== latestInputRef.current) return
            autocompleteServiceRef.current?.getPlacePredictions({ input: inputValue }, (results, status) => {
                if (!mountedRef.current || inputValue !== latestInputRef.current) return
                if (status === 'OK' && results) {
                    setPredictions(results)
                    setShowDropdown(true)
                    setActiveIndex(-1)
                } else {
                    setPredictions([])
                    setShowDropdown(false)
                }
            })
        },
        [ensureServices]
    )

    const handleInputChange = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            onChange?.(e)

            const inputValue = e.target.value
            latestInputRef.current = inputValue
            if (debounceRef.current) clearTimeout(debounceRef.current)

            if (inputValue.trim().length < MIN_CHARS) {
                setPredictions([])
                setShowDropdown(false)
                return
            }

            // Debounce API calls
            debounceRef.current = setTimeout(() => {
                debounceRef.current = null
                void fetchPredictions(inputValue)
            }, DEBOUNCE_MS)
        },
        [onChange, fetchPredictions]
    )

    const selectPrediction = useCallback(
        (prediction: google.maps.places.AutocompletePrediction) => {
            setShowDropdown(false)
            setPredictions([])

            if (!placesServiceRef.current) return

            placesServiceRef.current.getDetails(
                {
                    placeId: prediction.place_id,
                    fields: [
                        'address_components',
                        'geometry',
                        'name',
                        'formatted_address',
                        'website',
                        'formatted_phone_number',
                    ],
                },
                (result, status) => {
                    if (status === 'OK' && result && mountedRef.current) {
                        onPlaceSelect(result)
                    }
                }
            )
        },
        [onPlaceSelect]
    )

    const handleKeyDown = useCallback(
        (e: React.KeyboardEvent) => {
            if (!showDropdown || predictions.length === 0) return

            if (e.key === 'ArrowDown') {
                e.preventDefault()
                setActiveIndex((prev) => (prev < predictions.length - 1 ? prev + 1 : 0))
            } else if (e.key === 'ArrowUp') {
                e.preventDefault()
                setActiveIndex((prev) => (prev > 0 ? prev - 1 : predictions.length - 1))
            } else if (e.key === 'Enter') {
                e.preventDefault()
                if (activeIndex >= 0 && activeIndex < predictions.length) {
                    selectPrediction(predictions[activeIndex])
                }
            } else if (e.key === 'Escape') {
                setShowDropdown(false)
            }
        },
        [showDropdown, predictions, activeIndex, selectPrediction]
    )

    return (
        <div className="space-y-1.5">
            <div className="relative">
                <Input
                    ref={inputRef}
                    value={value}
                    onChange={handleInputChange}
                    onKeyDown={handleKeyDown}
                    onFocus={() => {
                        if (predictions.length > 0) setShowDropdown(true)
                    }}
                    autoComplete="off"
                    aria-describedby={[describedBy, noticeId].filter(Boolean).join(' ')}
                    {...props}
                />
                {showDropdown && predictions.length > 0 && (
                    <div
                        ref={dropdownRef}
                        className="absolute left-0 right-0 top-full z-[99999] mt-1 max-h-60 overflow-y-auto rounded-md border bg-popover shadow-lg"
                        role="listbox"
                    >
                        {predictions.map((prediction, index) => (
                            <button
                                key={prediction.place_id}
                                type="button"
                                role="option"
                                aria-selected={index === activeIndex}
                                className={`flex w-full items-start gap-2 px-3 py-2 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground ${index === activeIndex ? 'bg-accent text-accent-foreground' : ''
                                    }`}
                                onMouseDown={(e) => {
                                    // Use mousedown instead of click to fire before blur
                                    e.preventDefault()
                                    selectPrediction(prediction)
                                }}
                            >
                                <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                                <div className="min-w-0">
                                    <div className="truncate font-medium">
                                        {prediction.structured_formatting.main_text}
                                    </div>
                                    <div className="truncate text-xs text-muted-foreground">
                                        {prediction.structured_formatting.secondary_text}
                                    </div>
                                </div>
                            </button>
                        ))}
                        <div className="border-t px-3 py-1.5 text-[10px] text-muted-foreground">
                            Powered by Google
                        </div>
                    </div>
                )}
            </div>
            <p id={noticeId} className="text-xs text-muted-foreground">
                {SUGGESTIONS_NOTICE}
            </p>
        </div>
    )
}
