/**
 * Write gate — the "propose → confirm" pattern.
 *
 * A write tool never executes on first call. Instead it validates the request,
 * builds a human-readable preview of the change, and returns a short-lived
 * confirmation token. The change only executes when `confirm_write` is called
 * with that token. This forces a deliberate second step and prevents the model
 * from one-shotting a destructive mutation.
 *
 * This is layer 2. Layer 1 is the Claude Code permission prompt, which gates
 * the tool call itself. Both must pass.
 */

import { randomUUID } from "node:crypto";

export interface PendingWrite {
  tokenId: string;
  tool: string;
  networkCode: string;
  /** Opaque payload the executor needs to perform the mutation. */
  payload: unknown;
  /** Human-readable description of exactly what will change. */
  preview: string;
  expiresAt: number;
}

export class WriteGate {
  private readonly pending = new Map<string, PendingWrite>();

  constructor(private readonly ttlSeconds: number) {}

  /**
   * Register a proposed write and return its confirmation token.
   * `nowMs` is injected so callers control the clock (testability + no hidden
   * Date.now dependency).
   */
  propose(
    input: Omit<PendingWrite, "tokenId" | "expiresAt">,
    nowMs: number,
  ): PendingWrite {
    const tokenId = randomUUID();
    const record: PendingWrite = {
      ...input,
      tokenId,
      expiresAt: nowMs + this.ttlSeconds * 1000,
    };
    this.pending.set(tokenId, record);
    return record;
  }

  /**
   * Consume a token. Returns the pending write if valid and unexpired, else
   * throws. A token is single-use — it is removed whether or not execution
   * later succeeds.
   */
  consume(tokenId: string, nowMs: number): PendingWrite {
    const record = this.pending.get(tokenId);
    if (!record) {
      throw new Error(
        "Unknown or already-used confirmation token. Call the matching propose_* tool again.",
      );
    }
    this.pending.delete(tokenId);
    if (nowMs > record.expiresAt) {
      throw new Error(
        "Confirmation token expired. Re-run the propose_* tool to review the change again.",
      );
    }
    return record;
  }

  /** Drop expired tokens (best-effort housekeeping). */
  sweep(nowMs: number): void {
    for (const [id, rec] of this.pending) {
      if (nowMs > rec.expiresAt) this.pending.delete(id);
    }
  }
}
