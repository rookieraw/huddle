import { CHAT_PRISMA_CLIENT } from '@huddle/chat';
import {
  AUTHENTICATION_API,
  DIRECTORY_API,
  PROFILE_QUERY_API,
} from '@huddle/identity';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { setupApiDocumentation } from '../src/interface/http/api-documentation/setup-api-documentation';
import { applyPlaceholderIdentityEnvironment } from './support/placeholder-identity-environment';

type SchemaObject = {
  type?: string;
  description?: string;
  required?: string[];
  properties?: Record<string, Record<string, unknown>>;
};

type OpenApiOperation = {
  description?: string;
  deprecated?: boolean;
  parameters?: Array<{
    name: string;
    in: string;
    required?: boolean;
    description?: string;
    schema?: Record<string, unknown>;
    example?: unknown;
  }>;
  requestBody?: {
    required?: boolean;
    content?: Record<string, { schema?: Record<string, unknown> }>;
  };
  responses?: Record<
    string,
    {
      description?: string;
      headers?: Record<
        string,
        {
          description?: string;
          schema?: Record<string, unknown>;
          example?: unknown;
        }
      >;
      content?: Record<string, { schema?: Record<string, unknown> }>;
    }
  >;
};

type OpenApiDocument = {
  paths: Record<string, Record<string, OpenApiOperation>>;
  components?: { schemas?: Record<string, SchemaObject> };
};

describe('Identity OpenAPI description (e2e)', () => {
  let app: NestExpressApplication;
  let document: OpenApiDocument;
  let restoreEnvironment: () => void;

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
      .compile();

    app = moduleFixture.createNestApplication<NestExpressApplication>();
    setupApiDocumentation(app, 'true');
    await app.init();

    const response = await request(app.getHttpServer())
      .get('/docs/api/openapi.json')
      .expect(200);
    document = response.body as OpenApiDocument;
  });

  afterAll(async () => {
    await app.close();
    restoreEnvironment();
  });

  const schemaOf = (name: string): SchemaObject =>
    document.components?.schemas?.[name] ?? {};

  describe('success responses', () => {
    const successes: Array<[string, string, string, string]> = [
      ['post', '/auth/register', '201', 'RegisteredUserDto'],
      ['get', '/auth/verify', '200', 'VerifiedUserDto'],
      ['post', '/auth/login', '200', 'AuthTokensDto'],
      ['post', '/auth/refresh', '200', 'AuthTokensDto'],
      ['get', '/users/me', '200', 'CurrentUserDto'],
    ];

    const successStatuses = (method: string, path: string): string[] =>
      Object.keys(document.paths[path]?.[method]?.responses ?? {}).filter(
        (status) => status.startsWith('2'),
      );

    it.each(successes)(
      'describes %s %s as %s JSON %s with no other success status',
      (method, path, status, schemaName) => {
        expect(successStatuses(method, path)).toEqual([status]);
        expect(
          document.paths[path]?.[method]?.responses?.[status]?.content?.[
            'application/json'
          ]?.schema,
        ).toEqual({ $ref: `#/components/schemas/${schemaName}` });
      },
    );

    it('describes post /auth/logout as 204 with no content', () => {
      const responses = document.paths['/auth/logout']?.post?.responses ?? {};

      expect(successStatuses('post', '/auth/logout')).toEqual(['204']);
      expect(responses['204']).toBeDefined();
      expect(responses['204']?.content).toBeUndefined();
    });

    it('describes RegisteredUserDto with its four required string fields', () => {
      const schema = schemaOf('RegisteredUserDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'displayName',
        'email',
        'id',
        'verificationToken',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'displayName',
        'email',
        'id',
        'verificationToken',
      ]);

      for (const property of Object.values(schema.properties ?? {})) {
        expect(property.type).toBe('string');
      }
    });

    it('describes VerifiedUserDto with a boolean verified flag', () => {
      const schema = schemaOf('VerifiedUserDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'email',
        'id',
        'verified',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'email',
        'id',
        'verified',
      ]);
      expect(schema.properties?.verified?.type).toBe('boolean');
    });

    it('describes AuthTokensDto with an access token and a refresh token', () => {
      const schema = schemaOf('AuthTokensDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'accessToken',
        'refreshToken',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'accessToken',
        'refreshToken',
      ]);
      expect(schema.properties?.accessToken?.type).toBe('string');
      expect(schema.properties?.refreshToken?.type).toBe('string');
    });

    it('describes CurrentUserDto with id, email and the free tier', () => {
      const schema = schemaOf('CurrentUserDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'email',
        'id',
        'tier',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'email',
        'id',
        'tier',
      ]);
      expect(schema.properties?.tier?.enum).toEqual(['free']);
    });

    it('carries no example on any email or token property of a response', () => {
      for (const schemaName of [
        'RegisteredUserDto',
        'VerifiedUserDto',
        'AuthTokensDto',
        'CurrentUserDto',
      ]) {
        const properties = schemaOf(schemaName).properties ?? {};

        for (const name of [
          'email',
          'verificationToken',
          'accessToken',
          'refreshToken',
        ]) {
          if (name in properties) {
            expect(properties[name]).not.toHaveProperty('example');
          }
        }
      }
    });
  });

  describe('OAuth routes', () => {
    const starts = ['/auth/oauth/google', '/auth/oauth/github'];
    const callbacks = [
      '/auth/oauth/google/callback',
      '/auth/oauth/github/callback',
    ];

    const successOrRedirectStatuses = (path: string): string[] =>
      Object.keys(document.paths[path]?.get?.responses ?? {}).filter(
        (status) => status.startsWith('2') || status.startsWith('3'),
      );

    it.each(starts)(
      'describes get %s as a 302 redirect with no content and no other success status',
      (path) => {
        expect(successOrRedirectStatuses(path)).toEqual(['302']);
        expect(
          document.paths[path]?.get?.responses?.['302']?.content,
        ).toBeUndefined();
      },
    );

    it.each(starts)(
      'describes the Location header of get %s without an example',
      (path) => {
        const header =
          document.paths[path]?.get?.responses?.['302']?.headers?.Location;

        expect(header?.description).toEqual(expect.stringMatching(/provider/i));
        expect(header?.schema?.type).toBe('string');
        expect(header).not.toHaveProperty('example');
        expect(header?.schema).not.toHaveProperty('example');
      },
    );

    it.each(starts)(
      'says that get %s is a browser redirect a documentation client cannot complete',
      (path) => {
        const description = document.paths[path]?.get?.description;

        expect(description).toEqual(expect.stringMatching(/browser redirect/i));
        expect(description).toEqual(expect.stringMatching(/cannot complete/i));
      },
    );

    it.each(callbacks)(
      'describes get %s as a 200 JSON AuthTokensDto with no other success status',
      (path) => {
        expect(successOrRedirectStatuses(path)).toEqual(['200']);
        expect(
          document.paths[path]?.get?.responses?.['200']?.content?.[
            'application/json'
          ]?.schema,
        ).toEqual({ $ref: '#/components/schemas/AuthTokensDto' });
      },
    );

    it.each(callbacks)(
      'says that get %s is a provider callback a documentation client cannot complete',
      (path) => {
        const description = document.paths[path]?.get?.description;

        expect(description).toEqual(
          expect.stringMatching(/provider callback/i),
        );
        expect(description).toEqual(expect.stringMatching(/cannot complete/i));
      },
    );
  });

  describe('authentication categories', () => {
    it('says that refresh is authenticated by the refresh token in the body, not by a bearer token', () => {
      const description = document.paths['/auth/refresh']?.post?.description;

      expect(description).toEqual(
        expect.stringMatching(
          /authenticated by the refresh token in the request body/i,
        ),
      );
      expect(description).toEqual(
        expect.stringMatching(/not by a bearer access token/i),
      );
    });

    it.each(['/auth/oauth/google/callback', '/auth/oauth/github/callback'])(
      'says that get %s is authenticated by the provider, not by a bearer token',
      (path) => {
        const description = document.paths[path]?.get?.description;

        expect(description).toEqual(
          expect.stringMatching(/authenticated by the provider/i),
        );
        expect(description).toEqual(
          expect.stringMatching(/not by a bearer access token/i),
        );
      },
    );
  });

  describe('error responses', () => {
    const errorStatuses: Array<[string, string, number[]]> = [
      ['post', '/auth/register', [400, 409, 500]],
      ['get', '/auth/verify', [400, 500]],
      ['post', '/auth/login', [400, 401, 403, 500]],
      ['post', '/auth/refresh', [400, 401, 500]],
      ['post', '/auth/logout', [400, 401, 403, 500]],
      ['get', '/auth/oauth/google', [401, 500]],
      ['get', '/auth/oauth/google/callback', [401, 500]],
      ['get', '/auth/oauth/github', [401, 500]],
      ['get', '/auth/oauth/github/callback', [401, 500]],
      ['get', '/users/me', [401, 500]],
    ];

    // Responses that already use the stable application error envelope, with
    // their codes and fixed messages, and for VALIDATION_FAILED the detail
    // message of each field in table order. Every other error response is
    // still transitional.
    type EnvelopeResponse = [
      string,
      string,
      number,
      Record<string, string>,
      Record<string, string>?,
    ];
    const validationFailed = {
      VALIDATION_FAILED: 'Request validation failed.',
    };
    const envelopeResponses: EnvelopeResponse[] = [
      [
        'post',
        '/auth/register',
        400,
        validationFailed,
        {
          email: 'email must be a valid email address.',
          password: 'password must be a string of at least 8 characters.',
          displayName:
            'displayName must have 1 to 50 characters after trimming.',
        },
      ],
      [
        'post',
        '/auth/login',
        400,
        validationFailed,
        {
          email: 'email must be a valid email address.',
          password: 'password must be a string.',
        },
      ],
      [
        'post',
        '/auth/refresh',
        400,
        validationFailed,
        { refreshToken: 'refreshToken must be a string.' },
      ],
      [
        'post',
        '/auth/logout',
        400,
        validationFailed,
        { refreshToken: 'refreshToken must be a string.' },
      ],
      [
        'post',
        '/auth/register',
        409,
        { EMAIL_ALREADY_REGISTERED: 'Email is already registered.' },
      ],
      [
        'get',
        '/auth/verify',
        400,
        {
          ...validationFailed,
          VERIFICATION_TOKEN_INVALID:
            'Verification token is invalid or expired.',
        },
        { token: 'token must be a single non-empty value.' },
      ],
      [
        'post',
        '/auth/login',
        401,
        { INVALID_CREDENTIALS: 'Email or password is invalid.' },
      ],
      [
        'post',
        '/auth/login',
        403,
        { EMAIL_NOT_VERIFIED: 'Email address is not verified.' },
      ],
      [
        'post',
        '/auth/refresh',
        401,
        { REFRESH_TOKEN_INVALID: 'Refresh token is invalid or expired.' },
      ],
      ['post', '/auth/logout', 403, { FORBIDDEN: 'Access is not allowed.' }],
      [
        'post',
        '/auth/logout',
        401,
        { AUTHENTICATION_REQUIRED: 'Authentication is required.' },
      ],
      [
        'get',
        '/users/me',
        401,
        { AUTHENTICATION_REQUIRED: 'Authentication is required.' },
      ],
      [
        'get',
        '/auth/oauth/google/callback',
        401,
        { OAUTH_AUTHENTICATION_FAILED: 'Provider authentication failed.' },
      ],
      [
        'get',
        '/auth/oauth/github/callback',
        401,
        { OAUTH_AUTHENTICATION_FAILED: 'Provider authentication failed.' },
      ],
      [
        'get',
        '/auth/oauth/google',
        401,
        { OAUTH_AUTHENTICATION_FAILED: 'Provider authentication failed.' },
      ],
      [
        'get',
        '/auth/oauth/github',
        401,
        { OAUTH_AUTHENTICATION_FAILED: 'Provider authentication failed.' },
      ],
    ];

    const isEnvelopeResponse = (method: string, path: string, status: number) =>
      envelopeResponses.some(
        ([envelopeMethod, envelopePath, envelopeStatus]) =>
          envelopeMethod === method &&
          envelopePath === path &&
          envelopeStatus === status,
      );

    const triples: Array<[string, string, number]> = errorStatuses
      .flatMap(([method, path, statuses]) =>
        statuses.map((status): [string, string, number] => [
          method,
          path,
          status,
        ]),
      )
      .filter(
        ([method, path, status]) => !isEnvelopeResponse(method, path, status),
      );

    const responseOf = (method: string, path: string, status: number) =>
      document.paths[path]?.[method]?.responses?.[String(status)];

    it.each(envelopeResponses)(
      'describes %s %s %i with the stable application error envelope, narrowed to its codes',
      (method, path, status, messages) => {
        const schema = responseOf(method, path, status)?.content?.[
          'application/json'
        ]?.schema as
          | {
              allOf?: Array<{
                $ref?: string;
                properties?: {
                  error?: { properties?: { code?: { enum?: string[] } } };
                };
              }>;
            }
          | undefined;

        expect(schema?.allOf?.[0]).toEqual({
          $ref: '#/components/schemas/ApplicationErrorEnvelopeDto',
        });
        expect(
          [
            ...(schema?.allOf?.[1]?.properties?.error?.properties?.code?.enum ??
              []),
          ].sort(),
        ).toEqual(Object.keys(messages).sort());
      },
    );

    it.each(envelopeResponses)(
      'gives %s %s %i one example per code, and per validation field, with fixed messages',
      (method, path, status, messages, details = {}) => {
        const media = responseOf(method, path, status)?.content?.[
          'application/json'
        ] as { examples?: Record<string, { value?: unknown }> } | undefined;

        expect(
          Object.values(media?.examples ?? {}).map((example) => example.value),
        ).toEqual(
          Object.entries(messages).flatMap(([code, message]) =>
            code === 'VALIDATION_FAILED'
              ? Object.entries(details).map(([field, detail]) => ({
                  error: {
                    code,
                    message,
                    details: [{ field, message: detail }],
                  },
                }))
              : [{ error: { code, message } }],
          ),
        );
      },
    );

    const isUnauthorized = ([, , status]: EnvelopeResponse) => status === 401;

    it.each(envelopeResponses.filter(isUnauthorized))(
      'lists the Bearer challenge header on %s %s %i',
      (method, path, status) => {
        const header = responseOf(method, path, status)?.headers?.[
          'WWW-Authenticate'
        ];

        expect(header?.description).toEqual(
          expect.stringMatching(/challenge/i),
        );
        expect(header?.schema).toEqual({
          type: 'string',
          enum: ['Bearer realm="huddle"'],
        });
        expect(header).not.toHaveProperty('example');
      },
    );

    // A guard rather than RED evidence: only a 401 carries the challenge.
    it.each(envelopeResponses.filter((entry) => !isUnauthorized(entry)))(
      'lists no response header on %s %s %i',
      (method, path, status) => {
        expect(responseOf(method, path, status)?.headers).toBeUndefined();
      },
    );

    it.each(errorStatuses)(
      'describes exactly the contract error statuses for %s %s',
      (method, path, statuses) => {
        const described = Object.keys(
          document.paths[path]?.[method]?.responses ?? {},
        )
          .filter((status) => status.startsWith('4') || status.startsWith('5'))
          .sort();

        expect(described).toEqual(statuses.map(String).sort());
      },
    );

    it.each(triples)(
      'narrows the transitional error schema of %s %s to status %i',
      (method, path, status) => {
        expect(
          responseOf(method, path, status)?.content?.['application/json']
            ?.schema,
        ).toEqual({
          allOf: [
            { $ref: '#/components/schemas/TransitionalIdentityErrorDto' },
            {
              type: 'object',
              properties: {
                statusCode: { type: 'integer', enum: [status] },
              },
            },
          ],
        });
      },
    );

    it.each<[string, string, number, RegExp]>([
      ['post', '/auth/register', 400, /validation/i],
      ['post', '/auth/register', 409, /already registered/i],
      ['post', '/auth/register', 500, /unexpected/i],
      // Exact: a malformed token is now a 400 situation of its own.
      [
        'get',
        '/auth/verify',
        400,
        /^The verification token is absent, empty or repeated, or it is unknown, expired or already used\.$/,
      ],
      // Exact: the unverified email is no longer a 401 situation.
      ['post', '/auth/login', 401, /^The email or password is invalid\.$/],
      ['post', '/auth/login', 403, /not verified/i],
      // Exact: a missing refresh token fails validation (400), not this 401.
      [
        'post',
        '/auth/refresh',
        401,
        /^The refresh token is unknown, expired, revoked or reused, or its user no longer exists\.$/,
      ],
      // Exact: a refresh token of another user is no longer a 401 situation.
      [
        'post',
        '/auth/logout',
        401,
        /^The access token is missing or unusable\.$/,
      ],
      ['post', '/auth/logout', 403, /another user/i],
      ['get', '/auth/oauth/google/callback', 401, /safely linked/i],
      ['get', '/auth/oauth/github/callback', 401, /safely linked/i],
      ['get', '/auth/oauth/google', 401, /provider result/i],
      ['get', '/auth/oauth/github', 401, /provider result/i],
      ['get', '/auth/oauth/google', 500, /unexpected/i],
      ['get', '/auth/oauth/github', 500, /unexpected/i],
      ['get', '/users/me', 401, /expired/i],
    ])(
      'states the contract situation of %s %s for status %i',
      (method, path, status, situation) => {
        expect(responseOf(method, path, status)?.description).toEqual(
          expect.stringMatching(situation),
        );
      },
    );

    it('gives no transitional error response an example', () => {
      for (const [method, path, status] of triples) {
        const media = responseOf(method, path, status)?.content?.[
          'application/json'
        ];

        expect(media).toBeDefined();
        expect(media).not.toHaveProperty('example');
        expect(media).not.toHaveProperty('examples');
      }
    });

    it('describes the framework-generated error body without making it the stable envelope', () => {
      const schema = schemaOf('TransitionalIdentityErrorDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'message',
        'statusCode',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'error',
        'message',
        'statusCode',
      ]);
      expect(schema.properties?.statusCode?.type).toBe('integer');
      expect(schema.properties?.error?.type).toBe('string');
      expect(schema.properties?.message?.oneOf).toEqual([
        { type: 'string' },
        { type: 'array', items: { type: 'string' } },
      ]);
    });

    it('says in the schema that the body is transitional, descriptive and not the stable envelope', () => {
      const description = schemaOf('TransitionalIdentityErrorDto').description;

      expect(description).toEqual(
        expect.stringMatching(/framework-generated/i),
      );
      expect(description).toEqual(expect.stringMatching(/transitional/i));
      expect(description).toEqual(
        expect.stringMatching(/not the stable application error envelope/i),
      );
      expect(description).toEqual(
        expect.stringMatching(/must not branch on message/i),
      );
    });

    // A guard rather than RED evidence: it already holds.
    it('presents no transitional error response with the stable application error envelope', () => {
      for (const [method, path, status] of triples) {
        expect(JSON.stringify(responseOf(method, path, status))).not.toContain(
          'ApplicationError',
        );
      }
    });
  });

  describe('transitional behavior', () => {
    it('marks verificationToken as transitional and says when it goes away', () => {
      const description =
        schemaOf('RegisteredUserDto').properties?.verificationToken
          ?.description;

      expect(description).toEqual(expect.stringMatching(/^Transitional:/));
      expect(description).toEqual(expect.stringMatching(/email delivery/i));
      expect(description).toEqual(expect.stringMatching(/removed/i));
    });

    it('marks the Free tier as transitional and names its replacement owner', () => {
      const description =
        schemaOf('CurrentUserDto').properties?.tier?.description;

      expect(description).toEqual(expect.stringMatching(/^Transitional:/));
      expect(description).toEqual(expect.stringMatching(/hardcoded/i));
      expect(description).toEqual(expect.stringMatching(/Billing/));
    });

    it.each([
      ['post', '/auth/register'],
      ['get', '/users/me'],
    ])('says that %s %s is a transitional operation', (method, path) => {
      expect(document.paths[path]?.[method]?.description).toEqual(
        expect.stringMatching(/transitional/i),
      );
    });

    // A guard rather than RED evidence: the fields are still returned today,
    // so they are marked transitional in words, not deprecated.
    it('does not mark the transitional operations or fields as deprecated', () => {
      expect(
        document.paths['/auth/register']?.post?.deprecated,
      ).toBeUndefined();
      expect(document.paths['/users/me']?.get?.deprecated).toBeUndefined();
      expect(
        schemaOf('RegisteredUserDto').properties?.verificationToken,
      ).not.toHaveProperty('deprecated');
      expect(schemaOf('CurrentUserDto').properties?.tier).not.toHaveProperty(
        'deprecated',
      );
    });
  });

  describe('parameters', () => {
    it('describes verify with exactly one required string token query parameter', () => {
      const parameters = document.paths['/auth/verify']?.get?.parameters ?? [];

      expect(parameters).toHaveLength(1);
      expect(parameters[0]).toMatchObject({
        name: 'token',
        in: 'query',
        required: true,
      });
      expect(parameters[0]?.schema?.type).toBe('string');
    });

    it('describes the verify token as the verification token, without an example', () => {
      const [token] = document.paths['/auth/verify']?.get?.parameters ?? [];

      expect(token?.description).toMatch(/verification token/i);
      expect(token).not.toHaveProperty('example');
      expect(token?.schema).not.toHaveProperty('example');
    });

    // A guard rather than RED evidence: it already holds.
    it.each([
      ['post', '/auth/register'],
      ['post', '/auth/login'],
      ['post', '/auth/refresh'],
      ['post', '/auth/logout'],
      ['get', '/auth/oauth/google'],
      ['get', '/auth/oauth/google/callback'],
      ['get', '/auth/oauth/github'],
      ['get', '/auth/oauth/github/callback'],
      ['get', '/users/me'],
    ])('declares no parameters for %s %s', (method, path) => {
      expect(document.paths[path]?.[method]?.parameters ?? []).toEqual([]);
    });
  });

  describe('request bodies', () => {
    const bodies: Array<[string, string]> = [
      ['/auth/register', 'RegisterUserDto'],
      ['/auth/login', 'LoginUserDto'],
      ['/auth/refresh', 'RefreshTokenDto'],
      ['/auth/logout', 'LogoutDto'],
    ];

    it.each(bodies)(
      'describes post %s as a required JSON %s',
      (path, schemaName) => {
        const requestBody = document.paths[path]?.post?.requestBody;

        expect(requestBody?.required).toBe(true);
        expect(Object.keys(requestBody?.content ?? {})).toEqual([
          'application/json',
        ]);
        expect(requestBody?.content?.['application/json']?.schema).toEqual({
          $ref: `#/components/schemas/${schemaName}`,
        });
      },
    );

    it('describes RegisterUserDto with its three required, validated fields', () => {
      const schema = schemaOf('RegisterUserDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'displayName',
        'email',
        'password',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'displayName',
        'email',
        'password',
      ]);
      expect(schema.properties?.email).toEqual(
        expect.objectContaining({ type: 'string', format: 'email' }),
      );
      expect(schema.properties?.password).toEqual(
        expect.objectContaining({ type: 'string', minLength: 8 }),
      );
      expect(schema.properties?.displayName).toEqual(
        expect.objectContaining({
          type: 'string',
          minLength: 1,
          maxLength: 50,
        }),
      );
    });

    it('says that the displayName limits apply after trimming', () => {
      expect(
        schemaOf('RegisterUserDto').properties?.displayName?.description,
      ).toEqual(expect.stringMatching(/after trimming/i));
    });

    it('describes LoginUserDto with a required email and a plain string password', () => {
      const schema = schemaOf('LoginUserDto');

      expect(schema.type).toBe('object');
      expect([...(schema.required ?? [])].sort()).toEqual([
        'email',
        'password',
      ]);
      expect(Object.keys(schema.properties ?? {}).sort()).toEqual([
        'email',
        'password',
      ]);
      expect(schema.properties?.email).toEqual(
        expect.objectContaining({ type: 'string', format: 'email' }),
      );
      expect(schema.properties?.password).toEqual(
        expect.objectContaining({ type: 'string' }),
      );
      expect(schema.properties?.password).not.toHaveProperty('minLength');
    });

    it.each(['RefreshTokenDto', 'LogoutDto'])(
      'describes %s with one required refreshToken string',
      (schemaName) => {
        const schema = schemaOf(schemaName);

        expect(schema.type).toBe('object');
        expect(schema.required).toEqual(['refreshToken']);
        expect(Object.keys(schema.properties ?? {})).toEqual(['refreshToken']);
        expect(schema.properties?.refreshToken).toEqual(
          expect.objectContaining({ type: 'string' }),
        );
      },
    );

    it('carries no example on any credential or token property', () => {
      for (const schemaName of [
        'RegisterUserDto',
        'LoginUserDto',
        'RefreshTokenDto',
        'LogoutDto',
      ]) {
        const properties = schemaOf(schemaName).properties ?? {};

        for (const name of ['email', 'password', 'refreshToken']) {
          if (name in properties) {
            expect(properties[name]).not.toHaveProperty('example');
          }
        }
      }
    });
  });
});
