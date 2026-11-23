import { User } from '../../domain/user.entity';
import { DisplayName } from '../../domain/value-objects/display-name.vo';
import { InMemoryUserRepository } from '../../test-support/in-memory-user.repository';
import { EmailNotVerifiedError } from '../errors/email-not-verified.error';
import { InvalidCredentialsError } from '../errors/invalid-credentials.error';
import { LoginUserUseCase } from './login-user.use-case';

async function createVerifiedUser(
  repository: InMemoryUserRepository,
  email: string,
  password: string,
): Promise<User> {
  const { user } = await User.register(
    email,
    password,
    DisplayName.create('Test User'),
  );
  user.verifyEmail();
  await repository.save(user);
  return user;
}

describe('LoginUserUseCase', () => {
  it('returns the authenticated user for correct credentials on a verified account', async () => {
    const repository = new InMemoryUserRepository();
    await createVerifiedUser(
      repository,
      'ada@example.com',
      'correct-horse-battery',
    );
    const useCase = new LoginUserUseCase(repository);

    const user = await useCase.execute(
      'ada@example.com',
      'correct-horse-battery',
    );

    expect(user.getEmail()).toBe('ada@example.com');
  });

  it('rejects a non-existent email', async () => {
    const repository = new InMemoryUserRepository();
    const useCase = new LoginUserUseCase(repository);

    await expect(
      useCase.execute('nobody@example.com', 'whatever-password'),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('rejects an incorrect password', async () => {
    const repository = new InMemoryUserRepository();
    await createVerifiedUser(
      repository,
      'ada@example.com',
      'correct-horse-battery',
    );
    const useCase = new LoginUserUseCase(repository);

    await expect(
      useCase.execute('ada@example.com', 'wrong-password'),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('rejects a missing email and a wrong password with the same error', async () => {
    const repository = new InMemoryUserRepository();
    await createVerifiedUser(
      repository,
      'ada@example.com',
      'correct-horse-battery',
    );
    const useCase = new LoginUserUseCase(repository);

    const missingEmailAttempt = useCase.execute(
      'nobody@example.com',
      'whatever',
    );
    const wrongPasswordAttempt = useCase.execute(
      'ada@example.com',
      'wrong-password',
    );

    await expect(missingEmailAttempt).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
    await expect(wrongPasswordAttempt).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
  });

  it('rejects a correct password on an unverified account', async () => {
    const repository = new InMemoryUserRepository();
    const { user } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    await repository.save(user);
    const useCase = new LoginUserUseCase(repository);

    await expect(
      useCase.execute('ada@example.com', 'correct-horse-battery'),
    ).rejects.toBeInstanceOf(EmailNotVerifiedError);
  });

  it('rejects login for an OAuth-only account', async () => {
    const repository = new InMemoryUserRepository();
    const { user } = User.registerViaOAuth(
      'ada@example.com',
      'google',
      'google-sub-123',
    );
    await repository.save(user);
    const useCase = new LoginUserUseCase(repository);

    await expect(
      useCase.execute('ada@example.com', 'any-password'),
    ).rejects.toBeInstanceOf(InvalidCredentialsError);
  });
});
