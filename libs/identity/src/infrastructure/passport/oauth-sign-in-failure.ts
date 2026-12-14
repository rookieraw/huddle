import { DependencyUnavailableError } from '../../application/errors/dependency-unavailable.error';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';

/**
 * What an OAuth strategy's sign-in fails with: Identity's OAuth
 * authentication failure and an unavailable dependency unchanged, anything
 * else wrapped in a plain Error. The callback guard reads a plain Error as
 * unexpected, so a database or programming error during sign-in is never
 * taken for a failed call to the provider.
 */
export function oauthSignInFailure(error: unknown): Error {
  if (
    error instanceof OAuthAuthenticationFailedError ||
    error instanceof DependencyUnavailableError
  ) {
    return error;
  }
  return new Error('OAuth sign-in failed unexpectedly.', { cause: error });
}
