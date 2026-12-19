import { type App, normalizePath, Notice, TFile } from "obsidian";
import { ApiError, type Change, type Kind, type SyncApi } from "./api";

/**
 * Two-way sync between this vault and the server.
 *
 * `base[path]` is the server hash this device last agreed on. With it, each
 * side can tell who changed what:
 *   local == base, remote differs  -> pull
 *   remote == base, local differs  -> push
 *   both differ                    -> push with the old base; the server keeps
 *                                     both copies (conflict file) and we pull.
 */

const NOTE_EXT = ["md", "canvas"];
const FILE_EXT: Record<string, number> = {
  png: 10, jpg: 10, jpeg: 10, gif: 10, webp: 10, pdf: 10, mp4: 25, webm: 25,
  m4a: 25, docx: 10, xlsx: 10, pptx: 10, xls: 10, json: 10, csv: 10, py: 10, base: 10,
};

export interface SyncState {
  cursor: number;
  base: Record<string, string>;
}

export function kindOf(path: string): Kind | null {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  if (NOTE_EXT.includes(ext)) return "note";
  if (ext in FILE_EXT) return "file";
  return null;
}

/** Paths the server accepts: no dot folders (.obsidian, .trash), known types only. */
export function isSyncable(path: string, configDir: string) {
  if (path.startsWith(configDir + "/")) return false;
  if (path.split("/").some((p) => p.startsWith("."))) return false;
  return kindOf(path) !== null;
}

async function sha256(data: string | ArrayBuffer) {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : new Uint8Array(data);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export class SyncEngine {
  /**
   * Paths this engine is writing right now. Their vault events are echoes; push()
   * also skips any file whose hash already equals the synced base, so a late
   * echo is harmless and a real edit right after a pull is never lost.
   */
  private writing = new Set<string>();
  private running: Promise<void> | null = null;
  private pushTimers = new Map<string, number>();

  constructor(
    private app: App,
    private api: SyncApi,
    private state: () => SyncState,
    private save: () => Promise<void>,
    private status: (text: string) => void,
  ) {}

  private syncable(path: string) {
    return isSyncable(path, this.app.vault.configDir);
  }

  private async localHash(file: TFile) {
    return kindOf(file.path) === "note" ? sha256(await this.app.vault.read(file)) : sha256(await this.app.vault.readBinary(file));
  }

  private tooBig(file: TFile) {
    const ext = file.extension.toLowerCase();
    const limitMb = kindOf(file.path) === "note" ? 5 : FILE_EXT[ext];
    return file.stat.size > limitMb * 1024 * 1024;
  }

  // ---------- single-path operations ----------

  private async ensureFolder(path: string) {
    const dir = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (dir && !this.app.vault.getAbstractFileByPath(dir)) {
      await this.app.vault.createFolder(dir).catch(() => {});
    }
  }

  private async pull(path: string, kind: Kind) {
    this.writing.add(path);
    try {
      const existing = this.app.vault.getAbstractFileByPath(path);
      await this.ensureFolder(path);
      let hash: string;
      if (kind === "note") {
        const content = await this.api.getNote(path);
        hash = await sha256(content);
        if (existing instanceof TFile) await this.app.vault.modify(existing, content);
        else await this.app.vault.create(path, content);
      } else {
        const data = await this.api.getFile(path);
        hash = await sha256(data);
        if (existing instanceof TFile) await this.app.vault.modifyBinary(existing, data);
        else await this.app.vault.createBinary(path, data);
      }
      this.state().base[path] = hash;
    } finally {
      this.writing.delete(path);
    }
  }

  private async push(file: TFile) {
    const local = await this.localHash(file);
    if (local === this.state().base[file.path]) return; // nothing new (or our own write)
    if (this.tooBig(file)) {
      new Notice(`Not synced: ${file.path} is over the size limit.`);
      return;
    }
    const base = this.state().base[file.path] ?? null;
    const res =
      kindOf(file.path) === "note"
        ? await this.api.putNote(file.path, await this.app.vault.read(file), base)
        : await this.api.putFile(file.path, await this.app.vault.readBinary(file), base);
    if (res.conflict) {
      new Notice(`Changed in two places: kept both. Your version is in "${res.conflictPath}".`, 8000);
      await this.pull(file.path, kindOf(file.path)!);
      if (res.conflictPath) await this.pull(res.conflictPath, kindOf(res.conflictPath)!);
    } else {
      this.state().base[file.path] = res.hash;
    }
  }

  private async trashLocal(path: string) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) {
      this.writing.add(path);
      await this.app.fileManager.trashFile(f);
      this.writing.delete(path);
    }
    delete this.state().base[path];
  }

  // ---------- full and incremental sync ----------

  /** Compares every local and remote path. Run on sign-in and on startup. */
  async fullSync() {
    return this.exclusive(async () => {
      this.status("Syncing…");
      const snap = await this.api.snapshot();
      const remote = new Map(snap.items.map((i) => [i.path, i]));
      const local = new Map(this.app.vault.getFiles().filter((f) => this.syncable(f.path)).map((f) => [f.path, f]));
      const base = this.state().base;
      for (const path of new Set([...remote.keys(), ...local.keys()])) {
        try {
          const r = remote.get(path);
          const l = local.get(path);
          const b = base[path];
          if (l && r) {
            const lh = await this.localHash(l);
            if (lh === r.hash) base[path] = r.hash;
            else if (b === lh || r.hash === "") await this.pull(path, r.kind);
            else await this.push(l);
          } else if (l) {
            if (b) await this.trashLocal(path); // deleted on the server
            else await this.push(l);
          } else if (r) {
            if (b) {
              await this.api.remove(path, b); // deleted here
              delete base[path];
            } else await this.pull(path, r.kind);
          }
        } catch (e) {
          console.error("[mdkb] sync failed for", path, e);
        }
      }
      this.state().cursor = snap.cursor;
      await this.save();
      await this.pullChangesUnlocked();
    });
  }

  /** Applies server changes since the cursor. Runs on a timer. */
  async pullChanges() {
    return this.exclusive(() => this.pullChangesUnlocked());
  }

  private async pullChangesUnlocked() {
    let more = true;
    while (more) {
      const page = await this.api.changes(this.state().cursor);
      for (const c of page.changes) await this.applyChange(c).catch((e) => console.error("[mdkb] change failed", c.path, e));
      this.state().cursor = page.cursor;
      more = page.hasMore;
      await this.save();
    }
    this.status(`Synced ${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`);
  }

  private async applyChange(c: Change) {
    if (!this.syncable(c.path)) return;
    const base = this.state().base;
    const file = this.app.vault.getAbstractFileByPath(c.path);
    const local = file instanceof TFile ? file : null;
    if (c.op === "delete") {
      if (local && (await this.localHash(local)) === base[c.path]) await this.trashLocal(c.path);
      else delete base[c.path];
      return;
    }
    if (base[c.path] === c.hash) return;
    if (!local) return this.pull(c.path, c.kind);
    const lh = await this.localHash(local);
    if (lh === c.hash) base[c.path] = c.hash!;
    else if (lh === base[c.path] || base[c.path] === undefined) await this.pull(c.path, c.kind);
    else await this.push(local); // changed here too: server keeps both
  }

  private async exclusive(fn: () => Promise<void>) {
    while (this.running) await this.running.catch(() => {});
    this.running = fn()
      .catch((e) => {
        if (e instanceof ApiError && e.status === 401) this.status("Signed out");
        else {
          this.status("Sync error");
          console.error("[mdkb]", e);
        }
      })
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  // ---------- vault events ----------

  onModify(file: TFile) {
    if (!this.syncable(file.path) || this.writing.has(file.path)) return;
    window.clearTimeout(this.pushTimers.get(file.path));
    this.pushTimers.set(
      file.path,
      window.setTimeout(() => {
        this.pushTimers.delete(file.path);
        void this.exclusive(async () => {
          const f = this.app.vault.getAbstractFileByPath(file.path);
          if (f instanceof TFile) await this.push(f);
          await this.save();
        });
      }, 2000),
    );
  }

  onDelete(path: string) {
    if (!this.syncable(path) || this.writing.has(path)) return;
    const b = this.state().base[path];
    if (!b) return;
    void this.exclusive(async () => {
      await this.api.remove(path, b);
      delete this.state().base[path];
      await this.save();
    });
  }

  onRename(file: TFile, oldPath: string) {
    if (this.writing.has(file.path) || this.writing.has(oldPath)) return;
    const wasSynced = this.syncable(oldPath) && this.state().base[oldPath];
    void this.exclusive(async () => {
      if (wasSynced && this.syncable(file.path)) {
        try {
          await this.api.move(oldPath, file.path);
          this.state().base[file.path] = this.state().base[oldPath];
          delete this.state().base[oldPath];
        } catch {
          await this.push(file);
        }
      } else if (this.syncable(file.path)) {
        await this.push(file);
      } else if (wasSynced) {
        await this.api.remove(oldPath, this.state().base[oldPath]);
        delete this.state().base[oldPath];
      }
      await this.save();
    });
  }

  /** Pull one file now (after publish/share when whole-vault sync is off). */
  async refresh(path: string) {
    const kind = kindOf(path);
    if (!kind) return;
    await this.exclusive(async () => {
      await this.pull(normalizePath(path), kind);
      await this.save();
    });
  }

  /** Push one file now (before publish/share so the server has the latest text). */
  async flush(path: string) {
    window.clearTimeout(this.pushTimers.get(path));
    this.pushTimers.delete(path);
    await this.exclusive(async () => {
      const f = this.app.vault.getAbstractFileByPath(normalizePath(path));
      if (f instanceof TFile && this.syncable(f.path)) await this.push(f);
      await this.save();
    });
  }
}
