/**
 * Makes a token response without an access token fail the token step.
 * Without it, passport-oauth2 reports a missing token as a plain Error, which
 * the callback guard reads as unexpected; GitHub answers a rejected code that
 * way, with HTTP 200. As a failed token step, passport-oauth2 reports it with
 * its own error type, a provider-side failure.
 */
export function requireAccessToken(client: TokenClient): void {
  // The library's own method, kept before the client's is replaced: the
  // replacement calls this one, never itself.
  const getOAuthAccessToken = client.getOAuthAccessToken.bind(client);

  client.getOAuthAccessToken = (code, params, callback) => {
    getOAuthAccessToken(
      code,
      params,
      (error, accessToken, refreshToken, results) => {
        if (!error && !accessToken) {
          callback(new Error('The provider issued no access token.'));
          return;
        }
        callback(error, accessToken, refreshToken, results);
      },
    );
  };
}

// The token step of an OAuth2 client, as passport-oauth2 calls it.
interface TokenClient {
  getOAuthAccessToken(
    code: string,
    params: unknown,
    callback: (
      error: unknown,
      accessToken?: string,
      refreshToken?: string,
      results?: unknown,
    ) => void,
  ): void;
}
