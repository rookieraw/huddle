import { OAuthAuthenticationFailedError } from './oauth-authentication-failed.error';

/**
 * An OAuth authentication failure on the provider's side rather than the
 * user's: a provider error other than a denied authorization, or a failed
 * call to the provider. It answers like any OAuth authentication failure; the
 * type tells it apart for logging.
 */
export class OAuthProviderFailureError extends OAuthAuthenticationFailedError {
  constructor() {
    super();
    this.name = 'OAuthProviderFailureError';
  }
}
