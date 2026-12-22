import { createHash, createHmac, randomBytes } from 'node:crypto';

export interface TokenPair {
  accessToken: string;
  refreshToken: string;
}

/** What the storefront's server gets and keeps in its cookies. Times are epoch milliseconds. */
export interface SessionTokens extends TokenPair {
  accessExpiresAt: number;
  refreshExpiresAt: number;
  remember: boolean;
}

export const newTokenPair = (): TokenPair => ({
  accessToken: randomBytes(32).toString('base64url'),
  refreshToken: randomBytes(32).toString('base64url'),
});

/**
 * The pair that replaces `refreshToken`. Always the same one for the same token, so two requests
 * that refresh at once both get it, without the server storing a token it could leak.
 */
export const nextTokenPair = (
  secret: string,
  refreshToken: string,
): TokenPair => {
  const derive = (use: string) =>
    createHmac('sha256', secret)
      .update(`store-session:${use}:${refreshToken}`)
      .digest('base64url');
  return { accessToken: derive('access'), refreshToken: derive('refresh') };
};

/** Tokens are 256 random bits, so a plain hash is enough to store them by. */
export const tokenHash = (token: string) =>
  createHash('sha256').update(token).digest('hex');
