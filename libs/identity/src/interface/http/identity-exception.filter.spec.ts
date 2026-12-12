import {
  BadRequestException,
  Logger,
  type ArgumentsHost,
} from '@nestjs/common';
import { IdentityExceptionFilter } from './identity-exception.filter';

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
