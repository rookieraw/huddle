import { CHAT_PRISMA_CLIENT } from '@huddle/chat';
import {
  AUTHENTICATION_API,
  DIRECTORY_API,
  PROFILE_QUERY_API,
} from '@huddle/identity';
import { ForbiddenException, Logger } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { AppService } from '../src/app.service';
import { ApiValidationPipe } from '../src/interface/http/api-validation.pipe';
import { applyPlaceholderIdentityEnvironment } from './support/placeholder-identity-environment';

// Requests that no Context error handling answers: those rejected before
// routing (unknown method and path, unreadable bodies, undecodable path
// parameters), and failures on GET /, the one route without Context error
// handling. The application is built from AppModule, as main.ts builds it, so
// the real Express and Nest composition answers every request.
describe('Requests rejected before routing (e2e)', () => {
  let app: NestExpressApplication;
  let restoreEnvironment: () => void;
  let errorLog: jest.SpyInstance;
  let warnLog: jest.SpyInstance;
  let infoLog: jest.SpyInstance;

  const getHello = jest.fn<string, []>();
  const api = () => request(app.getHttpServer());

  // Each Error entry with the context of the Logger that wrote it.
  const errorEntries = () =>
    errorLog.mock.calls.map((args: unknown[], index) => ({
      context: (errorLog.mock.contexts[index] as { context?: string }).context,
      args,
    }));

  const expectNoLogEntry = () => {
    expect(errorLog).not.toHaveBeenCalled();
    expect(warnLog).not.toHaveBeenCalled();
    expect(infoLog).not.toHaveBeenCalled();
  };

  // Nest's default handling logs every error that is not an HttpException,
  // message and all, under the ExceptionsHandler context.
  const expectOneExceptionsHandlerEntry = (error: Record<string, unknown>) => {
    expect(errorEntries()).toEqual([
      { context: 'ExceptionsHandler', args: [expect.objectContaining(error)] },
    ]);
    expect(warnLog).not.toHaveBeenCalled();
    expect(infoLog).not.toHaveBeenCalled();
  };

  beforeAll(async () => {
    restoreEnvironment = applyPlaceholderIdentityEnvironment();

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(AUTHENTICATION_API)
      .useValue({ verifyAccessToken: jest.fn() })
      .overrideProvider(DIRECTORY_API)
      .useValue({ userExists: jest.fn() })
      .overrideProvider(PROFILE_QUERY_API)
      .useValue({ getProfiles: jest.fn() })
      .overrideProvider(CHAT_PRISMA_CLIENT)
      .useValue({ contactRelationship: {} })
      .overrideProvider(AppService)
      .useValue({ getHello })
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    app.useGlobalPipes(new ApiValidationPipe());
    await app.init();

    errorLog = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    warnLog = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => undefined);
    infoLog = jest
      .spyOn(Logger.prototype, 'log')
      .mockImplementation(() => undefined);
  });

  beforeEach(() => {
    errorLog.mockClear();
    warnLog.mockClear();
    infoLog.mockClear();
    getHello.mockReset().mockReturnValue('Hello World!');
  });

  afterAll(async () => {
    await app.close();
    errorLog.mockRestore();
    warnLog.mockRestore();
    infoLog.mockRestore();
    restoreEnvironment();
  });

  describe('unknown method and path', () => {
    it.each([
      ['get', '/not/a/registered/path'],
      ['put', '/contact-requests'],
    ] as const)(
      'answers %s %s with the RESOURCE_NOT_FOUND envelope, unlogged',
      async (method, path) => {
        const response = await api()[method](path);

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          error: {
            code: 'RESOURCE_NOT_FOUND',
            message: 'Resource was not found.',
          },
        });
        expect(response.text).not.toContain(method.toUpperCase());
        expect(response.text).not.toContain(path);
        expectNoLogEntry();
      },
    );
  });

  describe('status 400', () => {
    // No details: nothing about the rejected request is safe to repeat.
    const validationFailedBody = {
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
      },
    };

    it.each([
      ['Chat', '/contact-requests'],
      ['Identity', '/auth/logout'],
    ])(
      'answers a body that is not JSON on the %s route %s, without a token, with VALIDATION_FAILED before authentication, unlogged',
      async (_context, path) => {
        const response = await api()
          .post(path)
          .set('Content-Type', 'application/json')
          .send('not json');

        expect(response.status).toBe(400);
        expect(response.body).toEqual(validationFailedBody);
        expect(response.text).not.toContain('not json');
        expectNoLogEntry();
      },
    );

    it('answers truncated JSON with VALIDATION_FAILED, unlogged', async () => {
      const response = await api()
        .post('/contact-requests')
        .set('Content-Type', 'application/json')
        .send('{"targetUserId":');

      expect(response.status).toBe(400);
      expect(response.body).toEqual(validationFailedBody);
      expectNoLogEntry();
    });

    it('answers an undecodable path parameter with VALIDATION_FAILED, unlogged', async () => {
      const response = await api().delete('/contacts/%FF');

      expect(response.status).toBe(400);
      expect(response.body).toEqual(validationFailedBody);
      expect(response.text).not.toContain('%FF');
      expectNoLogEntry();
    });

    it('answers a gzip body that is not gzip with VALIDATION_FAILED, unlogged', async () => {
      const response = await api()
        .post('/contact-requests')
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'gzip')
        .send(Buffer.from('not gzip'));

      expect(response.status).toBe(400);
      expect(response.body).toEqual(validationFailedBody);
      expectNoLogEntry();
    });
  });

  describe('status 413', () => {
    const payloadTooLargeBody = {
      error: {
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Request body is too large.',
      },
    };

    it('answers a body over the size limit with PAYLOAD_TOO_LARGE, unlogged', async () => {
      const response = await api()
        .post('/contact-requests')
        .set('Content-Type', 'application/json')
        .send(JSON.stringify({ targetUserId: 'x'.repeat(110 * 1024) }));

      expect(response.status).toBe(413);
      expect(response.body).toEqual(payloadTooLargeBody);
      expectNoLogEntry();
    });

    it('answers a form body over the parameter limit with PAYLOAD_TOO_LARGE, unlogged', async () => {
      const response = await api()
        .post('/contact-requests')
        .set('Content-Type', 'application/x-www-form-urlencoded')
        .send(Array.from({ length: 1001 }, (_, i) => `p${i}=v`).join('&'));

      expect(response.status).toBe(413);
      expect(response.body).toEqual(payloadTooLargeBody);
      expectNoLogEntry();
    });
  });

  describe('status 415', () => {
    const unsupportedMediaTypeBody = {
      error: {
        code: 'UNSUPPORTED_MEDIA_TYPE',
        message: 'Request content type, charset or encoding is not supported.',
      },
    };
    // The content codings installed body-parser inflates.
    const acceptedEncodings = 'gzip, deflate, br';

    it('answers an unsupported charset with UNSUPPORTED_MEDIA_TYPE and the accepted encodings, unlogged', async () => {
      const response = await api()
        .post('/contact-requests')
        .set('Content-Type', 'application/json; charset=latin9')
        .send('{}');

      expect(response.status).toBe(415);
      expect(response.body).toEqual(unsupportedMediaTypeBody);
      expect(response.text.toLowerCase()).not.toContain('latin9');
      expect(response.headers['accept-encoding']).toBe(acceptedEncodings);
      expectNoLogEntry();
    });

    it('answers an unsupported content coding with UNSUPPORTED_MEDIA_TYPE and the accepted encodings, unlogged', async () => {
      const response = await api()
        .post('/contact-requests')
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'compress')
        .send('{}');

      expect(response.status).toBe(415);
      expect(response.body).toEqual(unsupportedMediaTypeBody);
      expect(response.text).not.toContain('compress');
      expect(response.headers['accept-encoding']).toBe(acceptedEncodings);
      expectNoLogEntry();
    });
  });

  describe('other client errors on GET /', () => {
    it("answers a ForbiddenException with Nest's 403 body, unlogged", async () => {
      getHello.mockImplementation(() => {
        throw new ForbiddenException();
      });

      const response = await api().get('/');

      expect(response.status).toBe(403);
      expect(response.body).toEqual({ message: 'Forbidden', statusCode: 403 });
      expectNoLogEntry();
    });

    it("answers an error with a 422 status property and no statusCode with Nest's 500 body, logged by ExceptionsHandler", async () => {
      getHello.mockImplementation(() => {
        throw Object.assign(new Error('unprocessable'), { status: 422 });
      });

      const response = await api().get('/');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });
      expectOneExceptionsHandlerEntry({ status: 422 });
    });
  });

  describe('any other failure on GET /', () => {
    it("answers an unexpected error with Nest's 500 body, logged by ExceptionsHandler with its message", async () => {
      const sentinel = 'sentinel-internal-detail';
      getHello.mockImplementation(() => {
        throw new Error(sentinel);
      });

      const response = await api().get('/');

      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        statusCode: 500,
        message: 'Internal server error',
      });
      expect(response.text).not.toContain(sentinel);
      expectOneExceptionsHandlerEntry({ message: sentinel });
    });
  });

  describe('Context error handling', () => {
    it('keeps the Chat authentication-required response on a Chat route', async () => {
      const response = await api()
        .post('/contact-requests')
        .send({ targetUserId: 'user-target' });

      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication is required.',
        },
      });
    });

    it('sends no WWW-Authenticate header on a Chat 401', async () => {
      const response = await api()
        .post('/contact-requests')
        .send({ targetUserId: 'user-target' });

      expect(response.status).toBe(401);
      expect(response.headers['www-authenticate']).toBeUndefined();
    });

    it('keeps the Identity validation response with its details on an Identity route', async () => {
      const response = await api()
        .post('/auth/register')
        .send({ email: 'not-an-email', password: 'short' });

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        error: {
          code: 'VALIDATION_FAILED',
          message: 'Request validation failed.',
          details: [
            { field: 'email', message: 'email must be a valid email address.' },
            {
              field: 'password',
              message: 'password must be a string of at least 8 characters.',
            },
            {
              field: 'displayName',
              message:
                'displayName must have 1 to 50 characters after trimming.',
            },
          ],
        },
      });
    });
  });
});
