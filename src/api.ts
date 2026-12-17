import { requestUrl } from "obsidian";

/** Thin client for the server's /api/sync endpoints. Uses requestUrl, which works on desktop and mobile without CORS. */

export type Kind = "note" | "file";
export interface RemoteItem {
  path: string;
  kind: Kind;
  hash: string;
  size: number;
}
export interface Change {
  path: string;
  kind: Kind;
  op: "upsert" | "delete";
  hash: string | null;
}
export interface PutResult {
  path: string;
  hash: string;
  conflict: boolean;
  conflictPath?: string;
}

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}

export class SyncApi {
  constructor(
    private base: () => string,
    private token: () => string | null,
  ) {}

  private url(op: string, query?: Record<string, string>) {
    const q = query ? `?${new URLSearchParams(query)}` : "";
    return `${this.base().replace(/\/$/, "")}/api/sync/${op}${q}`;
  }

  private async call(method: string, op: string, opts: { query?: Record<string, string>; json?: unknown; body?: ArrayBuffer; auth?: boolean } = {}) {
    const headers: Record<string, string> = {};
    if (opts.auth !== false) {
      const t = this.token();
      if (!t) throw new ApiError(401, "Not signed in");
      headers.Authorization = `Bearer ${t}`;
    }
    const res = await requestUrl({
      url: this.url(op, opts.query),
      method,
      headers,
      contentType: opts.json !== undefined ? "application/json" : opts.body ? "application/octet-stream" : undefined,
      body: opts.json !== undefined ? JSON.stringify(opts.json) : opts.body,
      throw: false,
    });
    if (res.status >= 400) {
      let msg = `HTTP ${res.status}`;
      try {
        msg = res.json?.error ?? msg;
      } catch {
        /* not JSON */
      }
      throw new ApiError(res.status, msg);
    }
    return res;
  }

  async startPairing(device: string) {
    return (await this.call("POST", "pair/start", { json: { device }, auth: false })).json as {
      id: string;
      secret: string;
      approveUrl: string;
      expiresInSeconds: number;
    };
  }
  async claimPairing(id: string, secret: string) {
    return (await this.call("POST", "pair/claim", { json: { id, secret }, auth: false })).json as {
      status: "pending" | "approved" | "expired" | "claimed" | "unknown";
      token?: string;
    };
  }
  async whoami() {
    return (await this.call("GET", "whoami")).json as { device: string };
  }
  async snapshot() {
    return (await this.call("GET", "snapshot")).json as { cursor: number; items: RemoteItem[] };
  }
  async changes(since: number) {
    return (await this.call("GET", "changes", { query: { since: String(since) } })).json as {
      cursor: number;
      hasMore: boolean;
      changes: Change[];
    };
  }
  async getNote(path: string) {
    return ((await this.call("GET", "note", { query: { path } })).json as { content: string }).content;
  }
  async getFile(path: string) {
    return (await this.call("GET", "file", { query: { path } })).arrayBuffer;
  }
  async putNote(path: string, content: string, baseHash: string | null) {
    return (await this.call("PUT", "note", { json: { path, content, baseHash } })).json as PutResult;
  }
  async putFile(path: string, data: ArrayBuffer, baseHash: string | null) {
    const query: Record<string, string> = { path };
    if (baseHash) query.baseHash = baseHash;
    return (await this.call("PUT", "file", { query, body: data })).json as PutResult;
  }
  async remove(path: string, baseHash: string | null) {
    return (await this.call("POST", "delete", { json: { path, baseHash } })).json as { deleted: boolean };
  }
  async move(from: string, to: string) {
    return (await this.call("POST", "move", { json: { from, to } })).json;
  }
  async action(action: "publish" | "unpublish" | "share" | "unshare", path: string) {
    return (await this.call("POST", "action", { json: { action, path } })).json as { url?: string };
  }
}
