declare namespace google.maps {
    namespace places {
        class Autocomplete {
            constructor(inputField: HTMLInputElement, opts?: AutocompleteOptions);
            addListener(eventName: string, handler: (...args: unknown[]) => void): MapsEventListener;
            getPlace(): PlaceResult;
        }
        interface AutocompleteOptions {
            fields?: string[];
            types?: string[];
            componentRestrictions?: ComponentRestrictions;
        }
        interface ComponentRestrictions {
            country: string | string[];
        }
        interface PlaceResult {
            address_components?: GeocoderAddressComponent[];
            formatted_address?: string;
            formatted_phone_number?: string;
            geometry?: PlaceGeometry;
            icon?: string;
            name?: string;
            website?: string;
            url?: string;
            place_id?: string;
        }
        interface GeocoderAddressComponent {
            long_name: string;
            short_name: string;
            types: string[];
        }
        interface PlaceGeometry {
            location: LatLng;
            viewport?: LatLngBounds;
        }

        class AutocompleteService {
            constructor();
            getPlacePredictions(
                request: AutocompletionRequest,
                callback: (predictions: AutocompletePrediction[] | null, status: PlacesServiceStatus) => void
            ): void;
        }

        interface AutocompletionRequest {
            input: string;
            types?: string[];
            componentRestrictions?: ComponentRestrictions;
        }

        interface AutocompletePrediction {
            description: string;
            place_id: string;
            structured_formatting: {
                main_text: string;
                secondary_text: string;
            };
            matched_substrings: Array<{ offset: number; length: number }>;
        }

        class PlacesService {
            constructor(attrContainer: HTMLDivElement | Map);
            getDetails(
                request: PlaceDetailsRequest,
                callback: (result: PlaceResult | null, status: PlacesServiceStatus) => void
            ): void;
        }

        interface PlaceDetailsRequest {
            placeId: string;
            fields: string[];
        }

        type PlacesServiceStatus = string;

        const PlacesServiceStatus: {
            OK: string;
            ZERO_RESULTS: string;
            ERROR: string;
        };
    }

    class LatLng {
        constructor(lat: number, lng: number);
        lat(): number;
        lng(): number;
    }

    // Géocodage par l'API JavaScript (BAR-1247) : accepte une clé restreinte au site, contrairement à l'API REST.
    class Geocoder {
        constructor();
        geocode(request: GeocoderRequest): Promise<GeocoderResponse>;
    }

    interface GeocoderRequest {
        address?: string;
    }

    interface GeocoderResponse {
        results: GeocoderResult[];
    }

    interface GeocoderResult {
        geometry: { location: LatLng };
        formatted_address?: string;
        place_id?: string;
    }

    class LatLngBounds {
        extend(latLng: LatLng | { lat: number; lng: number }): void;
    }

    interface MapsEventListener {
        remove(): void;
    }

    namespace event {
        function removeListener(listener: MapsEventListener): void;
        function clearInstanceListeners(instance: object): void;
    }

    class Map {
        constructor(mapDiv: Element | null, opts?: MapOptions);
        fitBounds(bounds: LatLngBounds | LatLngBoundsLiteral): void;
        setZoom(zoom: number): void;
        setCenter(latLng: LatLng | LatLngLiteral): void;
    }

    interface MapOptions {
        center?: LatLng | LatLngLiteral;
        zoom?: number;
        gestureHandling?: string;
        mapTypeControl?: boolean;
        streetViewControl?: boolean;
        fullscreenControl?: boolean;
    }

    interface LatLngLiteral {
        lat: number;
        lng: number;
    }

    interface LatLngBoundsLiteral {
        east: number;
        north: number;
        south: number;
        west: number;
    }

    class Marker {
        constructor(opts?: MarkerOptions);
        setMap(map: Map | null): void;
        addListener(eventName: string, handler: (...args: unknown[]) => void): MapsEventListener;
    }

    interface MarkerOptions {
        position: LatLng | LatLngLiteral;
        map?: Map | null;
        title?: string;
        icon?: string | Record<string, unknown>;
    }

    class InfoWindow {
        constructor(opts?: InfoWindowOptions);
        open(map?: Map, anchor?: Marker): void;
        setContent(content: string | Node): void;
        close(): void;
    }

    interface InfoWindowOptions {
        content?: string | Node;
    }

    enum SymbolPath {
        CIRCLE = 0,
        BACKWARD_CLOSED_ARROW = 1,
        BACKWARD_OPEN_ARROW = 2,
        FORWARD_CLOSED_ARROW = 3,
        FORWARD_OPEN_ARROW = 4
    }
}

interface Window {
    google: {
        maps: typeof google.maps;
    };
}
