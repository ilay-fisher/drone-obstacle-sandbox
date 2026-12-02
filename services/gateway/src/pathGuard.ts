/**
 * Request-target screening. The gateway forwards only an allowlist of routes, but a proxy must
 * also make sure no spelling of the path can reach an upstream's `/internal/*` routes.
 * Anything with dot segments, empty segments, backslashes or a bad escape is refused outright.
 */

/** Maximum number of percent-decoding passes, so double-encoded forms (`%252e`) are still caught. */
const MAX_DECODE_PASSES = 3;

/**
 * Returns true when the request target may be routed. False means answer 404 `not_found`.
 *
 * @param rawUrl `req.raw.url`: path plus optional query, exactly as the client sent it.
 */
export function isSafePath(rawUrl: string): boolean {
  const path = rawUrl.split('?', 1)[0] ?? '';
  if (!path.startsWith('/')) return false;
  let current = path;
  for (let pass = 0; pass <= MAX_DECODE_PASSES; pass++) {
    if (current.includes('\\') || current.includes('\0')) return false;
    const segments = current.split('/').slice(1);
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i] as string;
      if (s === '.' || s === '..') return false;
      // An empty segment is only legal as the very last one (trailing slash).
      if (s === '' && i < segments.length - 1) return false;
    }
    if (segments[0]?.toLowerCase() === 'internal') return false;
    let next: string;
    try {
      next = decodeURIComponent(current);
    } catch {
      return false;
    }
    if (next === current) return true;
    current = next;
  }
  // Still changing after several passes: treat as hostile.
  return false;
}
