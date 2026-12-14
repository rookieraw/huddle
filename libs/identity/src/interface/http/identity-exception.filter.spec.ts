import {
  BadRequestException,
  Logger,
  type ArgumentsHost,
} from '@nestjs/common';
import { AuthenticationRequiredError } from '../../application/errors/authentication-required.error';
import { DependencyUnavailableError } from '../../application/errors/dependency-unavailable.error';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import { EmailNotVerifiedError } from '../../application/errors/email-not-verified.error';
import { ForbiddenError } from '../../application/errors/forbidden.error';
import { InvalidCredentialsError } from '../../application/errors/invalid-credentials.error';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProviderFailureError } from '../../application/errors/oauth-provider-failure.error';
import { RefreshTokenInvalidError } from '../../application/errors/refresh-token-invalid.error';
import { VerificationTokenInvalidError } from '../../application/errors/verification-token-invalid.error';
import { IdentityExceptionFilter } from './identity-exception.filter';
import type { IdentityOperation } from './identity-operation';

const internalError = {
  error: { code: 'INTERNAL_ERROR', message: 'An unexpected error occurred.' },
};

type RecordedResponse = {
  statusCode?: number;
  body?: unknown;
  headers: Record<string, string>;
  status(code: number): RecordedResponse;
  json(body: unknown): void;
  setHeader(name: string, value: string): void;
};

function recordedResponse(): RecordedResponse {
  const response: RecordedResponse = {
    headers: {},
    status(code) {
      response.statusCode = code;
      return response;
    },
    json(body) {
      response.body = body;
    },
    setHeader(name, value) {
      response.headers[name] = value;
    },
  };
  return response;
}

function hostFor(response: RecordedResponse): ArgumentsHost {
  return {
    switchToHttp: () => ({ getResponse: () => response }),
  } as unknown as ArgumentsHost;
}

// The shape the API Gateway validation pipe reports. Identity recognizes it
// by structure, because it cannot import the gateway's exception class.
function validationFailure(fields: string[]): BadRequestException {
  return new BadRequestException({ statusCode: 400, fields });
}

describe('IdentityExceptionFilter', () => {
  describe('validation failures', () => {
    it("answers VALIDATION_FAILED with the operation's details in its validation table order", () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('register').catch(
        validationFailure(['displayName', 'email']),
        hostFor(response),
      );

      expect(response.statusCode).toBe(400);
      expect(response.body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed.',
          details: [
            { field: 'email', message: 'email must be a valid email address.' },
            {
              field: 'displayName',
              message:
                'displayName must have 1 to 50 characters after trimming.',
            },
          ],
        },
      });
    });

    it('reports each field once', () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('refresh').catch(
        validationFailure(['refreshToken', 'refreshToken']),
        hostFor(response),
      );

      expect(response.body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed.',
          details: [
            {
              field: 'refreshToken',
              message: 'refreshToken must be a string.',
            },
          ],
        },
      });
    });

    it("uses the operation's own detail message for a field", () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('login').catch(
        validationFailure(['password']),
        hostFor(response),
      );

      expect(response.body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed.',
          details: [
            { field: 'password', message: 'password must be a string.' },
          ],
        },
      });
    });

    // Reached only if a request DTO declares a field its table does not list.
    it("answers a failing field that the operation's validation table does not list with INTERNAL_ERROR", () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('login').catch(
        validationFailure(['displayName']),
        hostFor(response),
      );

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual(internalError);
    });
  });

  // One entry per logged outcome: the code, the operation and the type
  // names, at the level the outcome calls for.
  describe('logging of classified outcomes', () => {
    let loggedInfo: jest.SpyInstance;
    let loggedWarning: jest.SpyInstance;
    let loggedError: jest.SpyInstance;

    beforeEach(() => {
      loggedInfo = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      loggedWarning = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
      loggedError = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      jest.restoreAllMocks();
    });

    it.each<[IdentityOperation, Error, string]>([
      [
        'logout',
        new AuthenticationRequiredError(),
        'AUTHENTICATION_REQUIRED in logout: AuthenticationRequiredError',
      ],
      [
        'login',
        new InvalidCredentialsError(),
        'INVALID_CREDENTIALS in login: InvalidCredentialsError',
      ],
      [
        'login',
        new EmailNotVerifiedError(),
        'EMAIL_NOT_VERIFIED in login: EmailNotVerifiedError',
      ],
      [
        'refresh',
        new RefreshTokenInvalidError(),
        'REFRESH_TOKEN_INVALID in refresh: RefreshTokenInvalidError',
      ],
      ['logout', new ForbiddenError(), 'FORBIDDEN in logout: ForbiddenError'],
      [
        'githubCallback',
        new OAuthAuthenticationFailedError(),
        'OAUTH_AUTHENTICATION_FAILED in githubCallback: OAuthAuthenticationFailedError',
      ],
    ])('logs a refusal in %s at info: %p', (operation, refusal, entry) => {
      new IdentityExceptionFilter(operation).catch(
        refusal,
        hostFor(recordedResponse()),
      );

      expect(loggedInfo.mock.calls).toEqual([[entry]]);
      expect(loggedWarning).not.toHaveBeenCalled();
      expect(loggedError).not.toHaveBeenCalled();
    });

    it('logs a provider-side failure at warn', () => {
      new IdentityExceptionFilter('googleCallback').catch(
        new OAuthProviderFailureError(),
        hostFor(recordedResponse()),
      );

      expect(loggedWarning.mock.calls).toEqual([
        [
          'OAUTH_AUTHENTICATION_FAILED in googleCallback: OAuthProviderFailureError',
        ],
      ]);
      expect(loggedInfo).not.toHaveBeenCalled();
      expect(loggedError).not.toHaveBeenCalled();
    });

    // A guard rather than RED evidence: other client errors are not logged
    // today either.
    it.each<[IdentityOperation, Error]>([
      ['register', validationFailure(['email'])],
      ['register', new EmailAlreadyRegisteredError()],
      ['verify', new VerificationTokenInvalidError()],
    ])('does not log another client error in %s: %p', (operation, error) => {
      new IdentityExceptionFilter(operation).catch(
        error,
        hostFor(recordedResponse()),
      );

      expect(loggedInfo).not.toHaveBeenCalled();
      expect(loggedWarning).not.toHaveBeenCalled();
      expect(loggedError).not.toHaveBeenCalled();
    });
  });

  describe('an unavailable dependency', () => {
    let loggedError: jest.SpyInstance;

    beforeEach(() => {
      loggedError = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      loggedError.mockRestore();
    });

    it('answers DEPENDENCY_UNAVAILABLE with 503 and no challenge', () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('register').catch(
        new DependencyUnavailableError(),
        hostFor(response),
      );

      expect(response.statusCode).toBe(503);
      expect(response.body).toEqual({
        error: {
          code: 'DEPENDENCY_UNAVAILABLE',
          message: 'A required service is temporarily unavailable.',
        },
      });
      expect(response.headers).toEqual({});
    });

    it('logs it at error with the code, the operation, and the type names along its cause chain', () => {
      class DatabaseError extends Error {}

      new IdentityExceptionFilter('refresh').catch(
        new DependencyUnavailableError({
          cause: new DatabaseError("Can't reach database server."),
        }),
        hostFor(recordedResponse()),
      );

      expect(loggedError.mock.calls).toEqual([
        [
          'DEPENDENCY_UNAVAILABLE in refresh: DependencyUnavailableError <- DatabaseError',
        ],
      ]);
    });
  });

  describe('unexpected failures', () => {
    let loggedError: jest.SpyInstance;

    beforeEach(() => {
      loggedError = jest
        .spyOn(Logger.prototype, 'error')
        .mockImplementation(() => undefined);
    });

    afterEach(() => {
      loggedError.mockRestore();
    });

    it('answers an error of an unclassified type with INTERNAL_ERROR and no challenge', () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('register').catch(
        new TypeError('Cannot read properties of undefined'),
        hostFor(response),
      );

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual(internalError);
      expect(response.headers).toEqual({});
    });

    // The pipe always reports field names, so another BadRequestException
    // is not a client error Identity can name.
    it('answers a BadRequestException without field names with INTERNAL_ERROR', () => {
      const response = recordedResponse();

      new IdentityExceptionFilter('register').catch(
        new BadRequestException('Unexpected request.'),
        hostFor(response),
      );

      expect(response.statusCode).toBe(500);
      expect(response.body).toEqual(internalError);
    });

    it('logs it at error with the code, the operation, and the type names along its cause chain, but no message', () => {
      class DatabaseFailure extends Error {}
      const failure = new Error('OAuth sign-in failed unexpectedly.', {
        cause: new DatabaseFailure('Connection to db.internal lost.'),
      });

      new IdentityExceptionFilter('googleCallback').catch(
        failure,
        hostFor(recordedResponse()),
      );

      expect(loggedError.mock.calls).toEqual([
        ['INTERNAL_ERROR in googleCallback: Error <- DatabaseFailure'],
      ]);
    });

    it('names each type of a looping cause chain once, and skips a cause that is not an error', () => {
      const looping = new Error('First.');
      looping.cause = new RangeError('Second.', { cause: looping });
      const withText = new TypeError('Failed.', { cause: 'database text' });

      new IdentityExceptionFilter('login').catch(
        looping,
        hostFor(recordedResponse()),
      );
      new IdentityExceptionFilter('login').catch(
        withText,
        hostFor(recordedResponse()),
      );

      expect(loggedError.mock.calls).toEqual([
        ['INTERNAL_ERROR in login: Error <- RangeError'],
        ['INTERNAL_ERROR in login: TypeError'],
      ]);
    });
  });
});
