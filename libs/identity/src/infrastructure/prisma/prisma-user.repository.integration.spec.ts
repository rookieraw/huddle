import { execSync } from 'node:child_process';
import {
  PostgreSqlContainer,
  StartedPostgreSqlContainer,
} from '@testcontainers/postgresql';
import { PrismaPg } from '@prisma/adapter-pg';
import { Prisma, PrismaClient } from './generated/client';
import { User } from '../../domain/user.entity';
import { DisplayName } from '../../domain/value-objects/display-name.vo';
import { UserDirectoryApi } from '../../application/apis/user-directory-api';
import { DependencyUnavailableError } from '../../application/errors/dependency-unavailable.error';
import { EmailAlreadyRegisteredError } from '../../application/errors/email-already-registered.error';
import { PrismaUserRepository } from './prisma-user.repository';

// A connection to this address is refused at once.
const refusedDatabaseUrl = 'postgresql://nobody:nobody@127.0.0.1:1/none';

describe('PrismaUserRepository (integration)', () => {
  let container: StartedPostgreSqlContainer;
  let prisma: PrismaClient;
  let repository: PrismaUserRepository;

  beforeAll(async () => {
    container = await new PostgreSqlContainer('postgres:17-alpine').start();
    const connectionString = container.getConnectionUri();

    execSync(
      'pnpm exec prisma db push --schema=./src/infrastructure/prisma/schema.prisma',
      {
        env: { ...process.env, DATABASE_URL: connectionString },
        stdio: 'inherit',
      },
    );

    const adapter = new PrismaPg({ connectionString });
    prisma = new PrismaClient({ adapter });
    repository = new PrismaUserRepository(prisma);
  }, 60000);

  afterAll(async () => {
    await prisma.$disconnect();
    await container.stop();
  });

  afterEach(async () => {
    await prisma.user.deleteMany();
  });

  it('returns null when no user exists with the given email', async () => {
    const found = await repository.findByEmail('nobody@example.com');

    expect(found).toBeNull();
  });

  it('persists a new user and retrieves it by email', async () => {
    const { user } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );

    await repository.save(user);
    const found = await repository.findByEmail('ada@example.com');

    expect(found?.id).toBe(user.id);
    expect(found?.getEmail()).toBe('ada@example.com');
    expect(found?.isEmailVerified()).toBe(false);
  });

  it('round-trips the display name so it survives persistence and reload', async () => {
    const { user } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );

    await repository.save(user);
    const found = await repository.findByEmail('ada@example.com');

    expect(found?.getDisplayName()).toBe('Ada Lovelace');
  });

  it('round-trips the password hash so verifyPassword still works after reload', async () => {
    const { user } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    await repository.save(user);

    const found = await repository.findByEmail('ada@example.com');

    await expect(found!.verifyPassword('correct-horse-battery')).resolves.toBe(
      true,
    );
  });

  it('rejects a second user with an email that is already stored as already registered', async () => {
    const { user: first } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    const { user: second } = await User.register(
      'ada@example.com',
      'another-password',
      DisplayName.create('Ada Byron'),
    );
    await repository.save(first);

    await expect(repository.save(second)).rejects.toBeInstanceOf(
      EmailAlreadyRegisteredError,
    );
  });

  it('rejects the losing save of two overlapping registrations for one email as already registered', async () => {
    const { user: winner } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    const { user: loser } = await User.register(
      'ada@example.com',
      'another-password',
      DisplayName.create('Ada Byron'),
    );

    const { losingSave } = await prisma.$transaction(
      async (tx) => {
        // The winner's row stays uncommitted until the losing save waits on it.
        await tx.user.create({
          data: {
            id: winner.id,
            email: winner.getEmail(),
            displayName: winner.getDisplayName(),
          },
        });
        const losingSave = repository
          .save(loser)
          .catch((error: unknown) => error);

        await waitForBackendWaitingOnLock();

        return { losingSave };
      },
      { timeout: 20000 },
    );

    expect(await losingSave).toBeInstanceOf(EmailAlreadyRegisteredError);
    expect((await repository.findByEmail('ada@example.com'))?.id).toBe(
      winner.id,
    );
  });

  it('leaves a unique violation on another user column untranslated', async () => {
    const userWithToken = (id: string, email: string) =>
      User.reconstitute({
        id,
        email,
        passwordHash: null,
        emailVerified: false,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        oauthProviders: [],
        verificationToken: 'shared-verification-token',
        verificationTokenExpiresAt: new Date('2026-01-02T00:00:00.000Z'),
        displayName: 'Ada Lovelace',
      });
    await repository.save(userWithToken('user-ada', 'ada@example.com'));

    const saving = repository.save(
      userWithToken('user-grace', 'grace@example.com'),
    );

    await expect(saving).rejects.toBeInstanceOf(
      Prisma.PrismaClientKnownRequestError,
    );
    await expect(saving).rejects.toMatchObject({ code: 'P2002' });
  });

  it('persists an OAuth-registered user with no password hash', async () => {
    const { user } = User.registerViaOAuth(
      'grace@example.com',
      'google',
      'google-sub-789',
    );

    await repository.save(user);
    const found = await repository.findByEmail('grace@example.com');

    expect(found?.getPasswordHash()).toBeNull();
    expect(found?.getOAuthProviderId('google')).toBe('google-sub-789');
    expect(found?.isEmailVerified()).toBe(true);
  });

  it('round-trips the fallback display name for an OAuth-registered user with no provider name', async () => {
    const { user } = User.registerViaOAuth(
      'grace@example.com',
      'google',
      'google-sub-789',
    );

    await repository.save(user);
    const found = await repository.findByEmail('grace@example.com');

    expect(found?.getDisplayName()).toBe(user.getDisplayName());
  });

  it('round-trips multiple linked OAuth providers on the same user', async () => {
    const { user } = User.registerViaOAuth(
      'grace@example.com',
      'google',
      'google-sub-789',
    );
    user.linkOAuthProvider('github', 'github-id-321');
    await repository.save(user);

    const found = await repository.findByEmail('grace@example.com');
    const sortByProvider = (a: { provider: string }, b: { provider: string }) =>
      a.provider.localeCompare(b.provider);

    expect(found?.getOAuthProviders().sort(sortByProvider)).toEqual(
      [
        { provider: 'github', providerId: 'github-id-321' },
        { provider: 'google', providerId: 'google-sub-789' },
      ].sort(sortByProvider),
    );
  });

  it('returns null when no user has the given provider/providerId linked', async () => {
    const found = await repository.findByOAuthProvider(
      'google',
      'nonexistent-sub',
    );

    expect(found).toBeNull();
  });

  it('finds a user by their linked OAuth provider identity', async () => {
    const { user } = User.registerViaOAuth(
      'ivy@example.com',
      'google',
      'google-sub-555',
    );
    await repository.save(user);

    const found = await repository.findByOAuthProvider(
      'google',
      'google-sub-555',
    );

    expect(found?.id).toBe(user.id);
    expect(found?.getEmail()).toBe('ivy@example.com');
  });

  it('does not match a providerId under the wrong provider', async () => {
    const { user } = User.registerViaOAuth(
      'ivy@example.com',
      'google',
      'google-sub-555',
    );
    await repository.save(user);

    const found = await repository.findByOAuthProvider(
      'github',
      'google-sub-555',
    );

    expect(found).toBeNull();
  });

  it('returns minimal profile projections for requested existing users in a batch lookup', async () => {
    const ada = User.reconstitute({
      id: 'user-ada',
      email: 'ada@example.com',
      passwordHash: null,
      emailVerified: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      oauthProviders: [],
      verificationToken: null,
      verificationTokenExpiresAt: null,
      displayName: 'Ada Lovelace',
    });
    const grace = User.reconstitute({
      id: 'user-grace',
      email: 'grace@example.com',
      passwordHash: null,
      emailVerified: true,
      createdAt: new Date('2026-01-02T00:00:00.000Z'),
      oauthProviders: [],
      verificationToken: null,
      verificationTokenExpiresAt: null,
      displayName: 'Grace Hopper',
    });
    await repository.save(ada);
    await repository.save(grace);

    const profiles = await repository.findProfilesByIds([
      'user-ada',
      'missing-user',
      'user-grace',
    ]);
    const byUserId = (a: { userId: string }, b: { userId: string }) =>
      a.userId.localeCompare(b.userId);

    expect(profiles.sort(byUserId)).toEqual(
      [
        { userId: 'user-ada', displayName: 'Ada Lovelace' },
        { userId: 'user-grace', displayName: 'Grace Hopper' },
      ].sort(byUserId),
    );
  });

  it('supports directory existence checks against persisted users', async () => {
    const user = User.reconstitute({
      id: 'user-123',
      email: 'ada@example.com',
      passwordHash: null,
      emailVerified: true,
      createdAt: new Date('2026-01-01T00:00:00.000Z'),
      oauthProviders: [],
      verificationToken: null,
      verificationTokenExpiresAt: null,
      displayName: 'Ada Lovelace',
    });
    await repository.save(user);
    const directoryApi = new UserDirectoryApi(repository);

    await expect(directoryApi.userExists('user-123')).resolves.toBe(true);
    await expect(directoryApi.userExists('missing-user')).resolves.toBe(false);
  });

  describe('when the database is unavailable', () => {
    it.each<[string, (repository: PrismaUserRepository) => Promise<unknown>]>([
      ['findByEmail', (r) => r.findByEmail('ada@example.com')],
      ['findByVerificationToken', (r) => r.findByVerificationToken('token')],
      ['findById', (r) => r.findById('user-123')],
      ['findProfilesByIds', (r) => r.findProfilesByIds(['user-123'])],
      [
        'findByOAuthProvider',
        (r) => r.findByOAuthProvider('google', 'google-sub-123'),
      ],
      [
        'save',
        (r) =>
          r.save(
            User.registerViaOAuth('ada@example.com', 'google', 'google-sub-123')
              .user,
          ),
      ],
    ])(
      'reports %s on a refused connection as dependency unavailable',
      async (_method, call) => {
        await withRepositoryAt(refusedDatabaseUrl, async (unreachable) => {
          await expect(call(unreachable)).rejects.toBeInstanceOf(
            DependencyUnavailableError,
          );
        });
      },
    );

    it('reports a role over its connection limit as dependency unavailable', async () => {
      await prisma.$executeRawUnsafe(
        "CREATE ROLE limited LOGIN PASSWORD 'limited' CONNECTION LIMIT 0",
      );

      await withRepositoryAt(
        connectionUriAs('limited', 'limited'),
        async (limited) => {
          await expect(
            limited.findByEmail('ada@example.com'),
          ).rejects.toBeInstanceOf(DependencyUnavailableError);
        },
      );
    });

    it('reports a connection lost during a query as dependency unavailable', async () => {
      await prisma.$transaction(
        async (tx) => {
          // The lookup waits on the lock until its backend is terminated.
          await tx.$executeRaw`LOCK TABLE identity.users IN ACCESS EXCLUSIVE MODE`;
          const lookup = repository
            .findByEmail('ada@example.com')
            .catch((error: unknown) => error);

          const waiting = await waitForBackendWaitingOnLock();
          await prisma.$queryRaw`SELECT pg_terminate_backend(${waiting}::int)`;

          expect(await lookup).toBeInstanceOf(DependencyUnavailableError);
        },
        { timeout: 20000 },
      );
    });

    it('leaves a failed authentication untranslated', async () => {
      await withRepositoryAt(
        connectionUriAs(container.getUsername(), 'wrong-password'),
        async (rejected) => {
          const lookup = rejected.findByEmail('ada@example.com');

          await expect(lookup).rejects.toBeInstanceOf(
            Prisma.PrismaClientKnownRequestError,
          );
          await expect(lookup).rejects.toMatchObject({ code: 'P1000' });
        },
      );
    });

    async function withRepositoryAt(
      connectionString: string,
      use: (repository: PrismaUserRepository) => Promise<void>,
    ): Promise<void> {
      const client = new PrismaClient({
        adapter: new PrismaPg({ connectionString }),
      });
      try {
        await use(new PrismaUserRepository(client));
      } finally {
        await client.$disconnect();
      }
    }

    function connectionUriAs(username: string, password: string): string {
      const url = new URL(container.getConnectionUri());
      url.username = username;
      url.password = password;
      return url.toString();
    }
  });

  // Returns the process id of the first other backend that waits on a lock.
  async function waitForBackendWaitingOnLock(): Promise<number> {
    for (let attempt = 0; attempt < 50; attempt += 1) {
      const waiting = await prisma.$queryRaw<{ pid: number }[]>`
        SELECT pid FROM pg_stat_activity
        WHERE wait_event_type = 'Lock' AND pid <> pg_backend_pid()`;
      if (waiting.length > 0) {
        return waiting[0].pid;
      }
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
    throw new Error('No query waited on a lock.');
  }
});
