/**
 * Shared HTTP plumbing for /api/v1.
 *
 * Every route goes through `handle`, which guarantees four things that are easy
 * to forget one route at a time: Zod validation at the boundary, a request id on
 * every response, errors that never leak internals, and — most importantly — the
 * answer-leak scan on every outbound payload.
 */

import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { AnswerLeakError, assertNoAnswerLeak, type ErrorCode } from '@diveredu/contracts';
import { SessionError } from './services/session-service.js';
import { ProgramNotFoundError } from './services/curriculum-service.js';

export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly status: number,
    readonly details?: readonly { path: string; message: string }[],
  ) {
    super(message);
    this.name = 'ApiError';
  }

  static unauthenticated(): ApiError {
    return new ApiError('unauthenticated', 'authentication required', 401);
  }
  static forbidden(message = 'not permitted'): ApiError {
    return new ApiError('forbidden', message, 403);
  }
  static notFound(message = 'not found'): ApiError {
    return new ApiError('not_found', message, 404);
  }
}

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  validation_failed: 422,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  conflict: 409,
  rate_limited: 429,
  session_closed: 409,
  item_not_in_session: 422,
  already_answered: 409,
  hint_out_of_order: 422,
  credential_not_eligible: 422,
  integrity_review_required: 403,
  internal_error: 500,
};

export interface HandlerContext {
  readonly requestId: string;
  readonly userId: string;
  /** Parsed query string. */
  readonly query: URLSearchParams;
}

type RouteHandler = (request: Request) => Promise<NextResponse>;

/**
 * Read a required UUID from the query string.
 *
 * Every route in /api/v1 is a static segment: resource identifiers travel in the
 * query string on reads and in the body on writes, never in the path. That is a
 * deliberate constraint rather than a stylistic one — Next's generated route
 * types make a shared handler wrapper and dynamic segments awkward to combine,
 * and the alternative was per-route type parameters threaded through every
 * signature to buy nothing a caller can observe.
 */
export function requireUuidQuery(query: URLSearchParams, name: string): string {
  const value = query.get(name);
  if (!value) {
    throw new ApiError('validation_failed', `query parameter '${name}' is required`, 422);
  }
  if (!UUID_PATTERN.test(value)) {
    throw new ApiError('validation_failed', `query parameter '${name}' must be a UUID`, 422);
  }
  return value;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Bounded page size. An unbounded `limit` is a denial-of-service parameter. */
export function readPaging(
  query: URLSearchParams,
  maxLimit = 100,
): {
  limit: number;
  offset: number;
} {
  const limit = clampInt(query.get('limit'), 20, 1, maxLimit);
  const offset = clampInt(query.get('offset'), 0, 0, 100_000);
  return { limit, offset };
}

function clampInt(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return fallback;
  return Math.min(Math.max(parsed, min), max);
}

/**
 * Wrap a route handler.
 *
 * `assertNoAnswerLeak` runs on every success payload. It costs a tree walk per
 * response and it is worth it: an item bank whose answers have leaked is
 * worthless, and the leak would arrive through a route nobody was watching.
 */
export function handle<S extends z.ZodTypeAny, TResult>(
  // Generic over the schema rather than over a body type, so the handler
  // receives z.output<S> — the shape AFTER defaults and transforms are applied.
  // Inferring from the input side would leave every field with a `.default()`
  // typed as possibly undefined, and every route would need a redundant
  // non-null assertion that could hide a genuine gap.
  schema: S | null,
  handler: (body: z.output<S>, ctx: HandlerContext) => Promise<TResult>,
): RouteHandler {
  return async (request: Request): Promise<NextResponse> => {
    const requestId = randomUUID();

    try {
      const userId = await authenticate(request);
      const query = new URL(request.url).searchParams;

      let body = undefined as z.output<S>;
      if (schema) {
        const raw: unknown = await request.json().catch(() => {
          throw new ApiError('validation_failed', 'request body is not valid JSON', 422);
        });
        const parsed = schema.safeParse(raw);
        if (!parsed.success) {
          throw new ApiError(
            'validation_failed',
            'request body failed validation',
            422,
            parsed.error.issues.map((i) => ({
              path: i.path.join('.') || '(root)',
              message: i.message,
            })),
          );
        }
        body = parsed.data;
      }

      const result = await handler(body, { requestId, userId, query });

      // ⚠️ Last line of defence before serialisation.
      assertNoAnswerLeak(result);

      return NextResponse.json(result, {
        status: 200,
        headers: { 'X-Request-Id': requestId },
      });
    } catch (error) {
      return errorResponse(error, requestId);
    }
  };
}

/**
 * A route with no request body — GET, or a POST whose whole input is in the
 * path. Same pipeline as `handle`: same auth, same request id, same answer-leak
 * scan on the way out. Reads leak answer keys just as effectively as writes do.
 */
export function read<TResult>(handler: (ctx: HandlerContext) => Promise<TResult>): RouteHandler {
  return handle<z.ZodTypeAny, TResult>(null, (_body, ctx) => handler(ctx));
}

/**
 * Base class for service-layer errors.
 *
 * Services throw these instead of reaching for HTTP status codes, which keeps
 * them independent of the transport. One branch in `errorResponse` then covers
 * every service, present and future — the alternative is an `instanceof` per
 * service, and the failure mode of forgetting one is a 500 on what should have
 * been a 404.
 */
export class ServiceError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
  ) {
    super(message);
    this.name = new.target.name;
  }
}

function errorResponse(error: unknown, requestId: string): NextResponse {
  // An answer leak is never surfaced to the caller and is always loud in logs.
  // If it ever happens in production it is an incident, not a bad request.
  if (error instanceof AnswerLeakError) {
    console.error('[SECURITY] answer key nearly leaked', { requestId, path: error.path });
    return jsonError('internal_error', 'internal error', 500, requestId);
  }

  if (error instanceof ApiError) {
    return jsonError(error.code, error.message, error.status, requestId, error.details);
  }

  if (error instanceof ServiceError) {
    return jsonError(error.code, error.message, STATUS_BY_CODE[error.code] ?? 400, requestId);
  }

  if (error instanceof SessionError) {
    const code = error.code as ErrorCode;
    return jsonError(code, error.message, STATUS_BY_CODE[code] ?? 400, requestId);
  }

  if (error instanceof ProgramNotFoundError) {
    return jsonError('not_found', error.message, 404, requestId);
  }

  console.error('[api] unhandled error', { requestId, error });
  return jsonError('internal_error', 'internal error', 500, requestId);
}

function jsonError(
  code: ErrorCode,
  message: string,
  status: number,
  requestId: string,
  details?: readonly { path: string; message: string }[],
): NextResponse {
  return NextResponse.json(
    { error: { code, message, requestId, ...(details ? { details } : {}) } },
    { status, headers: { 'X-Request-Id': requestId } },
  );
}

/**
 * Resolve the acting learner.
 *
 * Placeholder for the real session/JWT check. It is deliberately a hard failure
 * rather than a permissive default: a mistake here silently exposes one
 * learner's evidence ledger to another, and defaulting to "anonymous" would make
 * that failure quiet.
 */
async function authenticate(request: Request): Promise<string> {
  const header = request.headers.get('authorization');
  if (!header?.startsWith('Bearer ')) throw ApiError.unauthenticated();

  const token = header.slice('Bearer '.length).trim();
  if (token.length === 0) throw ApiError.unauthenticated();

  const userId = await resolveToken(token);
  if (!userId) throw ApiError.unauthenticated();
  return userId;
}

async function resolveToken(token: string): Promise<string | null> {
  // TODO: verify a signed session token. Until that lands, only the explicit
  // development escape hatch works, and it is inert unless the environment
  // variable is set — so a production deploy without auth configured fails
  // closed rather than open.
  const devUser = process.env['DEV_AUTH_USER_ID'];
  if (devUser && token === process.env['DEV_AUTH_TOKEN']) {
    return devUser;
  }
  return null;
}
