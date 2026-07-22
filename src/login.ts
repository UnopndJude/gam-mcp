#!/usr/bin/env node
/**
 * One-time per-user OAuth login (`npm run login`).
 *
 * Runs the OAuth 2.0 authorization-code flow against a loopback redirect,
 * then caches the resulting refresh token at GAM_TOKEN_STORE. The GAM client
 * (UserOAuthAuth) uses that refresh token to call GAM as THIS user — their own
 * GAM role bounds every action, and the audit trail attributes to them.
 *
 * The requested scope follows GAM_READ_ONLY, so a read-only operator can only
 * ever mint a read-only token.
 */

import { createServer } from "node:http";
import { writeFileSync } from "node:fs";
import { OAuth2Client } from "google-auth-library";
import { loadConfig } from "./config.js";
import { scopeFor } from "./gam/auth.js";

const LOOPBACK_PORT = Number(process.env.GAM_OAUTH_PORT ?? "4599");
const REDIRECT_URI = `http://localhost:${LOOPBACK_PORT}/oauth2callback`;

async function main() {
  const config = loadConfig();
  if (config.authMode !== "user_oauth") {
    throw new Error("Set GAM_AUTH_MODE=user_oauth (and GAM_OAUTH_CLIENT_ID/SECRET) before logging in.");
  }

  const scope = scopeFor(config.readOnly);
  const client = new OAuth2Client({
    clientId: config.oauthClientId!,
    clientSecret: config.oauthClientSecret!,
    redirectUri: REDIRECT_URI,
  });

  const authUrl = client.generateAuthUrl({
    access_type: "offline", // needed to receive a refresh token
    prompt: "consent",
    scope: [scope],
  });

  const code = await new Promise<string>((resolve, reject) => {
    const server = createServer((req, res) => {
      const url = new URL(req.url ?? "/", REDIRECT_URI);
      if (url.pathname !== "/oauth2callback") {
        res.writeHead(404).end();
        return;
      }
      const err = url.searchParams.get("error");
      const c = url.searchParams.get("code");
      res.writeHead(200, { "Content-Type": "text/plain" });
      if (err || !c) {
        res.end(`Authorization failed: ${err ?? "no code"}. You can close this tab.`);
        server.close();
        reject(new Error(`Authorization failed: ${err ?? "no code"}`));
        return;
      }
      res.end("Authorized. You can close this tab and return to the terminal.");
      server.close();
      resolve(c);
    });
    server.listen(LOOPBACK_PORT, () => {
      console.error(`\nOpen this URL in your browser to authorize (scope: ${scope}):\n\n${authUrl}\n`);
    });
  });

  const { tokens } = await client.getToken(code);
  if (!tokens.refresh_token) {
    throw new Error(
      "No refresh_token returned. Revoke prior access at " +
        "https://myaccount.google.com/permissions and retry (prompt=consent + access_type=offline).",
    );
  }

  // Persist ONLY the refresh token + granted scope. Access tokens are minted
  // at runtime and never written to disk.
  writeFileSync(
    config.tokenStorePath,
    JSON.stringify({ refresh_token: tokens.refresh_token, scope }, null, 2) + "\n",
    { mode: 0o600 },
  );
  console.error(`Saved refresh token to ${config.tokenStorePath} (scope: ${scope}).`);
}

main().catch((err) => {
  console.error("login failed:", err instanceof Error ? err.message : err);
  process.exit(1);
});
