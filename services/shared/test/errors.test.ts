// Tests for the shared error classes.
import { describe, expect, it } from 'vitest';
import { AppError, NotFoundError, UpstreamUnavailableError } from '../src/index.js';

describe('errors', () => {
  it('NotFoundError is a 404 not_found with a "<what> not found" message', () => {
    const e = new NotFoundError('Scenario');
    expect(e).toBeInstanceOf(AppError);
    expect([e.statusCode, e.code, e.message]).toEqual([404, 'not_found', 'Scenario not found']);
  });

  it('UpstreamUnavailableError is a 503 upstream_unavailable', () => {
    const e = new UpstreamUnavailableError('Scenarios service');
    expect(e).toBeInstanceOf(AppError);
    expect([e.statusCode, e.code]).toEqual([503, 'upstream_unavailable']);
    expect(e.message).toContain('Scenarios service');
  });
});
