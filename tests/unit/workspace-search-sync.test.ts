import { describe, expect, it } from 'vitest';
import {
  applyExternalSearchProp,
  createSearchSyncState,
  recordDispatchedSync,
  shouldSkipSearchSync,
  syncHrefSearchQuery,
} from '../../src/ui/workspace/use-workspace-search-sync';

describe('workspace-search-sync', () => {
  it('does_not_skip_clear_when_client_query_or_last_synced_query_is_non_empty', () => {
    // Idle empty state -> skip whitespace-only no-op
    expect(
      shouldSkipSearchSync({
        rawValue: '   ',
        serverSearch: '',
        clientQuery: '',
        lastSyncedQuery: null,
      }),
    ).toBe(true);

    // User synced 'foo' (clientQuery updated, SSR serverSearch still ''), then cleared input to ''
    expect(
      shouldSkipSearchSync({
        rawValue: '',
        serverSearch: '',
        clientQuery: 'foo',
        lastSyncedQuery: 'foo',
      }),
    ).toBe(false);

    // Even if clientQuery hasn't updated yet, lastSyncedQuery prevents dropping the clear
    expect(
      shouldSkipSearchSync({
        rawValue: '',
        serverSearch: '',
        clientQuery: '',
        lastSyncedQuery: 'foo',
      }),
    ).toBe(false);

    // Exact match across all three -> skip
    expect(
      shouldSkipSearchSync({
        rawValue: ' foo ',
        serverSearch: 'foo',
        clientQuery: 'foo',
        lastSyncedQuery: 'foo',
      }),
    ).toBe(true);
  });

  it('preserves_local_input_when_delayed_ssr_echo_arrives_during_typing_or_ime', () => {
    let state = createSearchSyncState('');
    // 250ms debounce fires for '测'
    state = recordDispatchedSync({ ...state, input: '测' }, '测', '');
    // User continues typing '试' with pending debounce
    state = { ...state, input: '测试', hasPendingDebounce: true };

    // Delayed SSR response for '测' arrives -> must NOT clobber '测试'
    const afterEcho = applyExternalSearchProp(state, '测');
    expect(afterEcho.input).toBe('测试');
    expect(afterEcho.prevServerSearch).toBe('测');
    expect(afterEcho.inFlightQueries).toEqual([]);

    // Active IME composition must also not be clobbered by an external search prop change
    const composingState = { ...createSearchSyncState(''), input: 'ceshi', isComposing: true };
    const afterComposingProp = applyExternalSearchProp(composingState, 'other');
    expect(afterComposingProp.input).toBe('ceshi');
    expect(afterComposingProp.prevServerSearch).toBe('other');
  });

  it('handles_out_of_order_in_flight_syncs_and_accepts_genuine_external_navigation', () => {
    let state = createSearchSyncState('');
    state = recordDispatchedSync({ ...state, input: 'foo' }, 'foo', '');
    state = recordDispatchedSync({ ...state, input: 'foobar' }, 'foobar', '');

    // Earlier sync 'foo' arrives while 'foobar' is still in flight
    state = applyExternalSearchProp(state, 'foo');
    expect(state.input).toBe('foobar');
    expect(state.inFlightQueries).toEqual(['foobar']);

    // Second sync 'foobar' arrives and settles
    state = applyExternalSearchProp(state, 'foobar');
    expect(state.input).toBe('foobar');
    expect(state.inFlightQueries).toEqual([]);
    expect(state.lastSyncedQuery).toBeNull();

    // Now idle: browser back/forward or saved view changes search to 'external' -> MUST update input
    const afterExternal = applyExternalSearchProp(state, 'external');
    expect(afterExternal.input).toBe('external');
    expect(afterExternal.prevServerSearch).toBe('external');
  });

  it('syncs_href_q_param_with_client_query_to_prevent_stale_quick_filter_links', () => {
    expect(syncHrefSearchQuery('/projects/p1?scope=i1&tab=board&q=%E6%B5%8B%E8%AF%95', '')).toBe(
      '/projects/p1?scope=i1&tab=board',
    );
    expect(syncHrefSearchQuery('/projects/p1?scope=i1&tab=board', 'foo')).toBe('/projects/p1?scope=i1&tab=board&q=foo');
  });
});
