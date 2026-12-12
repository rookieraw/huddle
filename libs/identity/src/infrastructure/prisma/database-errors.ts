import { Prisma } from './generated/client';
import { DependencyUnavailableError } from '../../application/errors/dependency-unavailable.error';

/**
 * Rethrows a failed query's error, an unavailable database as the
 * dependency-unavailable error and anything else unchanged. Pass it to a
 * query's `catch`.
 */
export function rethrowDatabaseError(error: unknown): never {
  throw isDatabaseOutage(error)
    ? new DependencyUnavailableError({ cause: error })
    : error;
}

/**
 * The driver adapter's structured cause of a Prisma error, if it has one.
 * Database errors are recognized from it, never from a message.
 */
export function driverErrorCauseOf(
  error: unknown,
): Record<string, unknown> | undefined {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) {
    return undefined;
  }

  const driverError = error.meta?.driverAdapterError;
  return isRecord(driverError) && isRecord(driverError.cause)
    ? driverError.cause
    : undefined;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isDatabaseOutage(error: unknown): boolean {
  const cause = driverErrorCauseOf(error);
  if (cause === undefined) {
    return false;
  }

  const { kind, originalCode } = cause;
  if (typeof kind === 'string' && outageKinds.has(kind)) {
    return true;
  }

  return (
    typeof originalCode === 'string' &&
    (outageSqlStates.has(originalCode) ||
      originalCode.startsWith(connectionExceptionClass))
  );
}

const outageKinds = new Set([
  'DatabaseNotReachable',
  'ConnectionClosed',
  'SocketTimeout',
  'TooManyConnections',
]);

// The server terminated the connection: admin shutdown, crash shutdown,
// cannot connect now.
const outageSqlStates = new Set(['57P01', '57P02', '57P03']);

const connectionExceptionClass = '08';
