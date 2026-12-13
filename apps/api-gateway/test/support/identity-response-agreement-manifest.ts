// The Identity responses each response-agreement spec file arranges, and the
// documented responses no file can arrange. Each file checks that its
// scenarios arrange exactly its declared responses; the healthy file also
// checks that, together, the files and the exceptions cover every documented
// Identity response.

/** openapi-identity-response-agreement.e2e-spec.ts: one healthy application. */
export const healthyAgreementResponses = [
  'post /auth/register 201',
  'post /auth/register 400',
  'post /auth/register 409',
  'get /auth/verify 200',
  'get /auth/verify 400',
  'post /auth/login 200',
  'post /auth/login 400',
  'post /auth/login 401',
  'post /auth/login 403',
  'post /auth/refresh 200',
  'post /auth/refresh 400',
  'post /auth/refresh 401',
  'post /auth/logout 204',
  'post /auth/logout 400',
  'post /auth/logout 401',
  'post /auth/logout 403',
  'get /auth/oauth/google 302',
  'get /auth/oauth/google 401',
  'get /auth/oauth/google/callback 401',
  'get /auth/oauth/google/callback 500',
  'get /auth/oauth/github 302',
  'get /auth/oauth/github 401',
  'get /auth/oauth/github/callback 401',
  'get /auth/oauth/github/callback 500',
  'get /users/me 200',
  'get /users/me 401',
];

/**
 * openapi-identity-response-agreement-failing-database.e2e-spec.ts: an
 * application whose database cannot be reached, and one whose database has
 * no Identity tables. Sends no OAuth request.
 */
export const failingDatabaseAgreementResponses = [
  'post /auth/register 500',
  'post /auth/register 503',
  'get /auth/verify 500',
  'get /auth/verify 503',
  'post /auth/login 500',
  'post /auth/login 503',
  'post /auth/refresh 500',
  'post /auth/refresh 503',
  'post /auth/logout 500',
  'post /auth/logout 503',
];

/**
 * openapi-identity-response-agreement-oauth-unreachable-database.e2e-spec.ts:
 * one application whose database cannot be reached, signing in through the
 * controlled provider.
 */
export const oauthUnreachableDatabaseAgreementResponses = [
  'get /auth/oauth/google/callback 503',
  'get /auth/oauth/github/callback 503',
];

/**
 * Documented responses no file arranges, each with the reason. They are
 * covered by reference identity instead.
 */
export const notArrangeableResponses: Record<string, string> = {
  'get /auth/oauth/google/callback 200':
    'Needs a provider login; uses the AuthTokensDto that the login and refresh scenarios prove.',
  'get /auth/oauth/github/callback 200':
    'Needs a provider login; uses the AuthTokensDto that the login and refresh scenarios prove.',
  'get /auth/oauth/google 500':
    'Touches no database, and the provider is not called before the redirect, so no failure can be arranged without access to Identity internals; uses the error schema that the other 500 scenarios prove.',
  'get /auth/oauth/github 500':
    'Touches no database, and the provider is not called before the redirect, so no failure can be arranged without access to Identity internals; uses the error schema that the other 500 scenarios prove.',
  'get /users/me 500':
    'Touches no database or provider, so no failure can be arranged without access to Identity internals; uses the error schema that the other 500 scenarios prove.',
};
