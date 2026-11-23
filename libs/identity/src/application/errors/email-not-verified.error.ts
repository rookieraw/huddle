export class EmailNotVerifiedError extends Error {
  constructor() {
    super('Email address is not verified.');
    this.name = 'EmailNotVerifiedError';
  }
}
