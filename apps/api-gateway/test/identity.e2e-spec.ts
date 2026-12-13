import { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { LoggerService } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { NestExpressApplication } from '@nestjs/platform-express';
import request, { Response, Test } from 'supertest';
import {
  ControlledOAuthProvider,
  jsonAnswer,
  ProviderName,
  providerEndpoints,
  providerNames,
  ScriptedAnswer,
  signInAnswers,
  tokenGranted,
} from './support/controlled-oauth-provider';
import {
  createIdentityApp,
  identityUserFlows,
  startIdentityDatabase,
} from './support/identity-test-application';
import { applyPlaceholderIdentityEnvironment } from './support/placeholder-identity-environment';

interface RegisterResponseBody {
  id: string;
  email: string;
  displayName: string;
  verificationToken: string;
}

interface VerifyResponseBody {
  id: string;
  email: string;
  verified: boolean;
}

interface LoginResponseBody {
  accessToken: string;
  refreshToken: string;
}

interface CurrentUserResponseBody {
  id: string;
  email: string;
  tier: string;
}

// This file sends OAuth requests, so it builds exactly one application:
// Passport's global registry keeps the strategies of the last application
// built.
describe('Identity (e2e)', () => {
  let container: StartedPostgreSqlContainer;
  let app: NestExpressApplication;
  let restoreEnvironment: () => void;
  let controlledProviders: Record<ProviderName, ControlledOAuthProvider>;

  // Nest passes a logger's context as the last argument.
  const logMethod = () => jest.fn<void, unknown[]>();
  const logger = {
    log: logMethod(),
    error: logMethod(),
    warn: logMethod(),
    debug: logMethod(),
    verbose: logMethod(),
    fatal: logMethod(),
  } satisfies LoggerService;

  const api = () => request(app.getHttpServer());
  const { nextEmail, registerUser, verifiedUser, loggedInUser } =
    identityUserFlows(api, 'e2e-characterization');

  const executeSql = async (statement: string): Promise<void> => {
    const result = await container.exec([
      'psql',
      '-U',
      container.getUsername(),
      '-d',
      container.getDatabase(),
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      statement,
    ]);

    expect(result.exitCode).toBe(0);
  };

  const expireVerificationToken = (email: string): Promise<void> =>
    executeSql(
      `UPDATE identity.users SET verification_token_expires_at = now() - interval '1 day' WHERE email = '${email}'`,
    );

  const expireRefreshTokens = (userId: string): Promise<void> =>
    executeSql(
      `UPDATE identity.refresh_tokens SET expires_at = now() - interval '1 day' WHERE user_id = '${userId}'`,
    );

  let providerAccountCounter = 0;

  const nextProviderAccountId = (): string => {
    providerAccountCounter += 1;

    return `provider-account-${providerAccountCounter}-${Date.now()}`;
  };

  const googleProfile = (profile: {
    sub: string;
    email?: string;
    email_verified?: boolean;
  }): ScriptedAnswer =>
    jsonAnswer('GET', providerEndpoints.google.profile, 200, {
      name: 'Ada Lovelace',
      ...profile,
    });

  const googleSignIn = (profile: {
    sub: string;
    email: string;
    email_verified: boolean;
  }): ScriptedAnswer[] => [tokenGranted('google'), googleProfile(profile)];

  const githubProfile = jsonAnswer(
    'GET',
    providerEndpoints.github.profile,
    200,
    {
      id: 4242,
      login: 'adalovelace',
    },
  );

  const callbackWithCode = (provider: ProviderName) =>
    api()
      .get(`/auth/oauth/${provider}/callback`)
      .query({ code: 'provider-code' });

  // How each provider rejects an authorization code: Google answers 400
  // with an OAuth error; GitHub answers 200 with an error and no token.
  const codeRejection: Record<ProviderName, ScriptedAnswer> = {
    google: jsonAnswer('POST', providerEndpoints.google.token, 400, {
      error: 'invalid_grant',
      error_description: 'Bad Request',
    }),
    github: {
      method: 'POST',
      url: providerEndpoints.github.token,
      status: 200,
      body: 'error=bad_verification_code&error_description=The+code+passed+is+incorrect+or+expired.',
    },
  };

  const failedFetch = (url: string): ScriptedAnswer => ({
    method: 'GET',
    url,
    status: 500,
    body: '',
  });

  // A profile body that is not JSON: the library cannot parse it.
  const unparseableProfile = (provider: ProviderName): ScriptedAnswer => ({
    method: 'GET',
    url: providerEndpoints[provider].profile,
    status: 200,
    body: 'not a profile',
  });

  const expectOAuthFailure = (response: Response): void => {
    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      error: {
        code: 'OAUTH_AUTHENTICATION_FAILED',
        message: 'Provider authentication failed.',
      },
    });
    expect(response.headers['www-authenticate']).toBe('Bearer realm="huddle"');
  };

  beforeAll(async () => {
    restoreEnvironment = applyPlaceholderIdentityEnvironment();
    container = await startIdentityDatabase();
    app = await createIdentityApp(container.getConnectionUri(), { logger });
    controlledProviders = Object.fromEntries(
      providerNames.map((name) => [name, ControlledOAuthProvider.attach(name)]),
    ) as Record<ProviderName, ControlledOAuthProvider>;
  }, 60000);

  afterEach(() => {
    Object.values(logger).forEach((method) => method.mockClear());

    // Every provider is verified and reset, even after an earlier failure.
    const failureMessages = Object.values(controlledProviders).flatMap(
      (provider) => {
        try {
          provider.verifyAndReset();

          return [];
        } catch (error) {
          return [error instanceof Error ? error.message : String(error)];
        }
      },
    );

    if (failureMessages.length > 0) {
      throw new Error(failureMessages.join('\n'));
    }
  });

  afterAll(async () => {
    Object.values(controlledProviders).forEach((provider) => provider.detach());
    await app.close();
    await container.stop();
    restoreEnvironment();
  });

  describe('register → verify → login', () => {
    it('registers, verifies, logs in, and authenticates the current-user request', async () => {
      const email = `e2e-${Date.now()}@example.com`;
      const password = 'correct-horse-battery';

      const registerRes = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password, displayName: 'Ada Lovelace' })
        .expect(201);
      const registerBody = registerRes.body as RegisterResponseBody;

      expect(registerBody).toMatchObject({
        email,
        displayName: 'Ada Lovelace',
      });
      expect(registerBody.verificationToken).toEqual(expect.any(String));
      expect(registerBody.verificationToken.length).toBeGreaterThan(0);

      const verifyRes = await request(app.getHttpServer())
        .get('/auth/verify')
        .query({ token: registerBody.verificationToken })
        .expect(200);
      const verifyBody = verifyRes.body as VerifyResponseBody;

      expect(verifyBody).toMatchObject({ email, verified: true });

      const loginRes = await request(app.getHttpServer())
        .post('/auth/login')
        .send({ email, password })
        .expect(200);
      const loginBody = loginRes.body as LoginResponseBody;

      expect(loginBody.accessToken).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
      expect(loginBody.refreshToken.length).toBeGreaterThan(0);

      const currentUserRes = await request(app.getHttpServer())
        .get('/users/me')
        .set('Authorization', `Bearer ${loginBody.accessToken}`)
        .expect(200);
      const currentUserBody = currentUserRes.body as CurrentUserResponseBody;

      expect(currentUserBody).toEqual({
        id: registerBody.id,
        email,
        tier: 'free',
      });
    });

    it('rejects registering the same email twice with EMAIL_ALREADY_REGISTERED', async () => {
      const email = `e2e-dup-${Date.now()}@example.com`;
      const password = 'correct-horse-battery';

      await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password, displayName: 'Ada Lovelace' })
        .expect(201);

      const response = await request(app.getHttpServer())
        .post('/auth/register')
        .send({ email, password, displayName: 'Ada Lovelace' })
        .expect(409);

      expect(response.body).toEqual({
        error: {
          code: 'EMAIL_ALREADY_REGISTERED',
          message: 'Email is already registered.',
        },
      });
    });
  });

  describe('verification token rejection', () => {
    it.each([
      {
        situation: 'an unknown token',
        tokenOf: () => Promise.resolve('unknown-token'),
      },
      {
        situation: 'an already used token',
        tokenOf: async () => (await verifiedUser()).verificationToken,
      },
      {
        situation: 'an expired token',
        tokenOf: async () => {
          const user = await registerUser();

          await expireVerificationToken(user.email);

          return user.verificationToken;
        },
      },
    ])(
      'rejects $situation with VERIFICATION_TOKEN_INVALID',
      async ({ tokenOf }) => {
        const response = await api()
          .get('/auth/verify')
          .query({ token: await tokenOf() })
          .expect(400);

        expect(response.body).toEqual({
          error: {
            code: 'VERIFICATION_TOKEN_INVALID',
            message: 'Verification token is invalid or expired.',
          },
        });
      },
    );
  });

  describe('credential login rejection', () => {
    // An unknown email and a wrong password get the same body. An account
    // without a password is covered by the login use-case unit tests.
    it.each([
      {
        situation: 'an unknown email',
        credentialsOf: () =>
          Promise.resolve({
            email: nextEmail(),
            password: 'correct-horse-battery',
          }),
      },
      {
        situation: 'a wrong password',
        credentialsOf: async () => ({
          email: (await verifiedUser()).email,
          password: 'a-different-password',
        }),
      },
    ])(
      'rejects $situation with INVALID_CREDENTIALS and a Bearer challenge',
      async ({ credentialsOf }) => {
        const response = await api()
          .post('/auth/login')
          .send(await credentialsOf())
          .expect(401);

        expect(response.body).toEqual({
          error: {
            code: 'INVALID_CREDENTIALS',
            message: 'Email or password is invalid.',
          },
        });
        expect(response.headers['www-authenticate']).toBe(
          'Bearer realm="huddle"',
        );
      },
    );

    it('rejects the correct password of an unverified email with EMAIL_NOT_VERIFIED', async () => {
      const user = await registerUser();

      const response = await api()
        .post('/auth/login')
        .send({ email: user.email, password: user.password })
        .expect(403);

      expect(response.body).toEqual({
        error: {
          code: 'EMAIL_NOT_VERIFIED',
          message: 'Email address is not verified.',
        },
      });
      // A guard rather than RED evidence: only a 401 carries the challenge.
      expect(response.headers['www-authenticate']).toBeUndefined();
    });
  });

  describe('refresh token rejection', () => {
    // A token whose user no longer exists is covered by the refresh use-case
    // unit tests: deleting a user also deletes their refresh tokens.
    it.each([
      {
        situation: 'an unknown token',
        tokenOf: () => Promise.resolve('unknown-refresh-token'),
      },
      {
        situation: 'an empty string',
        tokenOf: () => Promise.resolve(''),
      },
      {
        situation: 'an expired token',
        tokenOf: async () => {
          const user = await loggedInUser();

          await expireRefreshTokens(user.id);

          return user.refreshToken;
        },
      },
      {
        situation: 'a reused, already rotated token',
        tokenOf: async () => {
          const user = await loggedInUser();

          await api()
            .post('/auth/refresh')
            .send({ refreshToken: user.refreshToken })
            .expect(200);

          return user.refreshToken;
        },
      },
    ])(
      'rejects $situation with REFRESH_TOKEN_INVALID and a Bearer challenge',
      async ({ tokenOf }) => {
        const response = await api()
          .post('/auth/refresh')
          .send({ refreshToken: await tokenOf() })
          .expect(401);

        expect(response.body).toEqual({
          error: {
            code: 'REFRESH_TOKEN_INVALID',
            message: 'Refresh token is invalid or expired.',
          },
        });
        expect(response.headers['www-authenticate']).toBe(
          'Bearer realm="huddle"',
        );
      },
    );
  });

  describe('logout rejection', () => {
    it('rejects a refresh token of another user with FORBIDDEN, without revoking it', async () => {
      const user = await loggedInUser();
      const other = await loggedInUser();

      const response = await api()
        .post('/auth/logout')
        .set('Authorization', `Bearer ${user.accessToken}`)
        .send({ refreshToken: other.refreshToken })
        .expect(403);

      expect(response.body).toEqual({
        error: { code: 'FORBIDDEN', message: 'Access is not allowed.' },
      });
      // Not revoked: the other user's token still refreshes. A revoked token
      // would count as reuse and answer 401.
      await api()
        .post('/auth/refresh')
        .send({ refreshToken: other.refreshToken })
        .expect(200);
    });
  });

  describe('access token rejection', () => {
    const signedToken = (payload: Record<string, unknown>): string =>
      new JwtService({ secret: process.env.JWT_SECRET }).sign(payload);
    const principal = { sub: 'user-id', email: 'ada@example.com' };

    const accessTokens = [
      { situation: 'no access token', authorizationOf: () => undefined },
      {
        situation: 'a malformed access token',
        authorizationOf: () => 'Bearer not-a-jwt',
      },
      {
        situation: 'an expired access token',
        authorizationOf: () =>
          `Bearer ${signedToken({
            ...principal,
            tokenType: 'access',
            exp: Math.floor(Date.now() / 1000) - 60,
          })}`,
      },
      {
        situation: 'a token that is not an access token',
        authorizationOf: () =>
          `Bearer ${signedToken({ ...principal, tokenType: 'refresh' })}`,
      },
    ];
    // The operations that require an access token.
    const guardedOperations = [
      {
        operation: 'Logout',
        requestOf: () =>
          api()
            .post('/auth/logout')
            .send({ refreshToken: 'any-refresh-token' }),
      },
      {
        operation: 'Get Current User',
        requestOf: () => api().get('/users/me'),
      },
    ];

    it.each(
      guardedOperations.flatMap((guardedOperation) =>
        accessTokens.map((accessToken) => ({
          ...guardedOperation,
          ...accessToken,
        })),
      ),
    )(
      'rejects $operation with $situation with AUTHENTICATION_REQUIRED and a Bearer challenge',
      async ({ requestOf, authorizationOf }) => {
        const authorization = authorizationOf();
        const pending = requestOf();

        const response = await (
          authorization ? pending.set('Authorization', authorization) : pending
        ).expect(401);

        expect(response.body).toEqual({
          error: {
            code: 'AUTHENTICATION_REQUIRED',
            message: 'Authentication is required.',
          },
        });
        expect(response.headers['www-authenticate']).toBe(
          'Bearer realm="huddle"',
        );
      },
    );

    it('rejects logout without an access token before validating the body, with AUTHENTICATION_REQUIRED', async () => {
      const response = await api().post('/auth/logout').send({}).expect(401);

      expect(response.body).toEqual({
        error: {
          code: 'AUTHENTICATION_REQUIRED',
          message: 'Authentication is required.',
        },
      });
    });
  });

  describe('OAuth sign-in', () => {
    it.each(providerNames)(
      'signs in a new user through the %s callback with a token pair for that user',
      async (provider) => {
        const email = nextEmail();
        controlledProviders[provider].script(
          ...signInAnswers(provider, { id: nextProviderAccountId(), email }),
        );

        const response = await callbackWithCode(provider).expect(200);
        const body = response.body as LoginResponseBody;

        expect(Object.keys(body).sort()).toEqual([
          'accessToken',
          'refreshToken',
        ]);
        expect(body.accessToken).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/);
        expect(body.refreshToken.length).toBeGreaterThan(0);

        const currentUser = await api()
          .get('/users/me')
          .set('Authorization', `Bearer ${body.accessToken}`)
          .expect(200);
        expect((currentUser.body as CurrentUserResponseBody).email).toBe(email);
        await api()
          .post('/auth/refresh')
          .send({ refreshToken: body.refreshToken })
          .expect(200);
      },
    );
  });

  describe('OAuth callback rejection', () => {
    // No provider request is scripted: a provider error ends the callback
    // before any exchange, and an unscripted request would fail the test.
    it.each(
      providerNames.flatMap((provider) =>
        ['access_denied', 'server_error'].map((error) => ({ provider, error })),
      ),
    )(
      'rejects a $provider callback with error=$error with OAUTH_AUTHENTICATION_FAILED',
      async ({ provider, error }) => {
        expectOAuthFailure(
          await api().get(`/auth/oauth/${provider}/callback`).query({ error }),
        );
      },
    );

    it.each(providerNames)(
      'rejects a %s callback without a provider result with OAUTH_AUTHENTICATION_FAILED, without a redirect',
      async (provider) => {
        const response = await api().get(`/auth/oauth/${provider}/callback`);

        expectOAuthFailure(response);
        expect(response.headers.location).toBeUndefined();
      },
    );

    // A failed call to the provider is a provider-side failure.
    it.each(providerNames)(
      'rejects a %s callback whose code the provider rejects with OAUTH_AUTHENTICATION_FAILED',
      async (provider) => {
        controlledProviders[provider].script(codeRejection[provider]);

        expectOAuthFailure(await callbackWithCode(provider));
      },
    );

    it('rejects a Google callback whose token response carries no access token with OAUTH_AUTHENTICATION_FAILED', async () => {
      controlledProviders.google.script(
        jsonAnswer('POST', providerEndpoints.google.token, 200, {}),
      );

      expectOAuthFailure(await callbackWithCode('google'));
    });

    // The scripted token exchange must be used, so a code in the body is
    // proven to reach it.
    it.each(
      providerNames.flatMap((provider) =>
        (['query', 'body'] as const).map((location) => ({
          provider,
          location,
        })),
      ),
    )(
      'rejects a $provider callback whose profile fetch fails, with the code in the $location, with OAUTH_AUTHENTICATION_FAILED',
      async ({ provider, location }) => {
        controlledProviders[provider].script(
          tokenGranted(provider),
          failedFetch(providerEndpoints[provider].profile),
        );
        const callback = api().get(`/auth/oauth/${provider}/callback`);
        const code = { code: 'provider-code' };

        expectOAuthFailure(
          await (location === 'query'
            ? callback.query(code)
            : callback.send(code)),
        );
      },
    );

    it('rejects a GitHub callback whose email fetch fails with OAUTH_AUTHENTICATION_FAILED', async () => {
      controlledProviders.github.script(
        tokenGranted('github'),
        githubProfile,
        failedFetch(providerEndpoints.github.emails),
      );

      expectOAuthFailure(await callbackWithCode('github'));
    });

    it('rejects a Google callback whose profile has no email address with OAUTH_AUTHENTICATION_FAILED', async () => {
      controlledProviders.google.script(
        tokenGranted('google'),
        googleProfile({ sub: nextProviderAccountId() }),
      );

      expectOAuthFailure(await callbackWithCode('google'));
    });

    it('rejects linking an existing account whose email the provider has not verified with OAUTH_AUTHENTICATION_FAILED', async () => {
      const user = await verifiedUser();

      controlledProviders.google.script(
        ...googleSignIn({
          sub: nextProviderAccountId(),
          email: user.email,
          email_verified: false,
        }),
      );

      expectOAuthFailure(await callbackWithCode('google'));
    });

    it('rejects linking an existing account that has not verified its email with OAUTH_AUTHENTICATION_FAILED', async () => {
      const user = await registerUser();

      controlledProviders.google.script(
        ...googleSignIn({
          sub: nextProviderAccountId(),
          email: user.email,
          email_verified: true,
        }),
      );

      expectOAuthFailure(await callbackWithCode('google'));
    });

    it('rejects linking an account already linked to a different Google account with OAUTH_AUTHENTICATION_FAILED', async () => {
      const user = await verifiedUser();

      controlledProviders.google.script(
        ...googleSignIn({
          sub: nextProviderAccountId(),
          email: user.email,
          email_verified: true,
        }),
      );
      await callbackWithCode('google').expect(200);

      controlledProviders.google.script(
        ...googleSignIn({
          sub: nextProviderAccountId(),
          email: user.email,
          email_verified: true,
        }),
      );

      expectOAuthFailure(await callbackWithCode('google'));
    });
  });

  // A start route only begins a provider sign-in. No provider request is
  // scripted: an unscripted request, such as a code exchange, would fail the
  // test.
  describe('OAuth start rejection', () => {
    const providerResults: Array<[string, (start: Test) => Test]> = [
      [
        'error=access_denied',
        (start) => start.query({ error: 'access_denied' }),
      ],
      ['error=server_error', (start) => start.query({ error: 'server_error' })],
      [
        'a code in the query',
        (start) => start.query({ code: 'provider-code' }),
      ],
      ['a code in the body', (start) => start.send({ code: 'provider-code' })],
    ];

    it.each(
      providerNames.flatMap((provider) =>
        providerResults.map(([result, carrying]) => ({
          provider,
          result,
          carrying,
        })),
      ),
    )(
      'rejects a $provider start request carrying $result with OAUTH_AUTHENTICATION_FAILED',
      async ({ provider, carrying }) => {
        const response = await carrying(api().get(`/auth/oauth/${provider}`));

        expectOAuthFailure(response);
        expect(response.headers.location).toBeUndefined();
      },
    );
  });

  describe('input validation', () => {
    const validationFailure = (
      details: Array<{ field: string; message: string }>,
    ) => ({
      error: {
        code: 'VALIDATION_FAILED',
        message: 'Request validation failed.',
        details,
      },
    });
    const registerDetails: Record<string, string> = {
      email: 'email must be a valid email address.',
      password: 'password must be a string of at least 8 characters.',
      displayName: 'displayName must have 1 to 50 characters after trimming.',
    };
    const validRegistration = () => ({
      email: nextEmail(),
      password: 'correct-horse-battery',
      displayName: 'Ada Lovelace',
    });

    it.each([
      {
        situation: 'a malformed email',
        bodyOf: () => ({ ...validRegistration(), email: 'not-an-email' }),
        fields: ['email'],
      },
      {
        situation: 'a missing display name',
        bodyOf: () => ({
          email: nextEmail(),
          password: 'correct-horse-battery',
        }),
        fields: ['displayName'],
      },
      {
        situation: 'a non-string display name',
        bodyOf: () => ({ ...validRegistration(), displayName: 12345 }),
        fields: ['displayName'],
      },
      {
        situation: 'a whitespace-only display name',
        bodyOf: () => ({ ...validRegistration(), displayName: '   ' }),
        fields: ['displayName'],
      },
      {
        situation: 'a display name over 50 characters',
        bodyOf: () => ({ ...validRegistration(), displayName: 'A'.repeat(51) }),
        fields: ['displayName'],
      },
      {
        situation: 'a display name of 50 characters and a variation selector',
        bodyOf: () => ({
          ...validRegistration(),
          displayName: `${'A'.repeat(50)}\uFE0F`,
        }),
        fields: ['displayName'],
      },
      {
        situation: 'every declared field failing',
        bodyOf: () => ({ email: 'not-an-email', password: 'short' }),
        fields: ['email', 'password', 'displayName'],
      },
    ])(
      'rejects a registration with $situation with VALIDATION_FAILED',
      async ({ bodyOf, fields }) => {
        const response = await api()
          .post('/auth/register')
          .send(bodyOf())
          .expect(400);

        expect(response.body).toEqual(
          validationFailure(
            fields.map((field) => ({ field, message: registerDetails[field] })),
          ),
        );
      },
    );

    it.each([
      { situation: 'no token', requestOf: () => api().get('/auth/verify') },
      {
        situation: 'an empty token',
        requestOf: () => api().get('/auth/verify').query({ token: '' }),
      },
      {
        situation: 'a repeated token',
        requestOf: () => api().get('/auth/verify?token=first&token=second'),
      },
    ])(
      'rejects a Verify Email request with $situation with VALIDATION_FAILED',
      async ({ requestOf }) => {
        const response = await requestOf().expect(400);

        expect(response.body).toEqual(
          validationFailure([
            {
              field: 'token',
              message: 'token must be a single non-empty value.',
            },
          ]),
        );
      },
    );

    it.each([
      {
        operation: 'Credential Login',
        perform: async () =>
          api()
            .post('/auth/login')
            .send({ email: 'not-an-email', password: 42 }),
        details: [
          { field: 'email', message: 'email must be a valid email address.' },
          { field: 'password', message: 'password must be a string.' },
        ],
      },
      {
        operation: 'Refresh',
        perform: async () => api().post('/auth/refresh').send({}),
        details: [
          { field: 'refreshToken', message: 'refreshToken must be a string.' },
        ],
      },
      {
        operation: 'Logout',
        perform: async () => {
          const user = await loggedInUser();

          return api()
            .post('/auth/logout')
            .set('Authorization', `Bearer ${user.accessToken}`)
            .send({ refreshToken: 42 });
        },
        details: [
          { field: 'refreshToken', message: 'refreshToken must be a string.' },
        ],
      },
    ])(
      'rejects an invalid $operation request with VALIDATION_FAILED',
      async ({ perform, details }) => {
        const response = await perform();

        expect(response.status).toBe(400);
        expect(response.body).toEqual(validationFailure(details));
      },
    );

    it('accepts a display name padded with whitespace that trims to exactly 50 characters', async () => {
      const email = `e2e-padded-name-${Date.now()}@example.com`;
      const paddedName = `  ${'A'.repeat(50)}  `;

      const registerRes = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email,
          password: 'correct-horse-battery',
          displayName: paddedName,
        })
        .expect(201);
      const registerBody = registerRes.body as RegisterResponseBody;

      expect(registerBody.displayName).toBe('A'.repeat(50));
    });

    it('accepts exactly 50 astral-plane (surrogate-pair) code points as a display name', async () => {
      const email = `e2e-astral-name-${Date.now()}@example.com`;
      const astralChar = String.fromCodePoint(0x1f600); // 😀
      const fiftyAstralChars = astralChar.repeat(50);

      const registerRes = await request(app.getHttpServer())
        .post('/auth/register')
        .send({
          email,
          password: 'correct-horse-battery',
          displayName: fiftyAstralChars,
        })
        .expect(201);
      const registerBody = registerRes.body as RegisterResponseBody;

      expect(registerBody.displayName).toBe(fiftyAstralChars);
    });
  });

  // The libraries reject these provider answers with a plain Error, which
  // nothing classifies.
  describe('unexpected failures', () => {
    const expectInternalError = (response: Response): void => {
      expect(response.status).toBe(500);
      expect(response.body).toEqual({
        error: {
          code: 'INTERNAL_ERROR',
          message: 'An unexpected error occurred.',
        },
      });
      expect(response.headers['www-authenticate']).toBeUndefined();
    };

    it.each(providerNames)(
      'answers a %s callback whose profile cannot be parsed with INTERNAL_ERROR, logged once at error',
      async (provider) => {
        controlledProviders[provider].script(
          tokenGranted(provider),
          unparseableProfile(provider),
        );

        expectInternalError(await callbackWithCode(provider));

        expect(logger.error.mock.calls).toEqual([
          [
            `INTERNAL_ERROR in ${provider}Callback: Error`,
            undefined,
            'IdentityExceptionFilter',
          ],
        ]);
      },
    );

    it('answers a GitHub callback whose email list is empty with INTERNAL_ERROR', async () => {
      controlledProviders.github.script(tokenGranted('github'), githubProfile, {
        method: 'GET',
        url: providerEndpoints.github.emails,
        status: 200,
        body: '[]',
      });

      expectInternalError(await callbackWithCode('github'));
    });
  });

  describe('outcome logging', () => {
    const filterEntries = (method: jest.Mock<void, unknown[]>) =>
      method.mock.calls.filter(
        (call) => call.at(-1) === 'IdentityExceptionFilter',
      );

    it('logs a refused sign-in once at info', async () => {
      const user = await verifiedUser();

      await api()
        .post('/auth/login')
        .send({ email: user.email, password: 'a-different-password' })
        .expect(401);

      expect(filterEntries(logger.log)).toEqual([
        [
          'INVALID_CREDENTIALS in login: InvalidCredentialsError',
          'IdentityExceptionFilter',
        ],
      ]);
      expect(filterEntries(logger.warn)).toEqual([]);
    });

    it('logs a provider-side failure once at warn', async () => {
      await api()
        .get('/auth/oauth/google/callback')
        .query({ error: 'server_error' })
        .expect(401);

      expect(filterEntries(logger.warn)).toEqual([
        [
          'OAUTH_AUTHENTICATION_FAILED in googleCallback: OAuthProviderFailureError',
          'IdentityExceptionFilter',
        ],
      ]);
      expect(filterEntries(logger.log)).toEqual([]);
    });

    // A guard rather than RED evidence: it is not logged today either.
    it('does not log a registration with an email already registered', async () => {
      const user = await registerUser();

      await api()
        .post('/auth/register')
        .send({
          email: user.email,
          password: 'a-valid-password',
          displayName: 'Ada Lovelace',
        })
        .expect(409);

      expect(filterEntries(logger.log)).toEqual([]);
      expect(filterEntries(logger.warn)).toEqual([]);
      expect(filterEntries(logger.error)).toEqual([]);
    });
  });
});
