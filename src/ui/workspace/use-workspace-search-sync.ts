'use client';

import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type CompositionEvent,
  type FormEvent,
} from 'react';
import { SERVER_QUERY_OPTIONS } from './query-parsers';

export type SetWorkspaceSearchQuery = (
  values: { q: string | null; cursor: null },
  options?: { shallow?: boolean; history?: 'push' | 'replace' },
) => unknown;

export interface SearchSyncState {
  input: string;
  prevServerSearch: string;
  isComposing: boolean;
  hasPendingDebounce: boolean;
  inFlightQueries: readonly string[];
  lastSyncedQuery: string | null;
}

export function syncHrefSearchQuery(href: string, clientQuery: string): string {
  const [pathname, query = ''] = href.split('?');
  const params = new URLSearchParams(query);
  const trimmed = clientQuery.trim();
  if (trimmed) params.set('q', trimmed);
  else params.delete('q');
  const qs = params.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function createSearchSyncState(initialSearch: string): SearchSyncState {
  return {
    input: initialSearch,
    prevServerSearch: initialSearch,
    isComposing: false,
    hasPendingDebounce: false,
    inFlightQueries: [],
    lastSyncedQuery: null,
  };
}

export function shouldSkipSearchSync(params: {
  rawValue: string;
  serverSearch: string;
  clientQuery: string;
  lastSyncedQuery?: string | null;
}): boolean {
  const trimmed = params.rawValue.trim();
  return (
    trimmed === params.serverSearch.trim() &&
    trimmed === params.clientQuery.trim() &&
    (params.lastSyncedQuery == null || trimmed === params.lastSyncedQuery.trim())
  );
}

export function recordDispatchedSync(
  state: SearchSyncState,
  trimmedQuery: string,
  serverSearch: string,
): SearchSyncState {
  const expectsServerChange = trimmedQuery !== serverSearch.trim();
  return {
    ...state,
    hasPendingDebounce: false,
    lastSyncedQuery: trimmedQuery,
    inFlightQueries: expectsServerChange ? [...state.inFlightQueries, trimmedQuery] : state.inFlightQueries,
  };
}

export function applyExternalSearchProp(state: SearchSyncState, nextServerSearch: string): SearchSyncState {
  if (state.prevServerSearch === nextServerSearch) return state;

  const normalizedNext = nextServerSearch.trim();
  const matchIdx = state.inFlightQueries.indexOf(normalizedNext);
  if (matchIdx !== -1) {
    const nextInFlight = [...state.inFlightQueries.slice(0, matchIdx), ...state.inFlightQueries.slice(matchIdx + 1)];
    return {
      ...state,
      prevServerSearch: nextServerSearch,
      inFlightQueries: nextInFlight,
      lastSyncedQuery: state.lastSyncedQuery === normalizedNext ? null : state.lastSyncedQuery,
    };
  }

  if (state.isComposing || state.hasPendingDebounce) {
    return {
      ...state,
      prevServerSearch: nextServerSearch,
    };
  }

  return {
    ...state,
    input: nextServerSearch,
    prevServerSearch: nextServerSearch,
    inFlightQueries: [],
    lastSyncedQuery: null,
  };
}

export function useWorkspaceSearchSync(params: {
  search: string;
  clientQuery: string;
  setWorkspaceQuery: SetWorkspaceSearchQuery;
  debounceMs?: number;
}) {
  const { search, clientQuery, setWorkspaceQuery, debounceMs = 250 } = params;
  const [syncState, setSyncState] = useState<SearchSyncState>(() => createSearchSyncState(search));

  if (syncState.prevServerSearch !== search) {
    setSyncState((prev) => applyExternalSearchProp(prev, search));
  }

  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const composingRef = useRef(false);

  const cancelPendingSearch = useCallback(() => {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
  }, []);

  useEffect(() => cancelPendingSearch, [cancelPendingSearch]);

  const dispatchSearch = useCallback(
    (trimmed: string, options: { shallow?: boolean; history?: 'push' | 'replace' }) => {
      setSyncState((prev) => recordDispatchedSync(prev, trimmed, search));
      void setWorkspaceQuery({ q: trimmed || null, cursor: null }, options);
    },
    [search, setWorkspaceQuery],
  );

  const scheduleSearchSync = useCallback(
    (rawValue: string) => {
      cancelPendingSearch();
      if (
        shouldSkipSearchSync({
          rawValue,
          serverSearch: search,
          clientQuery,
          lastSyncedQuery: syncState.lastSyncedQuery,
        })
      ) {
        setSyncState((prev) => (prev.hasPendingDebounce ? { ...prev, hasPendingDebounce: false } : prev));
        return;
      }
      const trimmed = rawValue.trim();
      setSyncState((prev) => (prev.hasPendingDebounce ? prev : { ...prev, hasPendingDebounce: true }));
      debounceRef.current = setTimeout(() => {
        debounceRef.current = null;
        dispatchSearch(trimmed, { shallow: false, history: 'replace' });
      }, debounceMs);
    },
    [cancelPendingSearch, clientQuery, debounceMs, dispatchSearch, search, syncState.lastSyncedQuery],
  );

  const handleSearchChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const next = event.target.value;
      const isComposing =
        composingRef.current ||
        ('isComposing' in event.nativeEvent && Boolean((event.nativeEvent as InputEvent).isComposing));
      setSyncState((prev) => ({ ...prev, input: next, isComposing }));
      if (!isComposing) {
        scheduleSearchSync(next);
      }
    },
    [scheduleSearchSync],
  );

  const handleCompositionStart = useCallback(() => {
    composingRef.current = true;
    cancelPendingSearch();
    setSyncState((prev) => ({ ...prev, isComposing: true, hasPendingDebounce: false }));
  }, [cancelPendingSearch]);

  const handleCompositionEnd = useCallback(
    (event: CompositionEvent<HTMLInputElement>) => {
      composingRef.current = false;
      const next = event.currentTarget.value;
      setSyncState((prev) => ({ ...prev, input: next, isComposing: false }));
      scheduleSearchSync(next);
    },
    [scheduleSearchSync],
  );

  const submitSearch = useCallback(
    (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      cancelPendingSearch();
      const trimmed = syncState.input.trim();
      dispatchSearch(trimmed, SERVER_QUERY_OPTIONS);
    },
    [cancelPendingSearch, dispatchSearch, syncState.input],
  );

  const clearSearch = useCallback(() => {
    cancelPendingSearch();
    setSyncState((prev) => ({ ...prev, input: '', hasPendingDebounce: false }));
    if (search.trim() || clientQuery.trim() || syncState.lastSyncedQuery) {
      dispatchSearch('', SERVER_QUERY_OPTIONS);
    }
  }, [cancelPendingSearch, clientQuery, dispatchSearch, search, syncState.lastSyncedQuery]);

  return {
    searchInput: syncState.input,
    handleSearchChange,
    handleCompositionStart,
    handleCompositionEnd,
    submitSearch,
    clearSearch,
  };
}
