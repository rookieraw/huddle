export class VerificationTokenInvalidError extends Error {
  constructor() {
    super('Verification token is invalid or expired.');
    this.name = 'VerificationTokenInvalidError';
  }
}
