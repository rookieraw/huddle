import type { Profile } from 'passport-google-oauth20';
import { OAuthAuthenticationFailedError } from '../../application/errors/oauth-authentication-failed.error';
import { OAuthProviderFailureError } from '../../application/errors/oauth-provider-failure.error';
import { mapGoogleProfile } from './google-profile.mapper';

function buildProfile(overrides: Partial<Profile> = {}): Profile {
  return {
    provider: 'google',
    id: 'google-sub-123',
    displayName: 'Ada Lovelace',
    profileUrl: 'https://plus.google.com/123',
    emails: [{ value: 'ada@example.com', verified: true }],
    _raw: '{}',
    _json: {} as Profile['_json'],
    ...overrides,
  } as Profile;
}

describe('mapGoogleProfile', () => {
  it('extracts the provider id from profile.id', () => {
    const result = mapGoogleProfile(buildProfile());

    expect(result.providerId).toBe('google-sub-123');
  });

  it('extracts the primary email address', () => {
    const result = mapGoogleProfile(buildProfile());

    expect(result.email).toBe('ada@example.com');
  });

  it('reports emailVerified true when Google asserts the email is verified', () => {
    const result = mapGoogleProfile(
      buildProfile({ emails: [{ value: 'ada@example.com', verified: true }] }),
    );

    expect(result.emailVerified).toBe(true);
  });

  it('reports emailVerified false when Google does not assert verification', () => {
    const result = mapGoogleProfile(
      buildProfile({ emails: [{ value: 'ada@example.com', verified: false }] }),
    );

    expect(result.emailVerified).toBe(false);
  });

  it('refuses a profile without an email address as an OAuth authentication failure', () => {
    const map = () => mapGoogleProfile(buildProfile({ emails: undefined }));

    expect(map).toThrow(OAuthAuthenticationFailedError);
    // No failed call to the provider: it answered with a profile.
    expect(map).not.toThrow(OAuthProviderFailureError);
  });

  it('extracts the provider display name when present', () => {
    const result = mapGoogleProfile(
      buildProfile({ displayName: 'Ada Lovelace' }),
    );

    expect(result.displayName).toBe('Ada Lovelace');
  });

  it('returns undefined display name when Google does not provide one', () => {
    const result = mapGoogleProfile(buildProfile({ displayName: undefined }));

    expect(result.displayName).toBeUndefined();
  });

  it('returns undefined display name when Google provides only whitespace', () => {
    const result = mapGoogleProfile(buildProfile({ displayName: '   ' }));

    expect(result.displayName).toBeUndefined();
  });

  it('returns undefined display name when Google provides a name over 50 characters', () => {
    const result = mapGoogleProfile(
      buildProfile({ displayName: 'A'.repeat(51) }),
    );

    expect(result.displayName).toBeUndefined();
  });

  it('accepts exactly 50 astral-plane (surrogate-pair) code points as a display name', () => {
    const astralChar = String.fromCodePoint(0x1f600); // 😀
    const result = mapGoogleProfile(
      buildProfile({ displayName: astralChar.repeat(50) }),
    );

    expect(result.displayName).toBe(astralChar.repeat(50));
  });

  it('returns undefined display name when Google provides 51 astral-plane code points', () => {
    const astralChar = String.fromCodePoint(0x1f600);
    const result = mapGoogleProfile(
      buildProfile({ displayName: astralChar.repeat(51) }),
    );

    expect(result.displayName).toBeUndefined();
  });
});
