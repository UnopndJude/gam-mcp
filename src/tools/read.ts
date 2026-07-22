/**
 * Read tools. Always permitted (subject to the network allowlist).
 */

import { z } from "zod";
import { assertNetworkAllowed } from "../config.js";
import { defineTool, type ToolDef } from "./registry.js";

const networkArg = z
  .string()
  .optional()
  .describe("GAM network code. Defaults to GAM_DEFAULT_NETWORK_CODE.");

function resolveNetwork(ctx: { config: { defaultNetworkCode: string } }, code?: string): string {
  return code ?? ctx.config.defaultNetworkCode;
}

export const readTools: ToolDef[] = [
  defineTool({
    name: "get_network",
    description: "Fetch metadata for a GAM network (display name, code, timezone, currency).",
    write: false,
    schema: z.object({ networkCode: networkArg }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);
      const data = await ctx.gam.getNetwork(code);
      return { text: JSON.stringify(data, null, 2) };
    },
  }),

  defineTool({
    name: "list_orders",
    description: "List orders in a network. Supports paging and an AIP filter string.",
    write: false,
    schema: z.object({
      networkCode: networkArg,
      pageSize: z.number().int().min(1).max(1000).optional(),
      pageToken: z.string().optional(),
      filter: z.string().optional().describe("AIP filter, e.g. \"status = APPROVED\"."),
    }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);
      const data = await ctx.gam.listOrders(code, {
        pageSize: args.pageSize,
        pageToken: args.pageToken,
        filter: args.filter,
      });
      return { text: JSON.stringify(data, null, 2) };
    },
  }),

  defineTool({
    name: "get_order",
    description: "Fetch a single order by id.",
    write: false,
    schema: z.object({ networkCode: networkArg, orderId: z.string() }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);
      const data = await ctx.gam.getOrder(code, args.orderId);
      return { text: JSON.stringify(data, null, 2) };
    },
  }),

  defineTool({
    name: "list_line_items",
    description: "List line items in a network. Supports paging and an AIP filter string.",
    write: false,
    schema: z.object({
      networkCode: networkArg,
      pageSize: z.number().int().min(1).max(1000).optional(),
      pageToken: z.string().optional(),
      filter: z.string().optional(),
    }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);
      const data = await ctx.gam.listLineItems(code, {
        pageSize: args.pageSize,
        pageToken: args.pageToken,
        filter: args.filter,
      });
      return { text: JSON.stringify(data, null, 2) };
    },
  }),

  defineTool({
    name: "get_line_item",
    description: "Fetch a single line item by id.",
    write: false,
    schema: z.object({ networkCode: networkArg, lineItemId: z.string() }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);
      const data = await ctx.gam.getLineItem(code, args.lineItemId);
      return { text: JSON.stringify(data, null, 2) };
    },
  }),

  defineTool({
    name: "run_report",
    description:
      "Create and run an interactive report. Pass the report definition body " +
      "(dimensions, metrics, dateRange) per the networks.reports.create schema.",
    write: false,
    schema: z.object({
      networkCode: networkArg,
      report: z.record(z.unknown()).describe("Report resource body."),
    }),
    handler: async (args, ctx) => {
      const code = resolveNetwork(ctx, args.networkCode);
      assertNetworkAllowed(ctx.config, code);
      const data = await ctx.gam.createReport(code, args.report);
      return { text: JSON.stringify(data, null, 2) };
    },
  }),
];
