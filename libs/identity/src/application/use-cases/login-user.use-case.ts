import { User } from '../../domain/user.entity';
import { EmailNotVerifiedError } from '../errors/email-not-verified.error';
import { InvalidCredentialsError } from '../errors/invalid-credentials.error';
import { UserRepository } from '../ports/user.repository.port';

export class LoginUserUseCase {
  constructor(private readonly userRepository: UserRepository) {}

  async execute(email: string, plainPassword: string): Promise<User> {
    const user = await this.userRepository.findByEmail(email);
    if (!user) {
      throw new InvalidCredentialsError();
    }

    const isPasswordValid = await user.verifyPassword(plainPassword);
    if (!isPasswordValid) {
      throw new InvalidCredentialsError();
    }

    if (!user.isEmailVerified()) {
      throw new EmailNotVerifiedError();
    }

    return user;
  }
}
