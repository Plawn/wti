import type { Operation, RequestValues, Schema } from '@wti/core';
import {
  getDefaultValues,
  getPreferredContentType,
  validateParameterValue,
  validateSchema,
} from '@wti/core';
import { type Accessor, createMemo, createSignal, onSettled, untrack } from 'solid-js';
import { generateSchemaExample } from '../components/Operation/schemaUtils';
import { parseJson } from '../utils';

export interface UseOperationFormOptions {
  operation: Accessor<Operation>;
  initialValues?: Accessor<RequestValues | undefined>;
  onInitialValuesConsumed?: () => void;
}

export interface UseOperationFormReturn {
  // State accessors
  pathParams: Accessor<Record<string, string>>;
  queryParams: Accessor<Record<string, string>>;
  headerParams: Accessor<Record<string, string>>;
  cookieParams: Accessor<Record<string, string>>;
  body: Accessor<string>;
  bodyMode: Accessor<'json' | 'form'>;
  bodyFormData: Accessor<Record<string, unknown>>;

  // State setters
  setPathParams: (
    update: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
  ) => void;
  setQueryParams: (
    update: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
  ) => void;
  setHeaderParams: (
    update: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
  ) => void;
  setCookieParams: (
    update: Record<string, string> | ((prev: Record<string, string>) => Record<string, string>),
  ) => void;
  setBody: (value: string) => void;
  setBodyFormData: (
    update: Record<string, unknown> | ((prev: Record<string, unknown>) => Record<string, unknown>),
  ) => void;

  // Computed values
  contentType: Accessor<string | undefined>;
  bodySchema: Accessor<Schema | null>;
  canUseFormMode: Accessor<boolean>;
  hasRequestBody: Accessor<boolean>;
  isValid: Accessor<boolean>;
  validationErrors: Accessor<string[]>;

  // Actions
  getRequestValues: () => RequestValues;
  switchToJsonMode: () => void;
  switchToFormMode: () => void;
}

interface InitialFormState {
  path: Record<string, string>;
  query: Record<string, string>;
  headers: Record<string, string>;
  cookies: Record<string, string>;
  body: string;
  bodyFormData: Record<string, unknown>;
  fromReplay: boolean;
}

/** Form state from replay values when given, otherwise from the operation's defaults. */
function getInitialFormState(op: Operation, replayValues?: RequestValues): InitialFormState {
  if (replayValues) {
    const state: InitialFormState = {
      path: replayValues.path ?? {},
      query: replayValues.query ?? {},
      headers: replayValues.headers ?? {},
      cookies: replayValues.cookies ?? {},
      body: '',
      bodyFormData: {},
      fromReplay: true,
    };
    const bodyData = replayValues.body;
    if (typeof bodyData === 'object' && bodyData !== null) {
      state.body = JSON.stringify(bodyData, null, 2);
      state.bodyFormData = bodyData as Record<string, unknown>;
    } else if (typeof bodyData === 'string') {
      state.body = bodyData;
    }
    return state;
  }

  const defaults = getDefaultValues(op);
  const state: InitialFormState = {
    path: defaults.path ?? {},
    query: defaults.query ?? {},
    headers: defaults.headers ?? {},
    cookies: defaults.cookies ?? {},
    body: '',
    bodyFormData: {},
    fromReplay: false,
  };

  const ct = getPreferredContentType(op);
  const mediaType = ct ? op.requestBody?.content[ct] : undefined;
  let exampleData: unknown = null;
  if (mediaType?.example) {
    exampleData = mediaType.example;
  } else if (mediaType?.schema) {
    exampleData = generateSchemaExample(mediaType.schema);
  }
  if (exampleData) {
    state.body = JSON.stringify(exampleData, null, 2);
    if (typeof exampleData === 'object') {
      state.bodyFormData = exampleData as Record<string, unknown>;
    }
  }
  return state;
}

export function useOperationForm(options: UseOperationFormOptions): UseOperationFormReturn {
  const { operation, initialValues, onInitialValuesConsumed } = options;

  // Seeded once per mount (the panel is keyed on the selected operation): later changes, such as
  // the replay values being cleared once consumed, must not reset what the user has typed.
  const initial = untrack(() => getInitialFormState(operation(), initialValues?.()));

  // Form state signals
  const [pathParams, setPathParams] = createSignal<Record<string, string>>(initial.path);
  const [queryParams, setQueryParams] = createSignal<Record<string, string>>(initial.query);
  const [headerParams, setHeaderParams] = createSignal<Record<string, string>>(initial.headers);
  const [cookieParams, setCookieParams] = createSignal<Record<string, string>>(initial.cookies);
  const [body, setBody] = createSignal<string>(initial.body);
  const [bodyMode, setBodyMode] = createSignal<'json' | 'form'>('form');
  const [bodyFormData, setBodyFormData] = createSignal<Record<string, unknown>>(
    initial.bodyFormData,
  );

  if (initial.fromReplay) {
    // Notifying the parent writes its state, which is not allowed during render.
    onSettled(() => onInitialValuesConsumed?.());
  }

  // Computed values
  const contentType = createMemo(() => getPreferredContentType(operation()));

  const hasRequestBody = createMemo(() => {
    const requestBody = operation().requestBody;
    return !!requestBody && Object.keys(requestBody.content).length > 0;
  });

  const bodySchema = createMemo(() => {
    const ct = contentType();
    const op = operation();
    if (!ct || !op.requestBody?.content[ct]?.schema) {
      return null;
    }
    return op.requestBody.content[ct].schema;
  });

  const canUseFormMode = createMemo(() => {
    const schema = bodySchema();
    if (!schema) {
      return false;
    }
    if (schema.properties && Object.keys(schema.properties).length > 0) {
      return true;
    }
    if (schema.type === 'object') {
      return true;
    }
    if (schema.type === 'array' && schema.items) {
      return true;
    }
    return false;
  });

  const getParameterValue = (location: string, name: string): string => {
    switch (location) {
      case 'path':
        return pathParams()[name] || '';
      case 'query':
        return queryParams()[name] || '';
      case 'header':
        return headerParams()[name] || '';
      case 'cookie':
        return cookieParams()[name] || '';
      default:
        return '';
    }
  };

  const validationErrors = createMemo(() => {
    const errors: string[] = [];
    for (const parameter of operation().parameters) {
      const result = validateParameterValue(
        getParameterValue(parameter.in, parameter.name),
        parameter.schema,
        parameter.required,
      );
      for (const error of result.errors) {
        errors.push(`${parameter.name}: ${error.message}`);
      }
    }

    if (hasRequestBody()) {
      let bodyData: unknown;
      if (bodyMode() === 'json') {
        const rawBody = body().trim();
        if (rawBody) {
          try {
            bodyData = JSON.parse(rawBody);
          } catch {
            errors.push('Request body: invalid JSON');
            return errors;
          }
        }
      } else {
        bodyData = bodyFormData();
      }

      if (operation().requestBody?.required && bodyData === undefined) {
        errors.push('Request body: this field is required');
      } else if (bodyData !== undefined && bodySchema()) {
        const result = validateSchema(bodyData, bodySchema() as Schema);
        for (const error of result.errors) {
          errors.push(`Request body${error.path}: ${error.message}`);
        }
      }
    }

    return errors;
  });

  const isValid = createMemo(() => validationErrors().length === 0);

  // Helper to get body data based on current mode
  const getBodyData = (): unknown => {
    if (bodyMode() === 'form') {
      return bodyFormData();
    }
    return parseJson(body());
  };

  // Build request values from current form state
  const getRequestValues = (): RequestValues => ({
    path: pathParams(),
    query: queryParams(),
    headers: headerParams(),
    cookies: cookieParams(),
    body: getBodyData(),
    contentType: contentType(),
  });

  // Switch to JSON mode and sync from form data
  const switchToJsonMode = () => {
    if (bodyMode() === 'form') {
      setBody(JSON.stringify(bodyFormData(), null, 2));
    }
    setBodyMode('json');
  };

  // Switch to form mode and sync from JSON
  const switchToFormMode = () => {
    if (bodyMode() === 'json') {
      const parsed = parseJson<Record<string, unknown>>(body());
      setBodyFormData(parsed ?? {});
    }
    setBodyMode('form');
  };

  return {
    // State accessors
    pathParams,
    queryParams,
    headerParams,
    cookieParams,
    body,
    bodyMode,
    bodyFormData,

    // State setters
    setPathParams,
    setQueryParams,
    setHeaderParams,
    setCookieParams,
    setBody,
    setBodyFormData,

    // Computed values
    contentType,
    bodySchema,
    canUseFormMode,
    hasRequestBody,
    isValid,
    validationErrors,

    // Actions
    getRequestValues,
    switchToJsonMode,
    switchToFormMode,
  };
}
