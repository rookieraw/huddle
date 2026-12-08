import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProviderFailureError } from '../../application/errors/oauth-provider-failure.error';
import type { OAuthProviderName } from '../../domain/user.entity';

@Injectable()
export class GoogleCallbackGuard extends oauthCallbackGuard('google') {}

@Injectable()
export class GithubCallbackGuard extends oauthCallbackGuard('github') {}

/**
 * The guard of a provider's OAuth callback. A provider error ends the
 * callback before Passport runs: a denied authorization is the user's
 * choice, any other error a provider-side failure. A callback without an
 * authorization code also ends there, so Passport never redirects it to the
 * provider. A failed Passport authentication is an OAuth authentication
 * failure, and an error passes through unchanged.
 */
function oauthCallbackGuard(provider: OAuthProviderName) {
  return class OAuthCallbackGuard extends AuthGuard(provider) {
    // Annotated with Nest's own type: the inferred one names rxjs, which
    // Identity does not depend on directly.
    override canActivate(
      context: ExecutionContext,
    ): ReturnType<CanActivate['canActivate']> {
      const request = context.switchToHttp().getRequest<Request>();

      if (request.query.error !== undefined) {
        throw request.query.error === 'access_denied'
          ? new OAuthAuthenticationFailedError()
          : new OAuthProviderFailureError();
      }
      if (!carriesAuthorizationCode(request)) {
        throw new OAuthAuthenticationFailedError();
      }
      return super.canActivate(context);
    }

    override handleRequest<TUser>(error: unknown, user: TUser | false): TUser {
      if (error) {
        throw error;
      }
      if (!user) {
        throw new OAuthAuthenticationFailedError();
      }
      return user;
    }
  };
}

// The same test passport-oauth2 applies before exchanging a code: a code
// that is absent or empty, in the query and in the body, makes it redirect.
function carriesAuthorizationCode(request: Request): boolean {
  const body: unknown = request.body;

  return (
    Boolean(request.query.code) ||
    (typeof body === 'object' &&
      body !== null &&
      Boolean((body as { code?: unknown }).code))
  );
}
