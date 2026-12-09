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
 * failure, and an error is classified by `classifiedSignInError`.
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
        throw classifiedSignInError(error);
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

/**
 * What Passport hands the guard, classified by type alone: a provider
 * library's error is a provider-side failure, and everything else passes
 * through unchanged.
 */
function classifiedSignInError(error: unknown): unknown {
  return isProviderLibraryError(error)
    ? new OAuthProviderFailureError()
    : error;
}

/**
 * Any Error type except Identity's own errors, a plain Error, and the
 * built-in errors: the provider libraries report a failed call to the
 * provider with their own types. A plain Error is unexpected: the libraries
 * raise one for a profile they cannot parse, and the strategies wrap any
 * other failure of their own in one.
 */
function isProviderLibraryError(error: unknown): boolean {
  return (
    error instanceof Error &&
    !(error instanceof OAuthAuthenticationFailedError) &&
    !unexpectedErrorPrototypes.has(Object.getPrototypeOf(error) as object)
  );
}

// The prototypes of a plain Error and of JavaScript's built-in errors.
const unexpectedErrorPrototypes = new Set<object>(
  [
    Error,
    TypeError,
    SyntaxError,
    RangeError,
    ReferenceError,
    EvalError,
    URIError,
  ].map((ErrorType) => ErrorType.prototype),
);
