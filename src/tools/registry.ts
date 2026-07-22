/**
 * Tool registry — transport-agnostic definitions.
 *
 * Each tool declares a Zod input schema, whether it is a write (so the server
 * can refuse it in read-only posture), and a handler. The MCP server layer in
 * index.ts adapts these to the SDK; keeping them decoupled means the same
 * tools can later be exposed over an HTTP transport without change.
 */

import type { z } from "zod";
import type { GamClient } from "../gam/client.js";
import type { WriteGate } from "../security.js";
import type { AuditLogger } from "../audit.js";
import type { Config } from "../config.js";

export interface ToolContext {
  config: Config;
  gam: GamClient;
  gate: WriteGate;
  audit: AuditLogger;
  /** Injected clock (ms). Kept explicit for testability. */
  now: () => number;
}

export interface ToolResult {
  /** Text payload returned to the model. */
  text: string;
}

/**
 * Storage type — the schema generic is erased so tools with different schemas
 * live in one `ToolDef[]`. Argument typing is preserved at the definition site
 * by `defineTool` below.
 */
export interface ToolDef {
  name: string;
  description: string;
  /** true => mutates GAM; disabled when config.readOnly is set. */
  write: boolean;
  schema: z.ZodTypeAny;
  handler: (args: any, ctx: ToolContext) => Promise<ToolResult>;
}

/**
 * Define a tool with the handler's `args` inferred from its Zod schema, then
 * return it erased to the uniform `ToolDef` for registry storage.
 */
export function defineTool<S extends z.ZodTypeAny>(def: {
  name: string;
  description: string;
  write: boolean;
  schema: S;
  handler: (args: z.infer<S>, ctx: ToolContext) => Promise<ToolResult>;
}): ToolDef {
  return def as ToolDef;
}
