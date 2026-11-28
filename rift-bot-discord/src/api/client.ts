import http from "node:http";
import https from "node:https";
import { assertHostAllowed, BlockedHostError, safeLookup } from "./guard.ts";

export interface ServerConnection {
  url: string;
  token: string;
}

export interface ServerStatus {
  version: string;
  motd: string;
  players: { online: number; max: number; list?: string[] };
  performance: { tps: number; mspt: number; targetTps: number };
  uptimeSeconds: number;
  whitelistEnabled: boolean;
}

export interface WhitelistResult {
  name: string;
  uuid: string;
  whitelistEnabled: boolean;
}

/**
 * `code` is the mod's error code (unauthorized, unknown_player, already_whitelisted, ...)
 * or one of the client-side ones: blocked_host, invalid_url, timeout, unreachable, bad_response.
 */
export class RiftApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly body: Record<string, unknown> | undefined;

  constructor(status: number, code: string, message: string, body?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.code = code;
    this.body = body;
  }
}

const TIMEOUT_MS = 8_000;
const MAX_RESPONSE_BYTES = 64 * 1024;

/**
 * Accepts what people paste ("1.2.3.4:8765", "https://mc.example.com/", ".../api/v1")
 * and returns a clean base URL without a trailing slash or API prefix.
 */
export function normalizeBaseUrl(input: string): string {
  let raw = input.trim();
  if (!/^[a-z]+:\/\//i.test(raw)) raw = `http://${raw}`;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new RiftApiError(0, "invalid_url", "That doesn't look like a valid URL.");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new RiftApiError(0, "invalid_url", "Only http:// and https:// URLs are supported.");
  }
  if (url.username || url.password) {
    throw new RiftApiError(0, "invalid_url", "Don't put credentials in the URL; use the token field.");
  }
  const path = url.pathname.replace(/\/+$/, "").replace(/\/api\/v1$/, "");
  return `${url.protocol}//${url.host}${path}`;
}

export class RiftApi {
  readonly allowPrivateHosts: boolean;

  constructor(options: { allowPrivateHosts: boolean }) {
    this.allowPrivateHosts = options.allowPrivateHosts;
  }

  getStatus(conn: ServerConnection): Promise<ServerStatus> {
    return this.request<ServerStatus>(conn, "GET", "/api/v1/status");
  }

  whitelist(conn: ServerConnection, name: string): Promise<WhitelistResult> {
    return this.request<WhitelistResult>(conn, "POST", "/api/v1/whitelist", { name });
  }

  private request<T>(conn: ServerConnection, method: string, path: string, body?: unknown): Promise<T> {
    const url = new URL(normalizeBaseUrl(conn.url) + path);
    if (!this.allowPrivateHosts) {
      try {
        assertHostAllowed(url);
      } catch (e) {
        return Promise.reject(blockedError(e));
      }
    }

    const payload = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    const transport = url.protocol === "https:" ? https : http;

    return new Promise<T>((resolve, reject) => {
      const req = transport.request(
        url,
        {
          method,
          timeout: TIMEOUT_MS,
          lookup: this.allowPrivateHosts ? undefined : safeLookup,
          headers: {
            Authorization: `Bearer ${conn.token}`,
            Accept: "application/json",
            "User-Agent": "rift-bot-discord",
            ...(payload && { "Content-Type": "application/json", "Content-Length": payload.length }),
          },
        },
        (res) => {
          const chunks: Buffer[] = [];
          let size = 0;
          res.on("data", (chunk: Buffer) => {
            size += chunk.length;
            if (size > MAX_RESPONSE_BYTES) {
              req.destroy(new RiftApiError(0, "bad_response", "Server response was too large."));
              return;
            }
            chunks.push(chunk);
          });
          res.on("end", () => {
            const status = res.statusCode ?? 0;
            let json: Record<string, unknown> | undefined;
            try {
              json = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            } catch {
              json = undefined;
            }
            if (!json || typeof json !== "object") {
              return reject(
                new RiftApiError(status, "bad_response", `Unexpected response (HTTP ${status}). Is this the Rift Bot API?`),
              );
            }
            if (status >= 200 && status < 300) return resolve(json as T);
            reject(
              new RiftApiError(
                status,
                typeof json.error === "string" ? json.error : "http_error",
                typeof json.message === "string" ? json.message : `HTTP ${status}`,
                json,
              ),
            );
          });
          res.on("error", reject);
        },
      );

      req.on("timeout", () => req.destroy(new RiftApiError(0, "timeout", "The server took too long to respond.")));
      req.on("error", (err) => {
        if (err instanceof RiftApiError) return reject(err);
        if (err instanceof BlockedHostError) return reject(blockedError(err));
        reject(new RiftApiError(0, "unreachable", `Couldn't reach the server (${(err as NodeJS.ErrnoException).code ?? err.message}).`));
      });
      req.end(payload);
    });
  }
}

function blockedError(e: unknown): RiftApiError {
  return new RiftApiError(
    0,
    "blocked_host",
    `${e instanceof Error ? e.message : "Private address"}. This bot only connects to public addresses; ` +
      "self-host the bot with ALLOW_PRIVATE_HOSTS=true to use a local address.",
  );
}
