import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard', () => {
  const guard = new JwtAuthGuard();

  function thrownBy(action: () => unknown): unknown {
    try {
      action();
    } catch (error) {
      return error;
    }
    throw new Error('Expected the action to throw.');
  }

  it('returns the authenticated user', () => {
    const user = { id: 'user-123', email: 'ada@example.com' };

    expect(guard.handleRequest(null, user)).toBe(user);
  });

  it('reports a failed authentication, such as a missing or expired token, as authentication required', () => {
    expect(thrownBy(() => guard.handleRequest(null, false))).toBeInstanceOf(
      AuthenticationRequiredError,
    );
  });

  it('rethrows an authentication-required error from the strategy unchanged', () => {
    const rejection = new AuthenticationRequiredError();

    expect(thrownBy(() => guard.handleRequest(rejection, false))).toBe(
      rejection,
    );
  });

  it('rethrows any other error unchanged, leaving it unclassified', () => {
    const unexpected = new Error('signing key unavailable');

    expect(thrownBy(() => guard.handleRequest(unexpected, false))).toBe(
      unexpected,
    );
  });
});
