import { User } from '../../domain/user.entity';
import { OAuthAuthenticationFailedError } from '../errors/oauth-authentication-failed.error';
import { DisplayName } from '../../domain/value-objects/display-name.vo';
import { InMemoryUserRepository } from '../../test-support/in-memory-user.repository';
import { OAuthLoginUseCase } from './oauth-login.use-case';

describe('OAuthLoginUseCase', () => {
  it('registers a brand-new user when neither provider nor email match', async () => {
    const repository = new InMemoryUserRepository();
    const useCase = new OAuthLoginUseCase(repository);

    const user = await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    expect(user.getEmail()).toBe('ada@example.com');
    expect(user.getOAuthProviderId('google')).toBe('google-sub-123');
    expect(user.isEmailVerified()).toBe(true);
  });

  it('persists the newly registered user', async () => {
    const repository = new InMemoryUserRepository();
    const useCase = new OAuthLoginUseCase(repository);

    const user = await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    await expect(repository.findByEmail('ada@example.com')).resolves.toBe(user);
  });

  it('returns the existing user on a repeat login with the same provider identity', async () => {
    const repository = new InMemoryUserRepository();
    const useCase = new OAuthLoginUseCase(repository);
    const firstLogin = await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    const secondLogin = await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    expect(secondLogin.id).toBe(firstLogin.id);
  });

  it('does not write anything when the provider identity already matches', async () => {
    const repository = new InMemoryUserRepository();
    const useCase = new OAuthLoginUseCase(repository);
    await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });
    const saveSpy = jest.spyOn(repository, 'save');

    await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('links the provider to an existing password-based account with a verified-matching email', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    existing.verifyEmail(); // account must already be verified for linking to be trustworthy
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    const user = await useCase.execute({
      provider: 'google',
      providerId: 'google-sub-123',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    expect(user.id).toBe(existing.id);
    expect(user.getOAuthProviderId('google')).toBe('google-sub-123');
    expect(user.getPasswordHash()).not.toBeNull();
  });

  it('links a second provider to an account that already has one linked', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = User.registerViaOAuth(
      'ada@example.com',
      'google',
      'google-sub-123',
    );
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    const user = await useCase.execute({
      provider: 'github',
      providerId: 'github-id-456',
      email: 'ada@example.com',
      emailVerifiedByProvider: true,
    });

    expect(user.id).toBe(existing.id);
    expect(user.getOAuthProviderId('google')).toBe('google-sub-123');
    expect(user.getOAuthProviderId('github')).toBe('github-id-456');
  });

  it('rejects linking when the provider does not assert the email is verified', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    await expect(
      useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: false,
      }),
    ).rejects.toBeInstanceOf(OAuthAuthenticationFailedError);
  });

  it('rejects linking when the existing account itself has never been verified, even if the provider asserts a verified email', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    // deliberately not verified — guards against pre-hijacking: an attacker
    // registering a victim's email with a password they never verify
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    await expect(
      useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
      }),
    ).rejects.toBeInstanceOf(OAuthAuthenticationFailedError);
  });

  it('does not modify the existing account when rejecting a link to an unverified account', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    await useCase
      .execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
      })
      .catch(() => {});

    expect(existing.getOAuthProviderId('google')).toBeNull();
  });

  it('does not modify the existing account when rejecting an unverified-email link attempt', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = await User.register(
      'ada@example.com',
      'correct-horse-battery',
      DisplayName.create('Ada Lovelace'),
    );
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    await useCase
      .execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: false,
      })
      .catch(() => {});

    expect(existing.getOAuthProviderId('google')).toBeNull();
  });

  it('refuses the link when the matched email account has the same provider linked to a different providerId', async () => {
    const repository = new InMemoryUserRepository();
    const { user: existing } = User.registerViaOAuth(
      'ada@example.com',
      'google',
      'google-sub-old',
    );
    await repository.save(existing);
    const useCase = new OAuthLoginUseCase(repository);

    await expect(
      useCase.execute({
        provider: 'google',
        providerId: 'google-sub-new',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
      }),
    ).rejects.toBeInstanceOf(OAuthAuthenticationFailedError);
  });

  it('refuses the sign-in when another sign-in registers the same email first', async () => {
    const repository = new InMemoryUserRepository();
    const { user: firstToRegister } = User.registerViaOAuth(
      'ada@example.com',
      'github',
      'github-id-456',
    );
    await repository.save(firstToRegister);
    // The race: this sign-in looked the email up before the other one saved.
    jest.spyOn(repository, 'findByEmail').mockResolvedValueOnce(null);
    const useCase = new OAuthLoginUseCase(repository);

    await expect(
      useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
      }),
    ).rejects.toBeInstanceOf(OAuthAuthenticationFailedError);
  });

  describe('display name', () => {
    it('uses the provider-supplied display name when present', async () => {
      const repository = new InMemoryUserRepository();
      const useCase = new OAuthLoginUseCase(repository);

      const user = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
        displayName: 'Ada Lovelace',
      });

      expect(user.getDisplayName()).toBe('Ada Lovelace');
    });

    it('generates a fallback display name derived from the new user id when the provider gives no name', async () => {
      const repository = new InMemoryUserRepository();
      const useCase = new OAuthLoginUseCase(repository);

      const user = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
      });

      expect(user.getDisplayName()).toContain(user.id.slice(0, 8));
    });

    it('does not derive the fallback display name from the email local part', async () => {
      const repository = new InMemoryUserRepository();
      const useCase = new OAuthLoginUseCase(repository);

      const user = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada.lovelace.unique@example.com',
        emailVerifiedByProvider: true,
      });

      expect(user.getDisplayName()).not.toContain('ada.lovelace.unique');
    });

    it('produces a fallback display name that is itself a valid DisplayName', async () => {
      const repository = new InMemoryUserRepository();
      const useCase = new OAuthLoginUseCase(repository);

      const user = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
      });

      expect(() => DisplayName.create(user.getDisplayName())).not.toThrow();
    });

    it('does not overwrite an existing display name on repeat login with the same provider identity', async () => {
      const repository = new InMemoryUserRepository();
      const useCase = new OAuthLoginUseCase(repository);
      const firstLogin = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
        displayName: 'Ada Lovelace',
      });

      const secondLogin = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
        displayName: 'Someone Else Entirely',
      });

      expect(secondLogin.getDisplayName()).toBe(firstLogin.getDisplayName());
    });

    it('does not overwrite an existing display name when linking a new provider to an existing account', async () => {
      const repository = new InMemoryUserRepository();
      const { user: existing } = await User.register(
        'ada@example.com',
        'correct-horse-battery',
        DisplayName.create('Ada Lovelace'),
      );
      existing.verifyEmail();
      await repository.save(existing);
      const useCase = new OAuthLoginUseCase(repository);

      const user = await useCase.execute({
        provider: 'google',
        providerId: 'google-sub-123',
        email: 'ada@example.com',
        emailVerifiedByProvider: true,
        displayName: 'Some Google Name',
      });

      expect(user.getDisplayName()).toBe('Ada Lovelace');
    });
  });
});
