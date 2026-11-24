import {
  Catch,
  HttpStatus,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import { EmailNotVerifiedError } from '../../application/errors/email-not-verified.error';
import { ForbiddenError } from '../../application/errors/forbidden.error';
import { InvalidCredentialsError } from '../../application/errors/invalid-credentials.error';
import { RefreshTokenInvalidError } from '../../application/errors/refresh-token-invalid.error';
import { VerificationTokenInvalidError } from '../../application/errors/verification-token-invalid.error';
import {
  bearerChallenge,
  identityErrorOutcomes,
  type IdentityErrorCode,
} from './identity-error-outcomes';

/**
 * Writes the stable application error envelope for the Identity errors that
 * have been migrated to it. Errors of any other type are not caught here and
 * keep their current framework handling.
 */
@Catch(
  EmailAlreadyRegisteredError,
  VerificationTokenInvalidError,
  InvalidCredentialsError,
  EmailNotVerifiedError,
  RefreshTokenInvalidError,
  AuthenticationRequiredError,
  ForbiddenError,
)
export class IdentityExceptionFilter implements ExceptionFilter {
  catch(exception: Error, host: ArgumentsHost): void {
    writeErrorResponse(
      host.switchToHttp().getResponse<Response>(),
      codeOf(exception),
    );
  }
}

function codeOf(exception: Error): IdentityErrorCode {
  if (exception instanceof EmailAlreadyRegisteredError) {
    return 'EMAIL_ALREADY_REGISTERED';
  }
  if (exception instanceof VerificationTokenInvalidError) {
    return 'VERIFICATION_TOKEN_INVALID';
  }
  if (exception instanceof InvalidCredentialsError) {
    return 'INVALID_CREDENTIALS';
  }
  if (exception instanceof EmailNotVerifiedError) {
    return 'EMAIL_NOT_VERIFIED';
  }
  if (exception instanceof RefreshTokenInvalidError) {
    return 'REFRESH_TOKEN_INVALID';
  }
  if (exception instanceof AuthenticationRequiredError) {
    return 'AUTHENTICATION_REQUIRED';
  }
  if (exception instanceof ForbiddenError) {
    return 'FORBIDDEN';
  }
  // Reached only if @Catch lists a type that has no code here.
  throw new Error(
    `IdentityExceptionFilter caught an error it has no code for: ${exception.name}`,
  );
}

function writeErrorResponse(response: Response, code: IdentityErrorCode): void {
  const { status, message } = identityErrorOutcomes[code];

  if (status === HttpStatus.UNAUTHORIZED) {
    response.setHeader('WWW-Authenticate', bearerChallenge);
  }
  response.status(status).json({ error: { code, message } });
}
