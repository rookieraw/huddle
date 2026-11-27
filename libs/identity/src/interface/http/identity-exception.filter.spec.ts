import { BadRequestException, type ArgumentsHost } from '@nestjs/common';
import { IdentityExceptionFilter } from './identity-exception.filter';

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

    it("refuses a failing field that the operation's validation table does not list", () => {
      expect(() =>
        new IdentityExceptionFilter('login').catch(
          validationFailure(['displayName']),
          hostFor(recordedResponse()),
        ),
      ).toThrow(/displayName/);
    });
  });

  // Temporary until the filter catches every error: a BadRequestException
  // without the pipe's structure is not expected on Identity routes, and
  // keeps the framework's answer instead of a guessed client error.
  it('answers a BadRequestException without field names as the framework does', () => {
    const response = recordedResponse();
    const exception = new BadRequestException('Unexpected request.');

    new IdentityExceptionFilter('register').catch(exception, hostFor(response));

    expect(response.statusCode).toBe(400);
    expect(response.body).toEqual(exception.getResponse());
  });
});
