import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { Strategy } from 'passport-github2';
import { User } from '../../domain/user.entity';
import { OAuthLoginUseCase } from '../../application/use-cases/oauth-login.use-case';
import { mapGithubProfile, GithubOAuthProfile } from './github-profile.mapper';
import { oauthSignInFailure } from './oauth-sign-in-failure';
import { requireAccessToken } from './require-access-token';

@Injectable()
export class GithubStrategy extends PassportStrategy(Strategy, 'github') {
  constructor(
    configService: ConfigService,
    private readonly oauthLoginUseCase: OAuthLoginUseCase,
  ) {
    super({
      clientID: configService.get<string>('GITHUB_CLIENT_ID')!,
      clientSecret: configService.get<string>('GITHUB_CLIENT_SECRET')!,
      callbackURL: configService.get<string>('GITHUB_CALLBACK_URL')!,
      scope: ['user:email'],
      allRawEmails: true,
    });
    requireAccessToken(this._oauth2);
  }

  async validate(
    _accessToken: string,
    _refreshToken: string,
    profile: GithubOAuthProfile,
  ): Promise<User> {
    try {
      const { providerId, email, emailVerified, displayName } =
        mapGithubProfile(profile);

      return await this.oauthLoginUseCase.execute({
        provider: 'github',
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
