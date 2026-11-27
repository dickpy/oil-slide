import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";

export interface HostCredentialsService {
  resolve: (ref: string) => Promise<{ value: string } | undefined>;
  describe: (ref: string) => Promise<{
    configured: boolean;
    writable: boolean;
    source?: string;
  }>;
}

export interface TokenStatus {
  configured: boolean;
  foundKeys: string[];
  source: string;
}

export interface InspectImageTokenOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
  homeDir?: string;
}

export const IMAGE_TOKEN_REFS = ["OIL_SLIDE_TOKEN", "OIL_TOKEN"] as const;
export const OIL_SLIDE_CONFIG_LABEL = "oil-slide/config.json";

export function resolveOilSlideConfigPath(options: InspectImageTokenOptions = {}): string {
  const env = options.env ?? process.env;
  const platform = options.platform ?? process.platform;
  const home = options.homeDir ?? homedir();
  const p = platform === "win32" ? path.win32 : path.posix;
  const root =
    platform === "win32"
      ? env.APPDATA?.trim() || p.join(home, "AppData", "Roaming")
      : env.XDG_CONFIG_HOME?.trim() || p.join(home, ".config");
  return p.join(root, "oil-slide", "config.json");
}

function getCredentialsService(ctx?: { get?: (name: string) => unknown }): HostCredentialsService | undefined {
  const value = ctx?.get?.("credentials");
  if (typeof value !== "object" || value === null) return undefined;
  const candidate = value as Partial<HostCredentialsService>;
  if (typeof candidate.resolve !== "function" || typeof candidate.describe !== "function") {
    return undefined;
  }
  return candidate as HostCredentialsService;
}

/**
 * Inspect whether Oil Slide image credentials are available, in precedence order:
 * OIL_SLIDE_TOKEN, OIL_TOKEN (via DSH Credentials or env), then oil-slide/config.json
 * (file existence only). Never reads or returns secret plaintext.
 */
export async function inspectImageTokenStatus(
  ctx?: { get?: (name: string) => unknown },
  options: InspectImageTokenOptions = {},
): Promise<TokenStatus> {
  const env = options.env ?? process.env;
  const credentials = getCredentialsService(ctx);
  const foundKeys: string[] = [];
  const sources = new Set<string>();

  for (const ref of IMAGE_TOKEN_REFS) {
    let foundInCredentials = false;
    if (credentials !== undefined) {
      try {
        const info = await credentials.describe(ref);
        if (info.configured) {
          foundKeys.push(ref);
          sources.add(info.source ?? "dsh-credentials");
          foundInCredentials = true;
        }
      } catch {
        // Fall through to env check below.
      }
    }
    if (!foundInCredentials) {
      const envVal = env[ref]?.trim();
      if (envVal !== undefined && envVal !== "") {
        foundKeys.push(ref);
        sources.add("env");
      }
    }
  }

  // Existence check only — never read or print config.json contents.
  const configPath = resolveOilSlideConfigPath(options);
  try {
    const info = await stat(configPath);
    if (info.isFile()) {
      foundKeys.push(OIL_SLIDE_CONFIG_LABEL);
      sources.add("config-file");
    }
  } catch {
    // Config file does not exist or cannot be stat'd.
  }

  return {
    configured: foundKeys.length > 0,
    foundKeys,
    source: sources.size > 0 ? [...sources].join(", ") : "none",
  };
}

/**
 * Resolve secret value for host-side child processes only. Never expose over RPC.
 */
export async function resolveImageToken(
  ctx?: { get?: (name: string) => unknown },
): Promise<{ key: (typeof IMAGE_TOKEN_REFS)[number]; value: string } | undefined> {
  const credentials = getCredentialsService(ctx);
  if (credentials !== undefined) {
    for (const ref of IMAGE_TOKEN_REFS) {
      try {
        const hit = await credentials.resolve(ref);
        const val = hit?.value.trim();
        if (val !== undefined && val !== "") {
          return { key: ref, value: val };
        }
      } catch {
        // Fall through to process.env
      }
    }
  }
  for (const ref of IMAGE_TOKEN_REFS) {
    const val = process.env[ref]?.trim();
    if (val !== undefined && val !== "") {
      return { key: ref, value: val };
    }
  }
  return undefined;
}
