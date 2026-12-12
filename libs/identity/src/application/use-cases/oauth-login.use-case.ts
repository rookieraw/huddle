import { DomainError } from '@huddle/shared-kernel';
import { OAuthProviderName, User } from '../../domain/user.entity';
import { DisplayName } from '../../domain/value-objects/display-name.vo';
import { EmailAlreadyRegisteredError } from '../errors/email-already-registered.error';
import { OAuthAuthenticationFailedError } from '../errors/oauth-authentication-failed.error';
import { UserRepository } from '../ports/user.repository.port';

export interface OAuthLoginInput {
  provider: OAuthProviderName;
  providerId: string;
  email: string;
  emailVerifiedByProvider: boolean;
  displayName?: string;
}

export class OAuthLoginUseCase {
  constructor(private readonly userRepository: UserRepository) {}

  async execute(input: OAuthLoginInput): Promise<User> {
    const {
      provider,
      providerId,
      email,
      emailVerifiedByProvider,
      displayName,
    } = input;

    const existingByProvider = await this.userRepository.findByOAuthProvider(
      provider,
      providerId,
    );
    if (existingByProvider) {
      return existingByProvider;
    }

    const existingByEmail = await this.userRepository.findByEmail(email);
    if (existingByEmail) {
      if (!emailVerifiedByProvider || !existingByEmail.isEmailVerified()) {
        throw new OAuthAuthenticationFailedError();
      }

      try {
        existingByEmail.linkOAuthProvider(provider, providerId);
      } catch (error) {
        // The domain refuses a provider already linked to a different account.
        if (error instanceof DomainError) {
          throw new OAuthAuthenticationFailedError();
        }
        throw error;
      }
      await this.userRepository.save(existingByEmail);
      return existingByEmail;
    }

    const resolvedDisplayName = displayName
      ? DisplayName.create(displayName)
      : undefined;
    const { user } = User.registerViaOAuth(
      email,
      provider,
      providerId,
      resolvedDisplayName,
    );
    try {
      await this.userRepository.save(user);
    } catch (error) {
      // Another sign-in registered the email after the lookup above.
      if (error instanceof EmailAlreadyRegisteredError) {
        throw new OAuthAuthenticationFailedError();
      }
      throw error;
    }
    return user;
  }
}
