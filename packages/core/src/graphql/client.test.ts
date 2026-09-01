import { describe, expect, test } from 'bun:test';
import { buildGraphqlQuery } from './client';

describe('buildGraphqlQuery', () => {
  test('does not add a selection set to scalar fields', () => {
    expect(buildGraphqlQuery('query', 'health', {}, undefined, [])).toBe('query {\n  health\n}');
  });

  test('selects the provided object fields', () => {
    expect(buildGraphqlQuery('query', 'viewer', {}, undefined, ['id', 'name'])).toBe(
      'query {\n  viewer {\n    id\n    name\n  }\n}',
    );
  });

  test('keeps variables and scalar return fields valid', () => {
    expect(
      buildGraphqlQuery('query', 'userCount', { active: true }, { active: 'Boolean!' }, []),
    ).toBe('query($active: Boolean!) {\n  userCount(active: $active)\n}');
  });
});
