import { execSync } from 'node:child_process';
import path from 'node:path';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { LoggerService } from '@nestjs/common';
import { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../../src/app.module';
import { setupApiDocumentation } from '../../src/interface/http/api-documentation/setup-api-documentation';
import { ApiValidationPipe } from '../../src/interface/http/api-validation.pipe';

// Shared setup for the end-to-end specs that exercise Identity routes against
// real PostgreSQL.

export type RegisteredUser = {
  id: string;
  email: string;
  password: string;
  verificationToken: string;
};

export type Tokens = { accessToken: string; refreshToken: string };

/** Starts PostgreSQL and creates Identity's tables. */
export async function startIdentityDatabase(): Promise<StartedPostgreSqlContainer> {
  const container = await new PostgreSqlContainer('postgres:17-alpine').start();

  execSync(
    'pnpm exec prisma db push --schema=./src/infrastructure/prisma/schema.prisma',
    {
      cwd: path.resolve(__dirname, '../../../../libs/identity'),
      env: { ...process.env, DATABASE_URL: container.getConnectionUri() },
      stdio: 'inherit',
    },
  );

  return container;
}

/**
 * Builds and initializes the gateway against the given database, with the
 * global validation pipe that `main.ts` installs. Only the connection string
 * differs between applications.
 */
export async function createIdentityApp(
  databaseUrl: string,
  options: { documentation?: boolean; logger?: false | LoggerService } = {},
): Promise<NestExpressApplication> {
  const previousDatabaseUrl = process.env.DATABASE_URL;

  process.env.DATABASE_URL = databaseUrl;

  try {
    const moduleFixture = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    const app = moduleFixture.createNestApplication<NestExpressApplication>(
      options.logger === undefined ? undefined : { logger: options.logger },
    );

    app.useGlobalPipes(new ApiValidationPipe());

    if (options.documentation) {
      setupApiDocumentation(app, 'true');
    }

    await app.init();

    return app;
  } finally {
    if (previousDatabaseUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = previousDatabaseUrl;
    }
  }
}

/** Account setup through the public routes of a healthy application. */
export function identityUserFlows(
  api: () => ReturnType<typeof request>,
  emailPrefix: string,
) {
  let counter = 0;
  const password = 'correct-horse-battery';

  const nextEmail = (): string => {
    counter += 1;

    return `${emailPrefix}-${counter}-${Date.now()}@example.com`;
  };

  const registerUser = async (): Promise<RegisteredUser> => {
    const email = nextEmail();
    const response = await api()
      .post('/auth/register')
      .send({ email, password, displayName: 'Ada Lovelace' })
      .expect(201);
    const body = response.body as { id: string; verificationToken: string };

    return {
      id: body.id,
      email,
      password,
      verificationToken: body.verificationToken,
    };
  };

  const verifiedUser = async (): Promise<RegisteredUser> => {
    const user = await registerUser();

    await api()
      .get('/auth/verify')
      .query({ token: user.verificationToken })
      .expect(200);

    return user;
  };

  const loggedInUser = async (): Promise<RegisteredUser & Tokens> => {
    const user = await verifiedUser();
    const response = await api()
      .post('/auth/login')
      .send({ email: user.email, password: user.password })
      .expect(200);

    return { ...user, ...(response.body as Tokens) };
  };

  return { password, nextEmail, registerUser, verifiedUser, loggedInUser };
}
