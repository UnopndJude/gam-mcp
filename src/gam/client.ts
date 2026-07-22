/**
 * Google Ad Manager REST (Beta) client wrapper.
 *
 * Auth: a service-account key authenticated via google-auth-library. The
 * OAuth scope is chosen by posture — in read-only mode we request the
 * `admanager.readonly` scope so least-privilege is enforced at the token
 * level, not just in application logic.
 *
 * Reference:
 *   Base    https://admanager.googleapis.com/v1
 *   Scopes  https://www.googleapis.com/auth/admanager            (read/write)
 *           https://www.googleapis.com/auth/admanager.readonly   (read-only)
 *   Docs    https://developers.google.com/ad-manager/api/beta
 */

import { GoogleAuth } from "google-auth-library";
import type { Config } from "../config.js";

const BASE_URL = "https://admanager.googleapis.com/v1";
const SCOPE_FULL = "https://www.googleapis.com/auth/admanager";
const SCOPE_READONLY = "https://www.googleapis.com/auth/admanager.readonly";

export interface GamRequestOptions {
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  /** Path relative to BASE_URL, e.g. `/networks/123`. */
  path: string;
  /** Query params. */
  query?: Record<string, string | number | undefined>;
  /** JSON body for write methods. */
  body?: unknown;
}

export class GamClient {
  private readonly auth: GoogleAuth;

  constructor(private readonly config: Config) {
    // In read-only posture we only ever obtain a read-only token, so even a
    // bug that reaches a write path cannot mutate anything at Google's side.
    const scopes = config.readOnly ? [SCOPE_READONLY] : [SCOPE_FULL];
    this.auth = new GoogleAuth({
      keyFilename: config.credentialsPath,
      scopes,
    });
  }

  /** True when this client was constructed with a read-only token scope. */
  get isReadOnly(): boolean {
    return this.config.readOnly;
  }

  private buildUrl(path: string, query?: GamRequestOptions["query"]): string {
    const url = new URL(BASE_URL + path);
    if (query) {
      for (const [k, v] of Object.entries(query)) {
        if (v !== undefined) url.searchParams.set(k, String(v));
      }
    }
    return url.toString();
  }

  /**
   * Perform an authenticated request against the GAM REST API and return the
   * parsed JSON. Throws with the GAM error body on non-2xx.
   */
  async request<T = unknown>(opts: GamRequestOptions): Promise<T> {
    const client = await this.auth.getClient();
    const { token } = await client.getAccessToken();
    if (!token) throw new Error("Failed to obtain an access token from the service account");

    const res = await fetch(this.buildUrl(opts.path, opts.query), {
      method: opts.method ?? "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });

    const text = await res.text();
    if (!res.ok) {
      throw new Error(`GAM API ${res.status} ${res.statusText}: ${text}`);
    }
    return (text ? JSON.parse(text) : {}) as T;
  }

  // --- Convenience methods for the resources the tools use ---

  getNetwork(networkCode: string) {
    return this.request({ path: `/networks/${networkCode}` });
  }

  listOrders(networkCode: string, query?: { pageSize?: number; pageToken?: string; filter?: string }) {
    return this.request({ path: `/networks/${networkCode}/orders`, query });
  }

  getOrder(networkCode: string, orderId: string) {
    return this.request({ path: `/networks/${networkCode}/orders/${orderId}` });
  }

  listLineItems(networkCode: string, query?: { pageSize?: number; pageToken?: string; filter?: string }) {
    return this.request({ path: `/networks/${networkCode}/lineItems`, query });
  }

  getLineItem(networkCode: string, lineItemId: string) {
    return this.request({ path: `/networks/${networkCode}/lineItems/${lineItemId}` });
  }

  /** Create + run an interactive report. Body shape per networks.reports.create. */
  createReport(networkCode: string, report: unknown) {
    return this.request({
      method: "POST",
      path: `/networks/${networkCode}/reports`,
      body: report,
    });
  }
}
