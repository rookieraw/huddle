export class InvalidCredentialsError extends Error {
  constructor() {
    super('Email or password is invalid.');
    this.name = 'InvalidCredentialsError';
  }
}
