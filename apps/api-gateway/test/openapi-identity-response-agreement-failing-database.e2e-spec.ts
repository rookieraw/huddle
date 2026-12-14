import { StartedPostgreSqlContainer } from '@testcontainers/postgresql';
import { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { applyPlaceholderIdentityEnvironment } from './support/placeholder-identity-environment';
import {
  createIdentityApp,
  identityUserFlows,
  startIdentityDatabase,
} from './support/identity-test-application';
import {
  distinctSorted,
  expectResponseAgreement,
  fetchDocument,
  OpenApiDocument,
  responseKey,
  Scenario,
} from './support/identity-response-agreement';
import { failingDatabaseAgreementResponses } from './support/identity-response-agreement-manifest';

// A pooled connection to this address is refused at once, so an operation that
// needs the database finds it unavailable.
const unreachableDatabaseUrl = 'postgresql://nobody:nobody@127.0.0.1:1/none';

// A database without Identity's tables, so an operation that needs the
// database fails with an unexpected error.
const noTablesDatabase = 'no_tables';

// Several applications. This file sends no OAuth request, so Passport's global
// registry, which keeps the strategies of the last application built, does not
// matter here.
describe('Identity OpenAPI response agreement, failing database (e2e)', () => {
  let container: StartedPostgreSqlContainer;
  let healthyApp: NestExpressApplication;
  let unreachableApp: NestExpressApplication;
  let noTablesApp: NestExpressApplication;
  let document: OpenApiDocument;
  let restoreEnvironment: () => void;

  // The healthy application only sets up accounts and tokens.
  const healthyApi = () => request(healthyApp.getHttpServer());
  const { password, nextEmail, loggedInUser } = identityUserFlows(
    healthyApi,
    'agreement-failing',
  );

  // The same five requests, sent to each failing application.
  const databaseRequests = (
    failingApi: () => ReturnType<typeof request>,
    outcome: string,
    status: number,
  ): Scenario[] => [
    {
      name: `register reports ${outcome}`,
      method: 'post',
      template: '/auth/register',
      status,
      perform: () =>
        failingApi()
          .post('/auth/register')
          .send({ email: nextEmail(), password, displayName: 'Ada Lovelace' }),
    },
    {
      name: `verify reports ${outcome}`,
      method: 'get',
      template: '/auth/verify',
      status,
      perform: () =>
        failingApi().get('/auth/verify').query({ token: 'any-token' }),
    },
    {
      name: `login reports ${outcome}`,
      method: 'post',
      template: '/auth/login',
      status,
      perform: () =>
        failingApi().post('/auth/login').send({ email: nextEmail(), password }),
    },
    {
      name: `refresh reports ${outcome}`,
      method: 'post',
      template: '/auth/refresh',
      status,
      perform: () =>
        failingApi()
          .post('/auth/refresh')
          .send({ refreshToken: 'any-refresh-token' }),
    },
    {
      name: `logout reports ${outcome}`,
      method: 'post',
      template: '/auth/logout',
      status,
      perform: async () => {
        // The access token comes from the healthy application; checking it
        // needs no database.
        const user = await loggedInUser();

        return failingApi()
          .post('/auth/logout')
          .set('Authorization', `Bearer ${user.accessToken}`)
          .send({ refreshToken: user.refreshToken });
      },
    },
  ];

  const scenarios: Scenario[] = [
    ...databaseRequests(
      () => request(unreachableApp.getHttpServer()),
      'an unavailable database',
      503,
    ),
    ...databaseRequests(
      () => request(noTablesApp.getHttpServer()),
      'an unexpected failure',
      500,
    ),
  ];

  beforeAll(async () => {
    restoreEnvironment = applyPlaceholderIdentityEnvironment();
    container = await startIdentityDatabase();
    healthyApp = await createIdentityApp(container.getConnectionUri(), {
      documentation: true,
    });
    // Their failures are intended, so Nest's error logging stays off.
    unreachableApp = await createIdentityApp(unreachableDatabaseUrl, {
      logger: false,
    });
    noTablesApp = await createIdentityApp(await createNoTablesDatabase(), {
      logger: false,
    });
    document = await fetchDocument(healthyApp);
  }, 60000);

  afterAll(async () => {
    await noTablesApp.close();
    await unreachableApp.close();
    await healthyApp.close();
    await container.stop();
    restoreEnvironment();
  });

  it.each(scenarios)('$name', (scenario) =>
    expectResponseAgreement(document, scenario),
  );

  it('arranges exactly the responses its manifest entry declares', () => {
    expect(distinctSorted(scenarios.map(responseKey))).toEqual(
      distinctSorted(failingDatabaseAgreementResponses),
    );
  });

  /** Creates an empty database next to Identity's and returns its URL. */
  async function createNoTablesDatabase(): Promise<string> {
    const { exitCode, output } = await container.exec([
      'psql',
      '-U',
      container.getUsername(),
      '-d',
      container.getDatabase(),
      '-c',
      `CREATE DATABASE ${noTablesDatabase}`,
    ]);

    if (exitCode !== 0) {
      throw new Error(`Creating the database without tables failed: ${output}`);
    }

    const url = new URL(container.getConnectionUri());
    url.pathname = `/${noTablesDatabase}`;
    return url.toString();
  }
});
