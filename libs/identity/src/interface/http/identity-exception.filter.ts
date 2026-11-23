import {
  Catch,
  type ArgumentsHost,
  type ExceptionFilter,
} from '@nestjs/common';
import type { Response } from 'express';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import { VerificationTokenInvalidError } from '../../application/errors/verification-token-invalid.error';
import {
  identityErrorOutcomes,
  type IdentityErrorCode,
} from './identity-error-outcomes';

/**
 * Writes the stable application error envelope for the Identity errors that
 * have been migrated to it. Errors of any other type are not caught here and
 * keep their current framework handling.
 */
@Catch(EmailAlreadyRegisteredError, VerificationTokenInvalidError)
export class IdentityExceptionFilter implements ExceptionFilter {
  catch(
    exception: EmailAlreadyRegisteredError | VerificationTokenInvalidError,
    host: ArgumentsHost,
  ): void {
    writeErrorResponse(
      host.switchToHttp().getResponse<Response>(),
      exception instanceof EmailAlreadyRegisteredError
        ? 'EMAIL_ALREADY_REGISTERED'
        : 'VERIFICATION_TOKEN_INVALID',
    );
  }
}

function writeErrorResponse(response: Response, code: IdentityErrorCode): void {
  const { status, message } = identityErrorOutcomes[code];

  response.status(status).json({ error: { code, message } });
}
