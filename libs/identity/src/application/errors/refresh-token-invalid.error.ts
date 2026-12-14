export class RefreshTokenInvalidError extends Error {
  constructor() {
    super('Refresh token is invalid or expired.');
    this.name = 'RefreshTokenInvalidError';
  }
}
