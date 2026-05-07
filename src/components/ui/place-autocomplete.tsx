import { useCallback, useEffect, useRef, useState } from 'react'
import { Input, type InputProps } from '@/components/ui/input'
import { loadGoogleMaps } from '@/lib/google-maps-loader'
import { MapPin } from 'lucide-react'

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

export function PlaceAutocomplete({ onPlaceSelect, value, onChange, ...props }: PlaceAutocompleteProps) {
    const [predictions, setPredictions] = useState<google.maps.places.AutocompletePrediction[]>([])
    const [showDropdown, setShowDropdown] = useState(false)
    const [loaded, setLoaded] = useState(false)
    const [activeIndex, setActiveIndex] = useState(-1)

    const autocompleteServiceRef = useRef<google.maps.places.AutocompleteService | null>(null)
    const placesServiceRef = useRef<google.maps.places.PlacesService | null>(null)
    const attrDivRef = useRef<HTMLDivElement | null>(null)
    const dropdownRef = useRef<HTMLDivElement>(null)
    const inputRef = useRef<HTMLInputElement>(null)
    const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

    // Load Google Maps
    useEffect(() => {
        loadGoogleMaps().then(() => setLoaded(true)).catch(console.error)
    }, [])

    // Init services
    useEffect(() => {
        if (!loaded || !window.google?.maps?.places) return
        autocompleteServiceRef.current = new window.google.maps.places.AutocompleteService()
        // PlacesService needs a div for attributions
        if (!attrDivRef.current) {
            attrDivRef.current = document.createElement('div')
            attrDivRef.current.style.display = 'none'
            document.body.appendChild(attrDivRef.current)
        }
        placesServiceRef.current = new window.google.maps.places.PlacesService(attrDivRef.current as unknown as google.maps.Map)
        return () => {
            if (attrDivRef.current && attrDivRef.current.parentNode) {
                attrDivRef.current.parentNode.removeChild(attrDivRef.current)
                attrDivRef.current = null
            }
        }
    }, [loaded])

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

    const fetchPredictions = useCallback(
        (inputValue: string) => {
            if (!autocompleteServiceRef.current || inputValue.trim().length < 2) {
                setPredictions([])
                setShowDropdown(false)
                return
            }

            autocompleteServiceRef.current.getPlacePredictions(
                {
                    input: inputValue,
                },
                (results, status) => {
                    if (status === 'OK' && results) {
                        setPredictions(results)
                        setShowDropdown(true)
                        setActiveIndex(-1)
                    } else {
                        setPredictions([])
                        setShowDropdown(false)
                    }
                }
            )
        },
        []
    )

    const handleInputChange = useCallback(
        (e: React.ChangeEvent<HTMLInputElement>) => {
            onChange?.(e)

            // Debounce API calls
            if (debounceRef.current) clearTimeout(debounceRef.current)
            debounceRef.current = setTimeout(() => {
                fetchPredictions(e.target.value)
            }, 300)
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
                    if (status === 'OK' && result) {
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
    )
}
