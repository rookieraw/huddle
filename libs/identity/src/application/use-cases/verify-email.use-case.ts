import { DomainError } from '@huddle/shared-kernel';
import { User } from '../../domain/user.entity';
import { VerificationTokenInvalidError } from '../errors/verification-token-invalid.error';
import { UserRepository } from '../ports/user.repository.port';

export class VerifyEmailUseCase {
  constructor(private readonly userRepository: UserRepository) {}

  async execute(token: string): Promise<User> {
    const user = await this.userRepository.findByVerificationToken(token);
    if (!user) {
      throw new VerificationTokenInvalidError();
    }

    try {
      user.verifyEmail();
    } catch (error) {
      // The domain refuses an already verified email or an expired token.
      if (error instanceof DomainError) {
        throw new VerificationTokenInvalidError();
      }
      throw error;
    }
    await this.userRepository.save(user);

    return user;
  }
}
