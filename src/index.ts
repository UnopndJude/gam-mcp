#!/usr/bin/env node
/**
 * GAM MCP server — stdio entry point.
 *
 * Security posture, in order of enforcement:
 *   1. Least-privilege token   — read-only OAuth scope when GAM_READ_ONLY.
 *   2. Read-only kill-switch    — write tools are not even registered.
 *   3. Network allowlist        — every tool re-checks the network code.
 *   4. Propose -> confirm gate   — writes need a second, deliberate call.
 *   5. Append-only audit log    — every call recorded before returning.
 *
 * The service-account key and access tokens live in this process only and are
 * never placed in a tool result or otherwise exposed to the model.
 */

import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import { zodToJsonSchema } from "zod-to-json-schema";
import type { z } from "zod";
import { loadConfig } from "./config.js";
import { AuditLogger } from "./audit.js";
import { WriteGate } from "./security.js";
import { GamClient } from "./gam/client.js";
import { buildAuth } from "./gam/auth.js";
import { readTools } from "./tools/read.js";
import { writeTools } from "./tools/write.js";
import type { ToolContext, ToolDef } from "./tools/registry.js";

/** Convert a tool's Zod schema to the JSON Schema the MCP protocol expects. */
function toJsonSchema(schema: z.ZodTypeAny): Record<string, unknown> {
  return zodToJsonSchema(schema, { target: "jsonSchema7" }) as Record<string, unknown>;
}

async function main() {
  const config = loadConfig();
  const audit = new AuditLogger(config.auditDir);
  const gate = new WriteGate(config.confirmTokenTtlSeconds);
  const gam = new GamClient(buildAuth(config), config.readOnly);

  const ctx: ToolContext = { config, gam, gate, audit, now: () => Date.now() };

  // Read-only kill-switch: writes are not registered at all when locked down.
  const tools: ToolDef[] = config.readOnly ? readTools : [...readTools, ...writeTools];
  const byName = new Map(tools.map((t) => [t.name, t]));

  const server = new Server(
    { name: "gam-mcp", version: "0.1.0" },
    { capabilities: { tools: {} } },
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: tools.map((t) => ({
      name: t.name,
      description: t.description,
      inputSchema: toJsonSchema(t.schema),
    })),
  }));

  server.setRequestHandler(CallToolRequestSchema, async (req) => {
    const tool = byName.get(req.params.name);
    if (!tool) throw new Error(`Unknown tool: ${req.params.name}`);

    // Defense in depth: reject writes even if one slipped into the list.
    if (tool.write && config.readOnly) {
      audit.record({ tool: tool.name, phase: "read", args: req.params.arguments, outcome: "denied", detail: "read-only mode" });
      throw new Error(`Server is in read-only mode; ${tool.name} is disabled.`);
    }

    const parsed = tool.schema.safeParse(req.params.arguments ?? {});
    if (!parsed.success) {
      throw new Error(`Invalid arguments for ${tool.name}: ${parsed.error.message}`);
    }

    try {
      const result = await tool.handler(parsed.data, ctx);
      if (!tool.write) {
        // propose/confirm tools log their own richer entries; log reads here.
        audit.record({ tool: tool.name, phase: "read", args: parsed.data, outcome: "ok" });
      }
      return { content: [{ type: "text", text: result.text }] };
    } catch (err) {
      audit.record({
        tool: tool.name,
        phase: tool.write ? "confirm" : "read",
        args: parsed.data,
        outcome: "error",
        detail: err instanceof Error ? err.message : String(err),
      });
      return {
        content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }],
        isError: true,
      };
    }
  });

  const transport = new StdioServerTransport();
  await server.connect(transport);
  // stderr is safe for logs; stdout is the MCP channel.
  console.error(
    `gam-mcp started (auth=${gam.authMode}, readOnly=${config.readOnly}, networks=${config.networkAllowlist.join(",")}, tools=${tools.length})`,
  );
}

main().catch((err) => {
  console.error("gam-mcp fatal:", err);
  process.exit(1);
});
