/**
 * Write tools — gated behind the propose → confirm pattern.
 *
 * `propose_*` tools NEVER mutate. They validate, build a preview, and return a
 * confirmation token. `confirm_write` executes the previously-proposed change.
 *
 * NOTE ON BETA COVERAGE: not every mutating operation is available in the Beta
 * REST API yet (some remain SOAP-only). Where the REST endpoint is not yet
 * live, the executor will surface the GAM error verbatim; the SOAP fallback is
 * tracked in README "API surface & gaps".
 */

import { z } from "zod";
import { assertNetworkAllowed } from "../config.js";
import { defineTool, type ToolContext, type ToolDef } from "./registry.js";
import type { PendingWrite } from "../security.js";

function resolveNetwork(ctx: ToolContext, code?: string): string {
  return code ?? ctx.config.defaultNetworkCode;
}

/**
 * Execute a pending write. Each supported tool maps to a concrete GAM call.
 * Kept in one place so `confirm_write` is the single execution point.
 */
async function execute(pending: PendingWrite, ctx: ToolContext): Promise<unknown> {
  switch (pending.tool) {
    case "propose_update_line_item": {
      const p = pending.payload as {
        lineItemId: string;
        patch: Record<string, unknown>;
        updateMask: string;
      };
      return ctx.gam.request({
        method: "PATCH",
        path: `/networks/${pending.networkCode}/lineItems/${p.lineItemId}`,
        query: { updateMask: p.updateMask },
        body: p.patch,
      });
    }
    default:
      throw new Error(`No executor registered for tool ${pending.tool}`);
  }
}

export const writeTools: ToolDef[] = [
  defineTool({
    name: "propose_update_line_item",
    description:
      "STEP 1 of 2. Propose an update to a line item (e.g. status, dates, budget). " +
      "Returns a confirmation token and a preview of the change. Nothing is mutated " +
      "until confirm_write is called with the token.",
    write: true,
    schema: z.object({
      networkCode: z.string().optional(),
      lineItemId: z.string(),
      patch: z
        .record(z.unknown())
        .describe("Fields to change, e.g. { \"status\": \"PAUSED\" }."),
      updateMask: z
        .string()
        .describe("Comma-separated field paths to update, e.g. \"status\"."),
    }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);

      // Read current state so the preview is a real before/after diff.
      const before = (await ctx.gam.getLineItem(code, args.lineItemId)) as Record<string, unknown>;

      const changedFields = args.updateMask.split(",").map((s) => s.trim()).filter(Boolean);
      const diffLines = changedFields.map((f) => {
        const from = JSON.stringify((before as Record<string, unknown>)[f]);
        const to = JSON.stringify(args.patch[f]);
        return `  ${f}: ${from} -> ${to}`;
      });

      const preview =
        `Update line item ${args.lineItemId} on network ${code}:\n` +
        diffLines.join("\n");

      const pending = ctx.gate.propose(
        { tool: "propose_update_line_item", networkCode: code, payload: { lineItemId: args.lineItemId, patch: args.patch, updateMask: args.updateMask }, preview },
        ctx.now(),
      );

      ctx.audit.record({
        tool: "propose_update_line_item",
        phase: "propose",
        networkCode: code,
        args,
        outcome: "ok",
        tokenId: pending.tokenId,
        detail: preview,
      });

      return {
        text:
          `${preview}\n\n` +
          `To apply, call confirm_write with token: ${pending.tokenId}\n` +
          `Token expires in ${ctx.config.confirmTokenTtlSeconds}s.`,
      };
    },
  }),

  defineTool({
    name: "confirm_write",
    description:
      "STEP 2 of 2. Execute a previously-proposed write using its confirmation token. " +
      "The token is single-use and short-lived.",
    write: true,
    schema: z.object({
      token: z.string().describe("Confirmation token returned by a propose_* tool."),
    }),
    handler: async (args, ctx) => {
      const pending = ctx.gate.consume(args.token, ctx.now());
      try {
        const result = await execute(pending, ctx);
        ctx.audit.record({
          tool: pending.tool,
          phase: "confirm",
          networkCode: pending.networkCode,
          args: { token: "[REDACTED]" },
          outcome: "ok",
          tokenId: pending.tokenId,
          detail: pending.preview,
        });
        return { text: `Applied.\n${pending.preview}\n\nResult:\n${JSON.stringify(result, null, 2)}` };
      } catch (err) {
        ctx.audit.record({
          tool: pending.tool,
          phase: "confirm",
          networkCode: pending.networkCode,
          args: { token: "[REDACTED]" },
          outcome: "error",
          tokenId: pending.tokenId,
          detail: err instanceof Error ? err.message : String(err),
        });
        throw err;
      }
    },
  }),
];
