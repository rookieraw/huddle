import type { ExecutionContext } from '@nestjs/common';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProviderFailureError } from '../../application/errors/oauth-provider-failure.error';
import { GithubAuthGuard, GoogleAuthGuard } from './oauth-start.guard';

function contextWith(request: {
  query?: Record<string, unknown>;
  body?: unknown;
}): ExecutionContext {
  return {
    switchToHttp: () => ({
      getRequest: () => ({ query: {}, body: {}, ...request }),
    }),
  } as unknown as ExecutionContext;
}

function thrownBy(action: () => unknown): unknown {
  let result: unknown;

  try {
    result = action();
  } catch (error) {
    return error;
  }
  // A guard that hands the request to Passport returns its promise, which
  // rejects on this partial context; handling it keeps the failure here.
  if (result instanceof Promise) {
    void result.catch(() => undefined);
  }
  throw new Error('Expected the action to throw.');
}

// A start route begins a provider sign-in; a provider result belongs to the
// callback. It is refused before Passport runs, as a refusal rather than a
// provider-side failure: no call to the provider was made.
describe.each([
  ['Google', GoogleAuthGuard],
  ['GitHub', GithubAuthGuard],
])('%s start guard', (_provider, Guard) => {
  const guard = new Guard();

  it.each([
    ['a denied authorization', { query: { error: 'access_denied' } }],
    ['another provider error', { query: { error: 'server_error' } }],
    ['a code in the query', { query: { code: 'provider-code' } }],
    ['a code in the body', { body: { code: 'provider-code' } }],
  ])(
    'refuses a start request carrying %s, before Passport runs',
    (_result, request) => {
      const thrown = thrownBy(() => guard.canActivate(contextWith(request)));

      expect(thrown).toBeInstanceOf(OAuthAuthenticationFailedError);
      expect(thrown).not.toBeInstanceOf(OAuthProviderFailureError);
    },
  );
});
