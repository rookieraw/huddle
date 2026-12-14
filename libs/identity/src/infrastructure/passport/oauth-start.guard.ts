import {
  Injectable,
  type CanActivate,
  type ExecutionContext,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import type { Request } from 'express';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import type { OAuthProviderName } from '../../domain/user.entity';
import { carriesAuthorizationCode } from './authorization-code';

@Injectable()
export class GoogleAuthGuard extends oauthStartGuard('google') {}

@Injectable()
export class GithubAuthGuard extends oauthStartGuard('github') {}

/**
 * The guard of a provider's OAuth start route. A start route only begins a
 * provider sign-in, so a provider result (an error, or an authorization
 * code) is refused before Passport runs: Passport would otherwise process it
 * like a callback. It is a refusal, not a provider-side failure, because no
 * call to the provider is made.
 */
function oauthStartGuard(provider: OAuthProviderName) {
  return class OAuthStartGuard extends AuthGuard(provider) {
    // Annotated with Nest's own type: the inferred one names rxjs, which
    // Identity does not depend on directly.
    override canActivate(
      context: ExecutionContext,
    ): ReturnType<CanActivate['canActivate']> {
      const request = context.switchToHttp().getRequest<Request>();

      if (
        request.query.error !== undefined ||
        carriesAuthorizationCode(request)
      ) {
        throw new OAuthAuthenticationFailedError();
      }
      return super.canActivate(context);
    }
  };
}
