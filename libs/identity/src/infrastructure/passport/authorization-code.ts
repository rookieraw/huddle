import type { Request } from 'express';

/**
 * Whether a request carries an authorization code, by the same test
 * passport-oauth2 applies before exchanging one: a code that is absent or
 * empty, in the query and in the body, makes it redirect to the provider
 * instead.
 */
export function carriesAuthorizationCode(request: Request): boolean {
  const body: unknown = request.body;

  return (
    Boolean(request.query.code) ||
    (typeof body === 'object' &&
      body !== null &&
      Boolean((body as { code?: unknown }).code))
  );
}
