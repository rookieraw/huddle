import { RefreshToken } from '../../domain/refresh-token.entity';
import { RefreshTokenInvalidError } from '../errors/refresh-token-invalid.error';
import { RefreshTokenRepository } from '../ports/refresh-token.repository.port';
import { UserRepository } from '../ports/user.repository.port';
import { IssueAuthTokensUseCase } from './issue-auth-tokens.use-case';

export class RefreshTokenUseCase {
  constructor(
    private readonly refreshTokenRepository: RefreshTokenRepository,
    private readonly userRepository: UserRepository,
    private readonly issueAuthTokensUseCase: IssueAuthTokensUseCase,
  ) {}

  async execute(
    rawToken: string,
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const tokenHash = RefreshToken.hashToken(rawToken);
    const existing =
      await this.refreshTokenRepository.findByTokenHash(tokenHash);

    if (!existing) {
      throw new RefreshTokenInvalidError();
    }

    if (existing.isExpired()) {
      throw new RefreshTokenInvalidError();
    }

    if (existing.isRevoked()) {
      const allUserTokens = await this.refreshTokenRepository.findAllByUserId(
        existing.getUserId(),
      );
      for (const token of allUserTokens) {
        token.revoke();
        await this.refreshTokenRepository.save(token);
      }
      throw new RefreshTokenInvalidError();
    }

    existing.revoke();
    await this.refreshTokenRepository.save(existing);

    const user = await this.userRepository.findById(existing.getUserId());
    if (!user) {
      throw new RefreshTokenInvalidError();
    }

    return this.issueAuthTokensUseCase.execute(user);
  }
}
