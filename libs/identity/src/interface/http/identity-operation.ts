import type { IdentityController } from './identity.controller';
import type { UsersController } from './users.controller';

/**
 * An Identity operation: the name of its handler, which is also its OpenAPI
 * operation id. Derived from the controllers, so a renamed or mistyped
 * operation fails to compile.
 */
export type IdentityOperation =
  keyof IdentityController | keyof UsersController;
