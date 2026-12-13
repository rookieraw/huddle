import type { ExecutionContext } from '@nestjs/common';
import { DependencyUnavailableError } from '../../application/errors/dependency-unavailable.error';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProviderFailureError } from '../../application/errors/oauth-provider-failure.error';
import {
  GithubCallbackGuard,
  GoogleCallbackGuard,
} from './oauth-callback.guard';

function contextWithQuery(query: Record<string, unknown>): ExecutionContext {
  return {
    switchToHttp: () => ({ getRequest: () => ({ query, body: {} }) }),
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

describe.each([
  ['Google', GoogleCallbackGuard],
  ['GitHub', GithubCallbackGuard],
])('%s callback guard', (_provider, Guard) => {
  const guard = new Guard();

  it('refuses a callback where the user denied access, before Passport runs', () => {
    const thrown = thrownBy(() =>
      guard.canActivate(contextWithQuery({ error: 'access_denied' })),
    );

    expect(thrown).toBeInstanceOf(OAuthAuthenticationFailedError);
    expect(thrown).not.toBeInstanceOf(OAuthProviderFailureError);
  });

  it('refuses a callback with any other provider error as a provider-side failure, before Passport runs', () => {
    expect(
      thrownBy(() =>
        guard.canActivate(contextWithQuery({ error: 'invalid_scope' })),
      ),
    ).toBeInstanceOf(OAuthProviderFailureError);
  });

  it('refuses a callback without a provider result, before Passport runs', () => {
    const thrown = thrownBy(() => guard.canActivate(contextWithQuery({})));

    expect(thrown).toBeInstanceOf(OAuthAuthenticationFailedError);
    expect(thrown).not.toBeInstanceOf(OAuthProviderFailureError);
  });

  it('reports a failed Passport authentication as an OAuth authentication failure', () => {
    expect(thrownBy(() => guard.handleRequest(null, false))).toBeInstanceOf(
      OAuthAuthenticationFailedError,
    );
  });

  it('rethrows an error from the strategy unchanged', () => {
    const refusal = new OAuthAuthenticationFailedError();

    expect(thrownBy(() => guard.handleRequest(refusal, false))).toBe(refusal);
  });

  it('rethrows an unavailable dependency unchanged, not as a provider-side failure', () => {
    const outage = new DependencyUnavailableError();

    expect(thrownBy(() => guard.handleRequest(outage, false))).toBe(outage);
  });

  it('reports an error type of a provider library as a provider-side failure', () => {
    class ProviderLibraryError extends Error {}

    expect(
      thrownBy(() =>
        guard.handleRequest(
          new ProviderLibraryError('Failed to fetch user profile'),
          false,
        ),
      ),
    ).toBeInstanceOf(OAuthProviderFailureError);
  });

  it.each([
    Error,
    TypeError,
    SyntaxError,
    RangeError,
    ReferenceError,
    EvalError,
    URIError,
  ])('rethrows a %p unchanged as an unexpected failure', (ErrorType) => {
    const failure = new ErrorType('Failed to parse user profile');

    expect(thrownBy(() => guard.handleRequest(failure, false))).toBe(failure);
  });

  it('returns the signed-in user', () => {
    const user = { id: 'user-123' };

    expect(guard.handleRequest(null, user)).toBe(user);
  });
});
