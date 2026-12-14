import { Injectable } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ConfigService } from '@nestjs/config';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';
import { ACCESS_TOKEN_TYPE } from '../jwt/access-token-policy';

export interface AuthenticatedUser {
  id: string;
  email: string;
}

interface JwtPayload {
  sub?: unknown;
  email?: unknown;
  tokenType?: string;
}

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(configService: ConfigService) {
    super({
      jwtFromRequest: ExtractJwt.fromAuthHeaderAsBearerToken(),
      ignoreExpiration: false,
      secretOrKey: configService.get<string>('JWT_SECRET')!,
    });
  }

  async validate(payload: JwtPayload): Promise<AuthenticatedUser> {
    if (payload.tokenType !== ACCESS_TOKEN_TYPE) {
      throw new AuthenticationRequiredError();
    }

    if (typeof payload.sub !== 'string') {
      throw new AuthenticationRequiredError();
    }

    if (typeof payload.email !== 'string') {
      throw new AuthenticationRequiredError();
    }

    return { id: payload.sub, email: payload.email };
  }
}
