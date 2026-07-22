/**
 * Configuration loading + validation.
 *
 * All secrets and operational limits are read from the environment at startup.
 * Nothing here is ever surfaced to the model — config lives in the server
 * process only.
 */

export interface Config {
  /** Path to the service-account JSON key (kept in-process only). */
  credentialsPath: string;
  /** GAM network codes this server is permitted to touch. */
  networkAllowlist: string[];
  /** Network code used when a tool call omits one. */
  defaultNetworkCode: string;
  /** Master kill-switch: when true, every write tool is disabled. */
  readOnly: boolean;
  /** How long a write-confirmation token stays valid. */
  confirmTokenTtlSeconds: number;
  /** Directory for append-only audit logs. */
  auditDir: string;
  /** Which GAM API surface to use. */
  apiMode: "rest";
}

function required(name: string): string {
  const v = process.env[name];
  if (!v || v.trim() === "") {
    throw new Error(`Missing required env var: ${name}`);
  }
  return v.trim();
}

function optional(name: string, fallback: string): string {
  const v = process.env[name];
  return v && v.trim() !== "" ? v.trim() : fallback;
}

export function loadConfig(): Config {
  const networkAllowlist = required("GAM_NETWORK_ALLOWLIST")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (networkAllowlist.length === 0) {
    throw new Error("GAM_NETWORK_ALLOWLIST must contain at least one network code");
  }

  const defaultNetworkCode = optional(
    "GAM_DEFAULT_NETWORK_CODE",
    networkAllowlist[0]!,
  );

  if (!networkAllowlist.includes(defaultNetworkCode)) {
    throw new Error(
      `GAM_DEFAULT_NETWORK_CODE (${defaultNetworkCode}) is not in GAM_NETWORK_ALLOWLIST`,
    );
  }

  const apiMode = optional("GAM_API_MODE", "rest");
  if (apiMode !== "rest") {
    throw new Error(`Unsupported GAM_API_MODE: ${apiMode} (only 'rest' is supported)`);
  }

  return {
    credentialsPath: required("GOOGLE_APPLICATION_CREDENTIALS"),
    networkAllowlist,
    defaultNetworkCode,
    readOnly: optional("GAM_READ_ONLY", "true").toLowerCase() === "true",
    confirmTokenTtlSeconds: Number(optional("GAM_CONFIRM_TOKEN_TTL_SECONDS", "120")),
    auditDir: optional("GAM_AUDIT_DIR", "./audit"),
    apiMode,
  };
}

/**
 * Enforce the network allowlist. Throws if the requested network code is not
 * permitted — this is the last line of defense before any GAM call.
 */
export function assertNetworkAllowed(config: Config, networkCode: string): void {
  if (!config.networkAllowlist.includes(networkCode)) {
    throw new Error(
      `Network code ${networkCode} is not in the allowlist. ` +
        `Permitted: ${config.networkAllowlist.join(", ")}`,
    );
  }
}
