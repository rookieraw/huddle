import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Post,
  Query,
  Req,
  UseGuards,
} from '@nestjs/common';
import type { Request } from 'express';
import { JwtService } from '@nestjs/jwt';
import {
  ApiBearerAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiOperation,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { User } from '../../domain/user.entity';
import { RegisterUserUseCase } from '../../application/use-cases/register-user.use-case';
import { LoginUserUseCase } from '../../application/use-cases/login-user.use-case';
import { VerifyEmailUseCase } from '../../application/use-cases/verify-email.use-case';
import { RefreshTokenUseCase } from '../../application/use-cases/refresh-token.use-case';
import { IssueAuthTokensUseCase } from '../../application/use-cases/issue-auth-tokens.use-case';
import { LogoutUseCase } from '../../application/use-cases/logout.use-case';
import { RegisterUserDto } from './dto/register-user.dto';
import { LoginUserDto } from './dto/login-user.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import { LogoutDto } from './dto/logout.dto';
import { AuthTokensDto } from './dto/auth-tokens.dto';
import { RegisteredUserDto } from './dto/registered-user.dto';
import { VerifiedUserDto } from './dto/verified-user.dto';
import { VerifyEmailQueryDto } from './dto/verify-email-query.dto';
import {
  ApiIdentityErrorResponses,
  DATABASE_UNAVAILABLE,
  VALIDATION_FAILURE,
} from './identity-error-responses.decorator';
import { IdentityErrorHandling } from './identity-error-handling.decorator';
import { JwtAuthGuard } from '../../infrastructure/passport/jwt-auth.guard';
import {
  GithubCallbackGuard,
  GoogleCallbackGuard,
} from '../../infrastructure/passport/oauth-callback.guard';
import {
  GithubAuthGuard,
  GoogleAuthGuard,
} from '../../infrastructure/passport/oauth-start.guard';
import { AuthenticatedUser } from '../../infrastructure/passport/jwt.strategy';

const OAUTH_START_PROVIDER_RESULT =
  'A provider result is present: an error in the query, or a code in the query or the body. A provider result belongs to the callback, so the start route neither redirects nor processes it.';

@Controller('auth')
export class IdentityController {
  constructor(
    private readonly registerUserUseCase: RegisterUserUseCase,
    private readonly loginUserUseCase: LoginUserUseCase,
    private readonly verifyEmailUseCase: VerifyEmailUseCase,
    private readonly refreshTokenUseCase: RefreshTokenUseCase,
    private readonly issueAuthTokensUseCase: IssueAuthTokensUseCase,
    private readonly logoutUseCase: LogoutUseCase,
    private readonly jwtService: JwtService,
  ) {}

  @Post('register')
  @ApiTags('Authentication')
  @ApiOperation({
    description:
      'Transitional: the response includes the verification token, which real email delivery will replace.',
  })
  @ApiCreatedResponse({
    type: RegisteredUserDto,
    description: 'The account is created and awaits email verification.',
  })
  @ApiIdentityErrorResponses({
    400: { description: VALIDATION_FAILURE, codes: ['VALIDATION_FAILED'] },
    409: {
      description: 'The email is already registered.',
      codes: ['EMAIL_ALREADY_REGISTERED'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @IdentityErrorHandling()
  async register(@Body() dto: RegisterUserDto) {
    const { user } = await this.registerUserUseCase.execute(
      dto.email,
      dto.password,
      dto.displayName,
    );
    return {
      id: user.id,
      email: user.getEmail(),
      displayName: user.getDisplayName(),
      // TODO: remove once real email delivery exists — stands in for the
      // verification link that would be sent to the user's inbox.
      verificationToken: user.getVerificationToken(),
    };
  }

  @Post('login')
  @ApiTags('Authentication')
  @ApiOkResponse({
    type: AuthTokensDto,
    description: 'The credentials are valid, and a token pair is issued.',
  })
  @ApiIdentityErrorResponses({
    400: { description: VALIDATION_FAILURE, codes: ['VALIDATION_FAILED'] },
    401: {
      description: 'The email or password is invalid.',
      codes: ['INVALID_CREDENTIALS'],
    },
    403: {
      description: 'The password is correct, but the email is not verified.',
      codes: ['EMAIL_NOT_VERIFIED'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @HttpCode(HttpStatus.OK)
  @IdentityErrorHandling()
  async login(@Body() dto: LoginUserDto) {
    const user = await this.loginUserUseCase.execute(dto.email, dto.password);
    return await this.issueAuthTokensUseCase.execute(user);
  }

  @Post('refresh')
  @ApiTags('Authentication')
  @ApiOperation({
    description:
      'Authenticated by the refresh token in the request body, not by a bearer access token. A successful refresh rotates the refresh token.',
  })
  @ApiOkResponse({
    type: AuthTokensDto,
    description:
      'The refresh token is rotated, and a new token pair is issued.',
  })
  @ApiIdentityErrorResponses({
    400: { description: VALIDATION_FAILURE, codes: ['VALIDATION_FAILED'] },
    401: {
      description:
        'The refresh token is unknown, expired, revoked or reused, or its user no longer exists.',
      codes: ['REFRESH_TOKEN_INVALID'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @HttpCode(HttpStatus.OK)
  @IdentityErrorHandling()
  async refresh(@Body() dto: RefreshTokenDto) {
    return await this.refreshTokenUseCase.execute(dto.refreshToken);
  }

  @Post('logout')
  @ApiTags('Authentication')
  @ApiBearerAuth()
  @ApiNoContentResponse({
    description:
      'The refresh token is revoked, or was already unknown. The response has no content.',
  })
  @ApiIdentityErrorResponses({
    400: { description: VALIDATION_FAILURE, codes: ['VALIDATION_FAILED'] },
    401: {
      description: 'The access token is missing or unusable.',
      codes: ['AUTHENTICATION_REQUIRED'],
    },
    403: {
      description:
        'The refresh token belongs to another user, and it is not revoked.',
      codes: ['FORBIDDEN'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @UseGuards(JwtAuthGuard)
  @HttpCode(204)
  @IdentityErrorHandling()
  async logout(@Req() req: Request, @Body() dto: LogoutDto): Promise<void> {
    const user = req.user as AuthenticatedUser;
    await this.logoutUseCase.execute(user.id, dto.refreshToken);
  }

  @Get('verify')
  @ApiTags('Authentication')
  @ApiOkResponse({
    type: VerifiedUserDto,
    description: 'The email address is verified.',
  })
  @ApiIdentityErrorResponses({
    400: {
      description:
        'The verification token is absent, empty or repeated, or it is unknown, expired or already used.',
      codes: ['VALIDATION_FAILED', 'VERIFICATION_TOKEN_INVALID'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @ApiQuery({
    name: 'token',
    required: true,
    description:
      'The verification token returned by registration. It is single-purpose and time-bounded. Treat it as a secret.',
    schema: { type: 'string' },
  })
  @HttpCode(HttpStatus.OK)
  @IdentityErrorHandling()
  async verify(@Query() query: VerifyEmailQueryDto) {
    const user = await this.verifyEmailUseCase.execute(query.token);
    return { id: user.id, email: user.getEmail(), verified: true };
  }

  @Get('oauth/google')
  @ApiTags('OAuth')
  @ApiOperation({
    description:
      'A browser redirect into the Google authorization flow, performed by the guard before the handler runs. A documentation client cannot complete it: the provider takes over from the redirect.',
  })
  @ApiResponse({
    status: 302,
    description: 'The browser is redirected to the Google authorization flow.',
    headers: {
      Location: {
        description: 'The provider authorization location for the browser.',
        schema: { type: 'string' },
      },
    },
  })
  @ApiIdentityErrorResponses({
    401: {
      description: OAUTH_START_PROVIDER_RESULT,
      codes: ['OAUTH_AUTHENTICATION_FAILED'],
    },
  })
  @UseGuards(GoogleAuthGuard)
  @IdentityErrorHandling()
  googleLogin() {
    // Guard redirects to Google's consent screen; this body never runs.
  }

  @Get('oauth/google/callback')
  @ApiTags('OAuth')
  @ApiOperation({
    description:
      'A provider callback: Google redirects the browser back here after authorization, and the response is the token pair as JSON. A documentation client cannot complete it, because the provider supplies the authorization result. The request is authenticated by the provider after it verifies the authorization, not by a bearer access token.',
  })
  @ApiOkResponse({
    type: AuthTokensDto,
    description:
      'The provider authentication is verified, and a token pair is issued.',
  })
  @ApiIdentityErrorResponses({
    401: {
      description:
        'The provider authentication failed, or the provider email cannot be safely linked.',
      codes: ['OAUTH_AUTHENTICATION_FAILED'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @UseGuards(GoogleCallbackGuard)
  @IdentityErrorHandling()
  async googleCallback(@Req() req: Request) {
    return this.issueAuthTokensUseCase.execute(req.user as User);
  }

  @Get('oauth/github')
  @ApiTags('OAuth')
  @ApiOperation({
    description:
      'A browser redirect into the GitHub authorization flow, performed by the guard before the handler runs. A documentation client cannot complete it: the provider takes over from the redirect.',
  })
  @ApiResponse({
    status: 302,
    description: 'The browser is redirected to the GitHub authorization flow.',
    headers: {
      Location: {
        description: 'The provider authorization location for the browser.',
        schema: { type: 'string' },
      },
    },
  })
  @ApiIdentityErrorResponses({
    401: {
      description: OAUTH_START_PROVIDER_RESULT,
      codes: ['OAUTH_AUTHENTICATION_FAILED'],
    },
  })
  @UseGuards(GithubAuthGuard)
  @IdentityErrorHandling()
  githubLogin() {
    // Guard redirects to GitHub's consent screen; this body never runs.
  }

  @Get('oauth/github/callback')
  @ApiTags('OAuth')
  @ApiOperation({
    description:
      'A provider callback: GitHub redirects the browser back here after authorization, and the response is the token pair as JSON. A documentation client cannot complete it, because the provider supplies the authorization result. The request is authenticated by the provider after it verifies the authorization, not by a bearer access token.',
  })
  @ApiOkResponse({
    type: AuthTokensDto,
    description:
      'The provider authentication is verified, and a token pair is issued.',
  })
  @ApiIdentityErrorResponses({
    401: {
      description:
        'The provider authentication failed, or the provider email cannot be safely linked.',
      codes: ['OAUTH_AUTHENTICATION_FAILED'],
    },
    503: {
      description: DATABASE_UNAVAILABLE,
      codes: ['DEPENDENCY_UNAVAILABLE'],
    },
  })
  @UseGuards(GithubCallbackGuard)
  @IdentityErrorHandling()
  async githubCallback(@Req() req: Request) {
    return this.issueAuthTokensUseCase.execute(req.user as User);
  }
}
