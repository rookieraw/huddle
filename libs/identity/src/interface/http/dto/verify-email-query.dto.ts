import { IsNotEmpty, IsString } from 'class-validator';

/**
 * The Verify Email query. A repeated `token` arrives as an array, so it fails
 * like an absent or empty one. The handler documents `token` with
 * `@ApiQuery`, so this class carries no documentation metadata and the
 * description lists the parameter once.
 */
export class VerifyEmailQueryDto {
  @IsString()
  @IsNotEmpty()
  token!: string;
}
