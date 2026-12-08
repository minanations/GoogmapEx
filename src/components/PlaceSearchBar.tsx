import { useCallback, useEffect, useState } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';
import { Loader2, LocateFixed, MapPin, Search, X } from 'lucide-react';
import { useAutocompleteSuggestions } from '../hooks/useAutocompleteSuggestions';
import type { WorldLocation } from '../types/world';

interface PlaceSearchBarProps {
  activeLocation: WorldLocation;
  presets: WorldLocation[];
  onSelectLocation: (loc: WorldLocation) => void;
}

interface GeocodeSuggestion {
  name: string;
  region: string;
  lat: number;
  lng: number;
}

export function PlaceSearchBar({
  activeLocation,
  presets,
  onSelectLocation,
}: PlaceSearchBarProps) {
  const placesLib = useMapsLibrary('places');
  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [selecting, setSelecting] = useState(false);
  const [locating, setLocating] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);
  const [fallbackResults, setFallbackResults] = useState<GeocodeSuggestion[]>([]);
  const [fallbackLoading, setFallbackLoading] = useState(false);

  const { suggestions, isLoading, error, retry, resetSession } =
    useAutocompleteSuggestions(query);

  useEffect(() => {
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setFallbackResults([]);
      setFallbackLoading(false);
      return;
    }

    // Query server geocoder whenever Places JS is unavailable, errored, or yielded no suggestions
    if (placesLib && !error && suggestions.length > 0) {
      setFallbackResults([]);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(() => {
      if (cancelled) return;
      setFallbackLoading(true);
      void fetch(`/api/maps/geocode?q=${encodeURIComponent(trimmed)}`)
        .then((r) => (r.ok ? r.json() : { results: [] }))
        .then((payload: { results?: GeocodeSuggestion[] }) => {
          if (cancelled) return;
          setFallbackResults(Array.isArray(payload.results) ? payload.results : []);
        })
        .catch(() => {
          if (!cancelled) setFallbackResults([]);
        })
        .finally(() => {
          if (!cancelled) setFallbackLoading(false);
        });
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, placesLib, error, suggestions.length]);

  const jumpToCoordinates = useCallback(
    (item: GeocodeSuggestion) => {
      onSelectLocation({
        id: `loc-${Date.now()}`,
        name: item.name,
        region: item.region,
        lat: item.lat,
        lng: item.lng,
        altitude: 120,
        zoom: 19,
        description: `World basin centered at ${item.lat.toFixed(4)}, ${item.lng.toFixed(4)}.`,
      });
      setQuery('');
      setIsOpen(false);
      setFallbackResults([]);
      resetSession();
    },
    [onSelectLocation, resetSession],
  );

  const handleSelectSuggestion = useCallback(
    async (suggestion: google.maps.places.AutocompleteSuggestion) => {
      if (!placesLib || !suggestion.placePrediction) return;
      const prediction = suggestion.placePrediction;
      const place = prediction.toPlace();

      setSelecting(true);
      setFetchError(null);
      try {
        await place.fetchFields({
          fields: ['displayName', 'formattedAddress', 'location'],
        });

        const loc = place.location;
        if (loc) {
          const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
          const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
          const name = place.displayName || prediction.text.text;
          const region = place.formattedAddress || 'Google Maps Location';

          onSelectLocation({
            id: `place-${place.id || Date.now()}`,
            name,
            region,
            lat,
            lng,
            altitude: 120,
            zoom: 19,
            description: `Custom Google Maps basin centered at ${lat.toFixed(4)}, ${lng.toFixed(4)}.`,
          });
        }
        setQuery('');
        setIsOpen(false);
        resetSession();
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        if (
          msg.includes('429') ||
          msg.includes('RESOURCE_EXHAUSTED') ||
          msg.includes('OVER_QUERY_LIMIT')
        ) {
          window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
        }
        setFetchError('Unable to resolve place coordinates.');
      } finally {
        setSelecting(false);
      }
    },
    [placesLib, onSelectLocation, resetSession],
  );

  const handleGoByName = useCallback(async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setIsOpen(true);
      return;
    }

    if (suggestions.length > 0 && suggestions[0].placePrediction) {
      await handleSelectSuggestion(suggestions[0]);
      return;
    }

    if (fallbackResults.length > 0) {
      jumpToCoordinates(fallbackResults[0]);
      return;
    }

    setSelecting(true);
    setFetchError(null);
    try {
      // 1. Try server geocoder first (handles both raw "lat, lng" and global place names reliably)
      const geoResp = await fetch(`/api/maps/geocode?q=${encodeURIComponent(trimmed)}`);
      if (geoResp.ok) {
        const geoData = (await geoResp.json()) as { results?: GeocodeSuggestion[] };
        if (Array.isArray(geoData.results) && geoData.results.length > 0) {
          jumpToCoordinates(geoData.results[0]);
          return;
        }
      }

      // 2. Fallback to Google Places text search if loaded
      if (placesLib) {
        const { places } = await placesLib.Place.searchByText({
          textQuery: trimmed,
          fields: ['displayName', 'formattedAddress', 'location'],
          maxResultCount: 1,
        });
        const match = places?.[0];
        const loc = match?.location;
        if (loc) {
          const lat = typeof loc.lat === 'function' ? loc.lat() : Number(loc.lat);
          const lng = typeof loc.lng === 'function' ? loc.lng() : Number(loc.lng);
          jumpToCoordinates({
            name: match.displayName || trimmed,
            region: match.formattedAddress || 'Google Maps Area',
            lat,
            lng,
          });
          return;
        }
      }

      setFetchError(`No location found for "${trimmed}". Try a city, mountain, or lat, lng.`);
      setIsOpen(true);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      if (
        msg.includes('429') ||
        msg.includes('RESOURCE_EXHAUSTED') ||
        msg.includes('OVER_QUERY_LIMIT')
      ) {
        window.dispatchEvent(new CustomEvent('gmp-quota-exceeded'));
      }
      setFetchError('Unable to find that location right now.');
      setIsOpen(true);
    } finally {
      setSelecting(false);
    }
  }, [
    query,
    suggestions,
    fallbackResults,
    placesLib,
    handleSelectSuggestion,
    jumpToCoordinates,
  ]);

  const handleUseCurrentLocation = useCallback(() => {
    if (!navigator.geolocation) {
      setFetchError('Geolocation is not supported in this browser.');
      setIsOpen(true);
      return;
    }
    setLocating(true);
    setFetchError(null);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const lat = pos.coords.latitude;
        const lng = pos.coords.longitude;
        const altitude =
          typeof pos.coords.altitude === 'number' && !Number.isNaN(pos.coords.altitude)
            ? pos.coords.altitude
            : 80;
        onSelectLocation({
          id: `gps-${Date.now()}`,
          name: 'Current Location',
          region: `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
          lat,
          lng,
          altitude,
          zoom: 19,
          description: `GPS basin centered at ${lat.toFixed(4)}, ${lng.toFixed(4)}.`,
        });
        setQuery('');
        setIsOpen(false);
        setLocating(false);
      },
      () => {
        setFetchError('Location permission denied or GPS unavailable.');
        setIsOpen(true);
        setLocating(false);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 30000,
      },
    );
  }, [onSelectLocation]);

  const showPlacesSuggestions = query.trim().length >= 2 && suggestions.length > 0;
  const showFallbackSuggestions =
    !showPlacesSuggestions && query.trim().length >= 2 && fallbackResults.length > 0;

  return (
    <div className="relative w-full max-w-xl">
      <div className="flex items-center gap-2">
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void handleGoByName();
          }}
          className="flex min-w-0 flex-1 items-center gap-2 rounded-xl border border-white/15 bg-[#0d1726] px-3 py-1.5 shadow-lg"
        >
          <Search className="h-4 w-4 shrink-0 text-cyan-400" />
          <input
            type="text"
            value={query}
            onFocus={() => setIsOpen(true)}
            onChange={(e) => {
              setQuery(e.target.value);
              setIsOpen(true);
              setFetchError(null);
            }}
            placeholder="Enter a location, mountain, street, or lat, lng..."
            className="min-w-0 flex-1 bg-transparent py-0.5 text-sm text-slate-100 placeholder:text-slate-400 focus:outline-none"
          />
          {(isLoading || selecting || fallbackLoading) && (
            <Loader2 className="h-4 w-4 shrink-0 animate-spin text-cyan-400" />
          )}
          {query && !isLoading && !selecting && !fallbackLoading && (
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFallbackResults([]);
                resetSession();
              }}
              aria-label="Clear search"
              className="rounded p-0.5 text-slate-400 hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
          <button
            type="submit"
            disabled={selecting}
            className="shrink-0 rounded-lg bg-cyan-500 px-3 py-1 text-xs font-semibold text-slate-950 transition-colors hover:bg-cyan-400 disabled:opacity-60"
          >
            Go
          </button>
        </form>

        <button
          type="button"
          onClick={handleUseCurrentLocation}
          disabled={locating}
          title="Jump to Current GPS Location"
          className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl border border-cyan-400/35 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-100 transition-colors hover:bg-cyan-500/25 disabled:opacity-60"
        >
          {locating ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin text-cyan-300" />
          ) : (
            <LocateFixed className="h-3.5 w-3.5 text-cyan-300" />
          )}
          <span className="hidden sm:inline">
            {locating ? 'Locating...' : 'My Location'}
          </span>
        </button>
      </div>

      {isOpen && (
        <div className="absolute left-0 right-0 top-full z-40 mt-2 overflow-hidden rounded-xl border border-white/15 bg-[#091220] shadow-2xl">
          {(fetchError || (error && !showFallbackSuggestions && fallbackResults.length === 0)) && (
            <div className="flex items-center justify-between border-b border-white/10 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
              <span>{fetchError || error}</span>
              {error && !fetchError && (
                <button
                  type="button"
                  onClick={retry}
                  className="ml-2 rounded bg-rose-500/20 px-2 py-0.5 font-medium text-rose-100 hover:bg-rose-500/30"
                >
                  Retry
                </button>
              )}
            </div>
          )}

          {showPlacesSuggestions ? (
            <ul className="max-h-60 divide-y divide-white/5 overflow-y-auto">
              {suggestions.map((s) => {
                const pred = s.placePrediction;
                if (!pred) return null;
                return (
                  <li key={pred.placeId || pred.text.text}>
                    <button
                      type="button"
                      onClick={() => void handleSelectSuggestion(s)}
                      className="flex w-full items-start gap-2.5 px-3 py-2.5 text-left text-sm text-slate-200 transition-colors hover:bg-cyan-500/15"
                    >
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                      <span className="line-clamp-2">{pred.text.text}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : showFallbackSuggestions ? (
            <ul className="max-h-60 divide-y divide-white/5 overflow-y-auto">
              {fallbackResults.map((item, idx) => (
                <li key={`${item.lat}-${item.lng}-${idx}`}>
                  <button
                    type="button"
                    onClick={() => jumpToCoordinates(item)}
                    className="flex w-full items-start justify-between gap-2.5 px-3 py-2.5 text-left text-sm text-slate-200 transition-colors hover:bg-cyan-500/15"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <MapPin className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
                      <div className="min-w-0">
                        <div className="truncate font-medium">{item.name}</div>
                        <div className="truncate text-xs text-slate-400">{item.region}</div>
                      </div>
                    </div>
                    <span className="font-mono-tabular shrink-0 text-xs text-slate-400">
                      {item.lat.toFixed(2)}, {item.lng.toFixed(2)}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="p-2">
              <div className="px-2 py-1 text-xs font-medium text-slate-400">
                Featured Locations &amp; Mountains (or type any location above)
              </div>
              <div className="mt-1 space-y-0.5">
                {presets.map((loc) => {
                  const isActive = loc.id === activeLocation.id;
                  return (
                    <button
                      key={loc.id}
                      type="button"
                      onClick={() => {
                        onSelectLocation(loc);
                        setIsOpen(false);
                      }}
                      className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left transition-colors ${
                        isActive
                          ? 'bg-cyan-500/20 text-cyan-100'
                          : 'text-slate-200 hover:bg-white/5'
                      }`}
                    >
                      <div className="min-w-0 pr-2">
                        <div className="truncate text-sm font-medium">
                          {loc.name}
                        </div>
                        <div className="truncate text-xs text-slate-400">
                          {loc.region}
                        </div>
                      </div>
                      <span className="font-mono-tabular shrink-0 text-xs text-slate-400">
                        {loc.lat.toFixed(2)}, {loc.lng.toFixed(2)}
                      </span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-2 flex justify-end border-t border-white/10 pt-1.5">
                <button
                  type="button"
                  onClick={() => setIsOpen(false)}
                  className="px-2 py-1 text-xs text-slate-400 hover:text-white"
                >
                  Close
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
