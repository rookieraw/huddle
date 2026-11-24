import { Injectable } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  /**
   * Passport reports a failed authentication (a missing, malformed, badly
   * signed or expired token) as no user and no error, which becomes
   * authentication required. An error, including the strategy's own
   * authentication-required error, passes through unchanged.
   */
  override handleRequest<TUser>(error: unknown, user: TUser | false): TUser {
    if (error) {
      throw error;
    }
    if (!user) {
      throw new AuthenticationRequiredError();
    }
    return user;
  }
}
