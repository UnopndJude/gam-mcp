/**
 * Append-only audit logging.
 *
 * Every tool invocation — read or write — is recorded as one JSON line with a
 * timestamp, the tool name, the (redacted) arguments, and the outcome. Write
 * confirmations record both the proposal and the execution so the chain is
 * reconstructable after the fact.
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";

export type AuditOutcome = "ok" | "error" | "denied";

export interface AuditEntry {
  ts: string;
  tool: string;
  phase: "read" | "propose" | "confirm";
  networkCode?: string;
  args: unknown;
  outcome: AuditOutcome;
  /** Short summary of the result or the error message. */
  detail?: string;
  /** Confirmation token id for write proposal/execution correlation. */
  tokenId?: string;
}

/** Keys whose values must never be written to disk verbatim. */
const REDACT_KEYS = new Set([
  "credentials",
  "credentialsPath",
  "token",
  "access_token",
  "refresh_token",
  "authorization",
  "key",
  "private_key",
]);

function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = REDACT_KEYS.has(k.toLowerCase()) ? "[REDACTED]" : redact(v);
    }
    return out;
  }
  return value;
}

export class AuditLogger {
  private readonly file: string;

  constructor(auditDir: string) {
    mkdirSync(auditDir, { recursive: true });
    // One file per server lifetime start is overkill; use a stable name and
    // rely on append. Rotation can be layered on later.
    this.file = join(auditDir, "gam-mcp.audit.log");
  }

  record(entry: Omit<AuditEntry, "ts"> & { ts?: string }): void {
    const line = JSON.stringify({
      ts: entry.ts ?? new Date().toISOString(),
      ...entry,
      args: redact(entry.args),
    });
    // Synchronous append: an audit record must be durable before the tool
    // result is returned to the model.
    appendFileSync(this.file, line + "\n", "utf8");
  }
}
