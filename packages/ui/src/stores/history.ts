/**
 * Request history store
 *
 * Stores request/response history with IndexedDB persistence and pagination.
 * Uses @wti/history for generic history management with a SolidJS reactive wrapper.
 */

import type { AuthConfig, RequestConfig, RequestValues, ResponseData } from '@wti/core';
import { type BaseHistoryEntry, HistoryManager, createIndexedDBStorage } from '@wti/history';
import { createSignal, createStore, onCleanup } from 'solid-js';

/**
 * WTI-specific history entry extending BaseHistoryEntry
 */
export interface HistoryEntry extends BaseHistoryEntry {
  operationId: string;
  operationPath: string;
  operationMethod: string;
  request: RequestConfig;
  /** Form values for replay */
  requestValues?: RequestValues;
  response?: ResponseData;
  error?: string;
}

export interface HistoryState {
  entries: HistoryEntry[];
}

export type HistoryRetentionMode = 'metadata' | 'full';

export interface CreateHistoryStoreOptions {
  /**
   * `metadata` omits request and response bodies. `full` keeps them, but still
   * redacts authentication material. Full retention must be explicitly enabled.
   */
  retention?: HistoryRetentionMode;
}

const REDACTED_VALUE = '[REDACTED]';
const SENSITIVE_HEADER_NAME = /authorization|cookie|token|api[-_]?key|secret|password/i;

function redactRecord(
  values: Record<string, string> | undefined,
  sensitiveNames: Set<string>,
): Record<string, string> | undefined {
  if (!values) {
    return undefined;
  }

  return Object.fromEntries(
    Object.entries(values).map(([name, value]) => [
      name,
      sensitiveNames.has(name.toLowerCase()) || SENSITIVE_HEADER_NAME.test(name)
        ? REDACTED_VALUE
        : value,
    ]),
  );
}

function redactAll(values: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!values) {
    return undefined;
  }
  return Object.fromEntries(Object.keys(values).map((name) => [name, REDACTED_VALUE]));
}

/**
 * Remove credentials from history and omit bodies unless full retention was
 * explicitly requested by the embedding application.
 */
export function sanitizeHistoryEntry(
  entry: Omit<HistoryEntry, 'id' | 'timestamp'>,
  auth?: AuthConfig,
  retention: HistoryRetentionMode = 'metadata',
): Omit<HistoryEntry, 'id' | 'timestamp'> {
  const sensitiveHeaders = new Set<string>([
    'authorization',
    'proxy-authorization',
    'cookie',
    'set-cookie',
  ]);
  const sensitiveQueryParams = new Set<string>();

  if (auth?.type === 'apiKey') {
    if (auth.in === 'header') {
      sensitiveHeaders.add(auth.name.toLowerCase());
    } else if (auth.in === 'query') {
      sensitiveQueryParams.add(auth.name.toLowerCase());
    }
  }

  const keepBodies = retention === 'full';
  const requestValues = entry.requestValues
    ? {
        ...entry.requestValues,
        query: redactRecord(entry.requestValues.query, sensitiveQueryParams),
        headers: redactRecord(entry.requestValues.headers, sensitiveHeaders),
        // Cookie parameters are credentials by nature, regardless of their name.
        cookies: redactAll(entry.requestValues.cookies),
        body: keepBodies ? entry.requestValues.body : undefined,
      }
    : undefined;
  const response = entry.response
    ? {
        ...entry.response,
        headers: redactRecord(entry.response.headers, sensitiveHeaders) || {},
        body: keepBodies ? entry.response.body : undefined,
        bodyText: keepBodies ? entry.response.bodyText : '',
      }
    : undefined;

  return {
    ...entry,
    request: {
      ...entry.request,
      headers: redactRecord(entry.request.headers, sensitiveHeaders),
      params: redactRecord(entry.request.params, sensitiveQueryParams),
      body: keepBodies ? entry.request.body : undefined,
    },
    requestValues,
    response,
  };
}

export interface HistoryStore {
  state: HistoryState;
  actions: {
    /** Initialize store by loading first page from storage */
    init: () => Promise<void>;
    /** Load more entries (pagination) */
    loadMore: () => Promise<void>;
    /** Add a new entry to history */
    addEntry: (entry: Omit<HistoryEntry, 'id' | 'timestamp'>, auth?: AuthConfig) => Promise<string>;
    /** Update an existing entry (e.g., add response) */
    updateEntry: (
      id: string,
      update: Partial<Omit<HistoryEntry, 'id' | 'timestamp'>>,
    ) => Promise<void>;
    /** Remove an entry by ID */
    removeEntry: (id: string) => Promise<void>;
    /** Clear all history */
    clearHistory: () => Promise<void>;
    /** Get entry by ID */
    getEntry: (id: string) => HistoryEntry | undefined;
    /** Export history as JSON */
    exportHistory: () => Promise<string>;
    /** Import history from JSON */
    importHistory: (json: string) => Promise<boolean>;
    /** Check if store is loading */
    isLoading: () => boolean;
    /** Check if there are more entries to load */
    hasMore: () => boolean;
    /** Get total count of entries */
    getTotalCount: () => number;
  };
  loading: () => boolean;
  hasMore: () => boolean;
  totalCount: () => number;
}

/**
 * Validate that an entry has all required WTI-specific fields
 */
function validateHistoryEntry(entry: unknown): entry is HistoryEntry {
  if (typeof entry !== 'object' || entry === null) {
    return false;
  }

  const e = entry as Record<string, unknown>;
  return (
    typeof e.id === 'string' &&
    typeof e.timestamp === 'number' &&
    typeof e.operationId === 'string' &&
    e.request !== undefined
  );
}

// Shared storage instance for WTI (includes both history and auth stores)
const wtiStorage = createIndexedDBStorage({
  dbName: 'wti-storage',
  dbVersion: 1,
  stores: {
    history: {
      keyPath: 'id',
      indexes: [{ name: 'by-timestamp', keyPath: 'timestamp' }],
    },
    auth: {
      keyPath: 'id',
    },
  },
});

/**
 * Create the history store with SolidJS reactivity
 */
export function createHistoryStore(options: CreateHistoryStoreOptions = {}): HistoryStore {
  const retention = options.retention ?? 'metadata';
  // Create the generic history manager
  const manager = new HistoryManager<HistoryEntry>({
    storage: wtiStorage,
    storeName: 'history',
    maxEntries: 500,
    pageSize: 20,
    timestampIndex: 'by-timestamp',
    validateEntry: validateHistoryEntry,
  });

  // SolidJS reactive state, seeded from the manager. Seeding (rather than writing from the
  // immediate subscribe callback) matters: this store is created in a component body, where
  // Solid 2 forbids reactive writes.
  const initialState = manager.getState();
  const [state, setState] = createStore<HistoryState>({
    entries: initialState.entries,
  });

  const [loading, setLoading] = createSignal(initialState.loading);
  const [hasMore, setHasMore] = createSignal(initialState.hasMore);
  const [totalCount, setTotalCount] = createSignal(initialState.totalCount);

  const sanitizePersistedEntry = (entry: HistoryEntry): HistoryEntry => {
    const { id, timestamp, ...entryData } = entry;
    return {
      ...sanitizeHistoryEntry(entryData, undefined, retention),
      id,
      timestamp,
    };
  };

  const init = async (): Promise<void> => {
    if (!manager.getState().initialized) {
      // Rewrite legacy entries before exposing them, removing credentials and
      // bodies according to the current retention policy.
      const storedEntries = await wtiStorage.getAll<HistoryEntry>('history');
      for (const entry of storedEntries) {
        if (validateHistoryEntry(entry)) {
          await wtiStorage.set('history', entry.id, sanitizePersistedEntry(entry));
        }
      }
    }
    await manager.init();
  };

  const updateEntry = async (
    id: string,
    update: Partial<Omit<HistoryEntry, 'id' | 'timestamp'>>,
  ): Promise<void> => {
    const existing = manager.get(id) ?? (await wtiStorage.get<HistoryEntry>('history', id));
    if (!existing) {
      return;
    }
    const sanitized = sanitizePersistedEntry({ ...existing, ...update });
    const { id: _id, timestamp: _timestamp, ...entryData } = sanitized;
    await manager.update(id, entryData);
  };

  const importHistory = async (json: string): Promise<boolean> => {
    try {
      const parsed = JSON.parse(json);
      if (!Array.isArray(parsed)) {
        return false;
      }
      const sanitized = parsed.map((entry) =>
        validateHistoryEntry(entry) ? sanitizePersistedEntry(entry) : entry,
      );
      return manager.importFromJson(JSON.stringify(sanitized));
    } catch {
      return false;
    }
  };

  // Subscribe to manager state changes. subscribe() invokes the callback synchronously with
  // the current state, which is already reflected in the seeded values above.
  let subscribed = false;
  const unsubscribe = manager.subscribe((managerState) => {
    if (!subscribed) {
      return;
    }
    setState((s) => {
      s.entries = managerState.entries;
    });
    setLoading(managerState.loading);
    setHasMore(managerState.hasMore);
    setTotalCount(managerState.totalCount);
  });
  subscribed = true;

  // Cleanup subscription when component unmounts (if used in component context)
  if (typeof onCleanup === 'function') {
    try {
      onCleanup(unsubscribe);
    } catch {
      // onCleanup may fail if not in component context, which is fine
    }
  }

  return {
    state,
    actions: {
      init,
      loadMore: () => manager.loadMore(),
      addEntry: (entry, auth) => manager.add(sanitizeHistoryEntry(entry, auth, retention)),
      updateEntry,
      removeEntry: (id) => manager.remove(id),
      clearHistory: () => manager.clear(),
      getEntry: (id) => manager.get(id),
      exportHistory: () => manager.exportAll(),
      importHistory,
      isLoading: loading,
      hasMore,
      getTotalCount: totalCount,
    },
    loading,
    hasMore,
    totalCount,
  };
}

// Re-export the shared storage for use by auth store
export { wtiStorage };
