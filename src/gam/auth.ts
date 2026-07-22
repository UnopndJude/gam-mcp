/**
 * Authentication strategies for the GAM client.
 *
 * The client depends only on the `AuthStrategy` interface, so the same tools
 * and REST logic work regardless of how the access token is obtained:
 *
 *   A. ServiceAccountAuth — one shared service-account identity. Simplest for
 *      a local, single-operator setup. This is the "master key" model every
 *      off-the-shelf GAM MCP server uses; fine locally, risky if centralized.
 *
 *   B. UserOAuthAuth — per-user identity. Each operator authorizes once with
 *      their own Google account (see `npm run login`); the server calls GAM
 *      as THAT user, so their own GAM role bounds every action and the audit
 *      trail attributes to a real person. Works over stdio today.
 *
 *   C. OboAuth (roadmap) — central multi-tenant "on-behalf-of". An incoming
 *      authenticated user maps to their stored per-user credential. Requires
 *      the HTTP transport + an identity provider, so it is defined here as an
 *      interface target but not runnable over stdio. See README roadmap.
 *
 * Scope is chosen by posture: read-only mode requests `admanager.readonly` so
 * least privilege is enforced at the token level, not just in app logic.
 */

import { GoogleAuth, OAuth2Client } from "google-auth-library";
import { readFileSync } from "node:fs";
import type { Config } from "../config.js";

export const SCOPE_FULL = "https://www.googleapis.com/auth/admanager";
export const SCOPE_READONLY = "https://www.googleapis.com/auth/admanager.readonly";

export function scopeFor(readOnly: boolean): string {
  return readOnly ? SCOPE_READONLY : SCOPE_FULL;
}

export interface AuthStrategy {
  /** Human-readable strategy id for logs/audit (never a secret). */
  readonly mode: string;
  /** Return a bearer access token for the next GAM request. */
  getAccessToken(): Promise<string>;
}

/** A. Shared service-account identity. */
export class ServiceAccountAuth implements AuthStrategy {
  readonly mode = "service_account";
  private readonly auth: GoogleAuth;

  constructor(credentialsPath: string, readOnly: boolean) {
    this.auth = new GoogleAuth({
      keyFilename: credentialsPath,
      scopes: [scopeFor(readOnly)],
    });
  }

  async getAccessToken(): Promise<string> {
    const client = await this.auth.getClient();
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Failed to obtain an access token from the service account");
    return token;
  }
}

interface StoredTokens {
  refresh_token: string;
  scope?: string;
}

/**
 * B. Per-user OAuth. Uses a refresh token obtained once via the login flow
 * (`npm run login`) and cached at `tokenStorePath`. The OAuth2 client library
 * exchanges it for short-lived access tokens and refreshes transparently.
 */
export class UserOAuthAuth implements AuthStrategy {
  readonly mode = "user_oauth";
  private readonly client: OAuth2Client;

  constructor(
    opts: { clientId: string; clientSecret: string; tokenStorePath: string; readOnly: boolean },
  ) {
    let stored: StoredTokens;
    try {
      stored = JSON.parse(readFileSync(opts.tokenStorePath, "utf8"));
    } catch {
      throw new Error(
        `No cached user token at ${opts.tokenStorePath}. Run \`npm run login\` first ` +
          `to authorize with your own Google account.`,
      );
    }
    if (!stored.refresh_token) {
      throw new Error(`Token store ${opts.tokenStorePath} has no refresh_token; re-run \`npm run login\`.`);
    }

    // Guard: a token minted with the full scope must not be used in read-only
    // posture (it would grant more than intended). Force a re-login.
    const want = scopeFor(opts.readOnly);
    if (stored.scope && !stored.scope.split(/\s+/).includes(want)) {
      throw new Error(
        `Cached token scope (${stored.scope}) does not match required scope (${want}). ` +
          `Re-run \`npm run login\` with the matching GAM_READ_ONLY setting.`,
      );
    }

    this.client = new OAuth2Client({ clientId: opts.clientId, clientSecret: opts.clientSecret });
    this.client.setCredentials({ refresh_token: stored.refresh_token });
  }

  async getAccessToken(): Promise<string> {
    const { token } = await this.client.getAccessToken();
    if (!token) throw new Error("Failed to refresh a user access token; re-run `npm run login`.");
    return token;
  }
}

/** Build the auth strategy selected by config. */
export function buildAuth(config: Config): AuthStrategy {
  if (config.authMode === "service_account") {
    return new ServiceAccountAuth(config.credentialsPath!, config.readOnly);
  }
  return new UserOAuthAuth({
    clientId: config.oauthClientId!,
    clientSecret: config.oauthClientSecret!,
    tokenStorePath: config.tokenStorePath,
    readOnly: config.readOnly,
  });
}
