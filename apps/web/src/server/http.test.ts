/**
 * Tests for the HTTP boundary helpers.
 *
 * Small surface, but `readPaging` in particular is a denial-of-service
 * parameter if it trusts its input, and `requireUuidQuery` is the only thing
 * standing between a query string and a database lookup on every read route.
 */

import { describe, expect, it } from 'vitest';
import { ApiError, readPaging, requireUuidQuery, ServiceError } from './http.js';

const VALID = '3f2504e0-4f89-41d3-9a0c-0305e82c3301';

describe('requireUuidQuery', () => {
  it('returns a valid uuid', () => {
    expect(requireUuidQuery(new URLSearchParams(`conceptId=${VALID}`), 'conceptId')).toBe(VALID);
  });

  it('rejects a missing parameter with a 422 naming it', () => {
    try {
      requireUuidQuery(new URLSearchParams(''), 'conceptId');
      expect.unreachable('should have thrown');
    } catch (error) {
      expect(error).toBeInstanceOf(ApiError);
      expect((error as ApiError).status).toBe(422);
      expect((error as ApiError).message).toContain('conceptId');
    }
  });

  it('rejects a non-uuid rather than passing it to the database', () => {
    expect(() =>
      requireUuidQuery(new URLSearchParams("conceptId=1' OR '1'='1"), 'conceptId'),
    ).toThrow(ApiError);
  });

  it('rejects an empty value', () => {
    expect(() => requireUuidQuery(new URLSearchParams('conceptId='), 'conceptId')).toThrow(
      ApiError,
    );
  });
});

describe('readPaging', () => {
  it('applies defaults when nothing is supplied', () => {
    expect(readPaging(new URLSearchParams(''))).toEqual({ limit: 20, offset: 0 });
  });

  it('honours valid values', () => {
    expect(readPaging(new URLSearchParams('limit=50&offset=100'))).toEqual({
      limit: 50,
      offset: 100,
    });
  });

  it('caps the limit at the maximum', () => {
    // An unbounded limit is not a usability feature, it is a way to ask the
    // database for the whole table over HTTP.
    expect(readPaging(new URLSearchParams('limit=100000')).limit).toBe(100);
    expect(readPaging(new URLSearchParams('limit=100000'), 200).limit).toBe(200);
  });

  it('floors a negative or zero limit rather than passing it through', () => {
    // LIMIT 0 returns nothing and LIMIT -1 is a syntax error; both look to the
    // caller like the endpoint being broken.
    expect(readPaging(new URLSearchParams('limit=0')).limit).toBe(1);
    expect(readPaging(new URLSearchParams('limit=-5')).limit).toBe(1);
  });

  it('falls back on garbage rather than producing NaN', () => {
    expect(readPaging(new URLSearchParams('limit=abc&offset=xyz'))).toEqual({
      limit: 20,
      offset: 0,
    });
  });

  it('clamps a negative offset to zero', () => {
    expect(readPaging(new URLSearchParams('offset=-10')).offset).toBe(0);
  });
});

describe('ServiceError', () => {
  it('carries a code the transport layer can map without knowing the service', () => {
    class SomeServiceError extends ServiceError {}
    const error = new SomeServiceError('not_found', 'concept not found');

    expect(error).toBeInstanceOf(ServiceError);
    expect(error.code).toBe('not_found');
    // The name follows the subclass, so logs identify which service refused
    // without every service having to set it.
    expect(error.name).toBe('SomeServiceError');
  });
});
