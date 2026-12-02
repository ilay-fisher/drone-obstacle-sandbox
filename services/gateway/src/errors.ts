/**
 * Error type and error-body helpers for the gateway. Every error leaves in the public
 * `{ error: { code, message } }` format (CONTRACTS.md section 4).
 */

/** An error whose status code, machine code and message are safe to show to API clients. */
export class AppError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** The JSON body for an error. */
export function errorBody(code: string, message: string): { error: { code: string; message: string } } {
  return { error: { code, message } };
}

/** The 404 used for unknown routes and every blocked path. */
export const NOT_FOUND = errorBody('not_found', 'Route not found');

/** Connection refused, DNS failure or timeout talking to a service. */
export const UPSTREAM_UNAVAILABLE = errorBody('upstream_unavailable', 'Upstream service unavailable');

/** A service answered with something that is not a valid HTTP response. */
export const BAD_GATEWAY = errorBody('bad_gateway', 'Invalid response from upstream service');

const UNREACHABLE_CODES = new Set([
  'ECONNREFUSED',
  'ECONNRESET',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'ETIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
  'UND_ERR_SOCKET',
  'FST_REPLY_FROM_TIMEOUT',
  'FST_REPLY_FROM_GATEWAY_TIMEOUT',
  'FST_REPLY_FROM_HTTP_REQUEST_TIMEOUT',
  'FST_REPLY_FROM_SERVICE_UNAVAILABLE',
  'TimeoutError',
  'AbortError',
]);

/** Walks an error and its causes (AggregateError members included) collecting codes and names. */
function errorCodes(err: unknown, seen = new Set<unknown>()): string[] {
  if (!err || typeof err !== 'object' || seen.has(err)) return [];
  seen.add(err);
  const e = err as { code?: unknown; name?: unknown; cause?: unknown; errors?: unknown };
  const own = [e.code, e.name].filter((v): v is string => typeof v === 'string');
  const nested = Array.isArray(e.errors) ? e.errors.flatMap((x) => errorCodes(x, seen)) : [];
  return [...own, ...errorCodes(e.cause, seen), ...nested];
}

/**
 * Classifies a failed upstream call: unreachable or too slow means 503 `upstream_unavailable`;
 * anything else (unparsable response, protocol violation) means 502 `bad_gateway`.
 */
export function classifyUpstreamError(err: unknown): { statusCode: 503 | 502; body: typeof UPSTREAM_UNAVAILABLE } {
  const unreachable = errorCodes(err).some((c) => UNREACHABLE_CODES.has(c));
  return unreachable ? { statusCode: 503, body: UPSTREAM_UNAVAILABLE } : { statusCode: 502, body: BAD_GATEWAY };
}
