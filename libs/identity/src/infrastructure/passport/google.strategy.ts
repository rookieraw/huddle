import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { Strategy, Profile } from 'passport-google-oauth20';
import { User } from '../../domain/user.entity';
import { OAuthLoginUseCase } from '../../application/use-cases/oauth-login.use-case';
import { mapGoogleProfile } from './google-profile.mapper';
import { oauthSignInFailure } from './oauth-sign-in-failure';
import { requireAccessToken } from './require-access-token';

@Injectable()
export class GoogleStrategy extends PassportStrategy(Strategy, 'google') {
  constructor(
    configService: ConfigService,
    private readonly oauthLoginUseCase: OAuthLoginUseCase,
  ) {
    super({
      clientID: configService.get<string>('GOOGLE_CLIENT_ID')!,
      clientSecret: configService.get<string>('GOOGLE_CLIENT_SECRET')!,
      callbackURL: configService.get<string>('GOOGLE_CALLBACK_URL')!,
      scope: ['email', 'profile'],
    });
    requireAccessToken(this._oauth2);
  }

  async validate(
    _accessToken: string,
    _refreshToken: string,
    profile: Profile,
  ): Promise<User> {
    try {
      const { providerId, email, emailVerified, displayName } =
        mapGoogleProfile(profile);

      return await this.oauthLoginUseCase.execute({
        provider: 'google',
        providerId,
        email,
        emailVerifiedByProvider: emailVerified,
        displayName,
      });
    } catch (error) {
      throw oauthSignInFailure(error);
    }
  }
}
