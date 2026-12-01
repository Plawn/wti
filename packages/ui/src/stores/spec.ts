import type {
  ApiSpec,
  GrpcEnumType,
  GrpcMessageType,
  Operation,
  Server,
  SpecInput,
} from '@wti/core';
import { loadGraphqlSpec, loadGrpcSpec, parseOpenApi } from '@wti/core';
import type Fuse from 'fuse.js';
import { createMemo, createStore } from 'solid-js';
import { createOperationSearch, searchOperations } from '../utils/search';
import { clearUrlParams, updateUrlWithParams } from '../utils/url';

export interface GrpcMetadata {
  messageTypes: Map<string, GrpcMessageType>;
  enumTypes: Map<string, GrpcEnumType>;
}

export interface SpecState {
  spec: ApiSpec | null;
  loading: boolean;
  error: string | null;
  selectedOperation: Operation | null;
  selectedServer: Server | null;
  serverVariables: Record<string, string>;
  searchQuery: string;
  expandedTags: Set<string>;
  /** gRPC reflection metadata for encoding/decoding */
  grpcMetadata: GrpcMetadata | null;
}

const initialState: SpecState = {
  spec: null,
  loading: false,
  error: null,
  selectedOperation: null,
  selectedServer: null,
  serverVariables: {},
  searchQuery: '',
  expandedTags: new Set(),
  grpcMetadata: null,
};

/**
 * Extract default variable values from a server
 */
function getDefaultServerVariables(server: Server | null): Record<string, string> {
  if (!server?.variables) {
    return {};
  }
  const defaults: Record<string, string> = {};
  for (const [name, variable] of Object.entries(server.variables)) {
    defaults[name] = variable.default;
  }
  return defaults;
}

/**
 * Collect every tag of a spec: declared tags plus implicit tags used by operations
 */
function getAllTags(spec: ApiSpec): Set<string> {
  const allTags = new Set<string>();
  for (const tag of spec.tags) {
    allTags.add(tag.name);
  }
  for (const op of spec.operations) {
    for (const tag of op.tags) {
      allTags.add(tag);
    }
  }
  return allTags;
}

export function createSpecStore() {
  const [state, setState] = createStore<SpecState>({
    ...initialState,
    serverVariables: {},
    expandedTags: new Set<string>(),
  });
  let loadGeneration = 0;

  // Note: store reads only reflect writes after the next flush, so actions must not read
  // back values they just wrote.
  const update = (partial: Partial<SpecState>) => {
    setState((s) => {
      Object.assign(s, partial);
    });
  };

  // Memoized Fuse.js instance - shared across all components using this store
  const fuse = createMemo(() => {
    if (!state.spec) {
      return null;
    }
    return createOperationSearch(state.spec.operations);
  });

  const actions = {
    setSpec(spec: ApiSpec) {
      const firstServer = spec.servers[0] || null;
      update({
        spec,
        loading: false,
        error: null,
        selectedOperation: null,
        selectedServer: firstServer,
        serverVariables: getDefaultServerVariables(firstServer),
        searchQuery: '',
        // Expand all tags by default
        expandedTags: getAllTags(spec),
        grpcMetadata: null,
      });
    },

    setLoading(loading: boolean) {
      update({ loading });
    },

    setError(error: string) {
      update({ error, loading: false });
    },

    clearError() {
      update({ error: null });
    },

    selectOperation(operation: Operation | null) {
      update({ selectedOperation: operation });
      // Sync URL with selected operation
      if (operation) {
        const serverIndex =
          state.selectedServer && state.spec?.servers
            ? state.spec.servers.indexOf(state.selectedServer)
            : 0;
        updateUrlWithParams({ operationId: operation.id, serverIndex });
      } else {
        clearUrlParams();
      }
    },

    /**
     * Select an operation by its ID
     * Returns true if operation was found and selected
     */
    selectOperationById(operationId: string): boolean {
      const operation = state.spec?.operations.find((op: Operation) => op.id === operationId);
      if (operation) {
        this.selectOperation(operation);
        return true;
      }
      return false;
    },

    selectServer(server: Server) {
      update({
        selectedServer: server,
        serverVariables: getDefaultServerVariables(server),
      });
      // Update URL with new server index
      if (state.selectedOperation) {
        const serverIndex = state.spec?.servers.indexOf(server) ?? 0;
        updateUrlWithParams({ operationId: state.selectedOperation.id, serverIndex });
      }
    },

    /**
     * Set a server variable value
     */
    setServerVariable(name: string, value: string) {
      setState((s) => {
        s.serverVariables[name] = value;
      });
    },

    /**
     * Select a server by its index
     */
    selectServerByIndex(index: number): boolean {
      const server = state.spec?.servers[index];
      if (server) {
        this.selectServer(server);
        return true;
      }
      return false;
    },

    setSearchQuery(query: string) {
      update({ searchQuery: query });
    },

    toggleTag(tag: string) {
      const newSet = new Set(state.expandedTags);
      if (newSet.has(tag)) {
        newSet.delete(tag);
      } else {
        newSet.add(tag);
      }
      update({ expandedTags: newSet });
    },

    expandAllTags() {
      if (state.spec) {
        update({ expandedTags: getAllTags(state.spec) });
      }
    },

    collapseAllTags() {
      update({ expandedTags: new Set() });
    },

    async loadSpec(input: SpecInput) {
      const generation = ++loadGeneration;
      update({ loading: true, error: null });
      try {
        if (input.type === 'openapi') {
          const result = await parseOpenApi(input);
          if (generation !== loadGeneration) {
            return;
          }
          actions.setSpec(result.spec);
        } else if (input.type === 'grpc') {
          const result = await loadGrpcSpec(input.endpoint);
          if (generation !== loadGeneration) {
            return;
          }
          actions.setSpec(result.spec);
          update({
            grpcMetadata: {
              messageTypes: result.messageTypes,
              enumTypes: result.enumTypes,
            },
          });
        } else if (input.type === 'graphql') {
          const result = await loadGraphqlSpec(input.endpoint, {
            headers: input.headers,
          });
          if (generation !== loadGeneration) {
            return;
          }
          actions.setSpec(result.spec);
        }
      } catch (err) {
        if (generation !== loadGeneration) {
          return;
        }
        update({
          error: err instanceof Error ? err.message : 'Failed to load spec',
          loading: false,
        });
      }
    },
  };

  // Search utilities using the memoized Fuse instance
  const search = {
    /** Get the memoized Fuse instance (for advanced use cases) */
    getFuse: () => fuse() as Fuse<Operation> | null,
    /** Search operations with the given query */
    searchOperations: (query: string, limit = 50) => {
      const fuseInstance = fuse();
      if (!fuseInstance) {
        return [];
      }
      return searchOperations(fuseInstance, query, limit);
    },
  };

  return { state, actions, search };
}

export type SpecStore = ReturnType<typeof createSpecStore>;
