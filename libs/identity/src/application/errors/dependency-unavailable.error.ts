export class DependencyUnavailableError extends Error {
  constructor(options?: ErrorOptions) {
    super('A required service is temporarily unavailable.', options);
    this.name = 'DependencyUnavailableError';
  }
}
