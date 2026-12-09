import type { Profile } from 'passport-google-oauth20';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProfileResult } from './oauth-profile-result';
import { DisplayName } from '../../domain/value-objects/display-name.vo';

function normalizeDisplayName(raw: string | undefined): string | undefined {
  if (!raw) {
    return undefined;
  }
  try {
    return DisplayName.create(raw).value;
  } catch {
    return undefined;
  }
}

export function mapGoogleProfile(profile: Profile): OAuthProfileResult {
  const primaryEmail = profile.emails?.[0];
  // Identity accounts need an email address.
  if (!primaryEmail) {
    throw new OAuthAuthenticationFailedError();
  }

  return {
    providerId: profile.id,
    email: primaryEmail.value,
    emailVerified: primaryEmail.verified,
    displayName: normalizeDisplayName(profile.displayName),
  };
}
