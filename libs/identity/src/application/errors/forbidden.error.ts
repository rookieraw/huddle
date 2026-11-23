export class ForbiddenError extends Error {
  constructor() {
    super('Access is not allowed.');
    this.name = 'ForbiddenError';
  }
}
