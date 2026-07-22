/**
 * Google Ad Manager REST (Beta) client wrapper.
 *
 * The client is auth-agnostic: it takes an `AuthStrategy` (service account,
 * per-user OAuth, or a future OBO strategy) and only ever asks it for a bearer
 * token. Scope/least-privilege is decided by the strategy at construction.
 *
 * Reference:
 *   Base    https://admanager.googleapis.com/v1
 *   Scopes  https://www.googleapis.com/auth/admanager            (read/write)
 *           https://www.googleapis.com/auth/admanager.readonly   (read-only)
 *   Docs    https://developers.google.com/ad-manager/api/beta
 */

import type { AuthStrategy } from "./auth.js";

const BASE_URL = "https://admanager.googleapis.com/v1";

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
  constructor(
    private readonly auth: AuthStrategy,
    private readonly readOnly: boolean,
  ) {}

  /** True when this client was constructed in read-only posture. */
  get isReadOnly(): boolean {
    return this.readOnly;
  }

  /** The active auth strategy id (for logs/audit; never a secret). */
  get authMode(): string {
    return this.auth.mode;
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
    const token = await this.auth.getAccessToken();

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
