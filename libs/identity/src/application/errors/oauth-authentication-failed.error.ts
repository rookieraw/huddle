export class OAuthAuthenticationFailedError extends Error {
  constructor() {
    super('Provider authentication failed.');
    this.name = 'OAuthAuthenticationFailedError';
  }
}
