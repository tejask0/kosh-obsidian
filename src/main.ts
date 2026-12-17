import { App, Menu, Notice, Platform, Plugin, PluginSettingTab, Setting, TAbstractFile, TFile } from "obsidian";
import { SyncApi } from "./api";
import { isSyncable, SyncEngine, type SyncState } from "./sync";

/** Working product name; change with the server's src/lib/brand.ts. */
const PRODUCT = "Kosh";

interface Settings {
  serverUrl: string;
  deviceName: string;
  token: string | null;
  /** Keep the whole vault in sync. Share, publish and history work either way. */
  syncEnabled: boolean;
  sync: SyncState;
}

const DEFAULTS: Settings = {
  serverUrl: "https://kosh.ing",
  deviceName: "",
  token: null,
  syncEnabled: true,
  sync: { cursor: 0, base: {} },
};

export default class NotesSyncPlugin extends Plugin {
  settings!: Settings;
  api!: SyncApi;
  engine!: SyncEngine;
  private statusEl!: HTMLElement;
  private signingIn = false;

  async onload() {
    this.settings = Object.assign({}, DEFAULTS, await this.loadData());
    this.settings.sync = Object.assign({ cursor: 0, base: {} }, this.settings.sync);
    if (!this.settings.deviceName) {
      this.settings.deviceName = `${Platform.isMobile ? "Phone" : "Computer"} (${this.app.vault.getName().trim()})`;
    }
    this.api = new SyncApi(
      () => this.settings.serverUrl,
      () => this.settings.token,
    );
    this.statusEl = this.addStatusBarItem();
    this.engine = new SyncEngine(
      this.app,
      this.api,
      () => this.settings.sync,
      () => this.saveData(this.settings),
      (t) => this.setStatus(t),
    );
    this.addSettingTab(new SyncSettingTab(this.app, this));
    this.setStatus(!this.settings.token ? "Not signed in" : this.settings.syncEnabled ? "Waiting to sync" : "Sync off");

    this.app.workspace.onLayoutReady(() => {
      const on = () => this.syncing;
      this.registerEvent(this.app.vault.on("create", (f) => on() && f instanceof TFile && this.engine.onModify(f)));
      this.registerEvent(this.app.vault.on("modify", (f) => on() && f instanceof TFile && this.engine.onModify(f)));
      this.registerEvent(this.app.vault.on("delete", (f) => on() && this.engine.onDelete(f.path)));
      this.registerEvent(this.app.vault.on("rename", (f, old) => on() && f instanceof TFile && this.engine.onRename(f, old)));
      if (this.syncing) void this.engine.fullSync();
    });
    // Obsidian plugins sync only while the app is open; pull every 30 seconds.
    this.registerInterval(
      window.setInterval(() => {
        if (this.syncing) void this.engine.pullChanges();
      }, 30_000),
    );

    this.addCommand({
      id: "sync-now",
      name: "Sync now",
      callback: () =>
        this.whenSignedIn(() =>
          this.settings.syncEnabled ? this.engine.fullSync() : new Notice(`Sync is off: Settings, ${PRODUCT}.`),
        ),
    });
    this.addCommand({
      id: "publish-note",
      name: "Publish this note",
      checkCallback: (checking) => this.noteCommand(checking, (f) => this.runAction("publish", f)),
    });
    this.addCommand({
      id: "unpublish-note",
      name: "Unpublish this note",
      checkCallback: (checking) => this.noteCommand(checking, (f) => this.runAction("unpublish", f)),
    });
    this.addCommand({
      id: "copy-share-link",
      name: "Copy share link",
      checkCallback: (checking) => this.noteCommand(checking, (f) => this.runAction("share", f)),
    });
    this.addCommand({
      id: "stop-sharing",
      name: "Stop sharing this note",
      checkCallback: (checking) => this.noteCommand(checking, (f) => this.runAction("unshare", f)),
    });
    this.addCommand({
      id: "open-history",
      name: "Open version history",
      checkCallback: (checking) => this.noteCommand(checking, (f) => this.openHistory(f)),
    });
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
        if (!(file instanceof TFile) || file.extension !== "md" || !this.settings.token) return;
        menu.addItem((i) => i.setTitle("Copy share link").setIcon("link").onClick(() => this.runAction("share", file)));
        menu.addItem((i) => i.setTitle("Publish to blog").setIcon("globe").onClick(() => this.runAction("publish", file)));
        menu.addItem((i) => i.setTitle("Version history").setIcon("history").onClick(() => this.openHistory(file)));
      }),
    );
  }

  get syncing() {
    return Boolean(this.settings.token && this.settings.syncEnabled);
  }

  async setSyncEnabled(on: boolean) {
    this.settings.syncEnabled = on;
    await this.saveData(this.settings);
    if (this.syncing) void this.engine.fullSync();
    else if (this.settings.token) this.setStatus("Sync off");
  }

  setStatus(text: string) {
    this.statusEl?.setText(`${PRODUCT}: ${text}`);
  }

  private whenSignedIn(fn: () => unknown) {
    if (!this.settings.token) {
      new Notice(`Sign in to ${PRODUCT} first: Settings, ${PRODUCT}.`);
      return;
    }
    void fn();
  }

  private noteCommand(checking: boolean, fn: (f: TFile) => unknown) {
    const f = this.app.workspace.getActiveFile();
    const ok = Boolean(f && f.extension === "md" && this.settings.token && isSyncable(f.path, this.app.vault.configDir));
    if (checking) return ok;
    if (ok && f) void fn(f);
    return ok;
  }

  private async runAction(action: "publish" | "unpublish" | "share" | "unshare", file: TFile) {
    try {
      await this.engine.flush(file.path);
      const r = await this.api.action(action, file.path);
      // The server changed the note's properties: fetch them back.
      if (this.syncing) await this.engine.pullChanges();
      else await this.engine.refresh(file.path);
      if (r.url) {
        await navigator.clipboard.writeText(r.url).catch(() => {});
        new Notice(`${action === "publish" ? "Published" : "Share link copied"}: ${r.url}`, 8000);
      } else {
        new Notice(action === "unpublish" ? "Unpublished" : "Sharing stopped");
      }
    } catch (e) {
      new Notice(`${PRODUCT}: ${(e as Error).message}`);
    }
  }

  private openHistory(file: TFile) {
    const enc = file.path.split("/").map(encodeURIComponent).join("/");
    window.open(`${this.settings.serverUrl.replace(/\/$/, "")}/notes/${enc}?history=1`);
  }

  /** Sign in: the browser opens, the user approves, this device receives its own token. */
  async signIn() {
    if (this.signingIn) return;
    this.signingIn = true;
    try {
      const p = await this.api.startPairing(this.settings.deviceName);
      window.open(p.approveUrl);
      new Notice("Approve this device in the browser window that just opened.", 8000);
      const until = Date.now() + p.expiresInSeconds * 1000;
      while (Date.now() < until) {
        await new Promise((r) => window.setTimeout(r, 2500));
        const c = await this.api.claimPairing(p.id, p.secret);
        if (c.status === "approved" && c.token) {
          this.settings.token = c.token;
          this.settings.sync = { cursor: 0, base: {} };
          await this.saveData(this.settings);
          new Notice(`Signed in to ${PRODUCT}. Syncing your vault.`);
          await this.engine.fullSync();
          return true;
        }
        if (c.status !== "pending") break;
      }
      new Notice("Sign-in timed out. Try again.");
    } catch (e) {
      new Notice(`Sign-in failed: ${(e as Error).message}`);
    } finally {
      this.signingIn = false;
    }
    return false;
  }

  async signOut() {
    this.settings.token = null;
    this.settings.sync = { cursor: 0, base: {} };
    await this.saveData(this.settings);
    this.setStatus("Not signed in");
  }
}

class SyncSettingTab extends PluginSettingTab {
  constructor(
    app: App,
    private plugin: NotesSyncPlugin,
  ) {
    super(app, plugin);
  }

  display() {
    const { containerEl } = this;
    containerEl.empty();
    const s = this.plugin.settings;
    new Setting(containerEl)
      .setName("Server")
      .setDesc(`Leave as is unless ${PRODUCT} support gives you another address.`)
      .addText((t) =>
        t.setValue(s.serverUrl).onChange(async (v) => {
          s.serverUrl = v.trim();
          await this.plugin.saveData(s);
        }),
      );
    new Setting(containerEl)
      .setName("Device name")
      .setDesc("Shown in version history and in your connected devices.")
      .addText((t) =>
        t.setValue(s.deviceName).onChange(async (v) => {
          s.deviceName = v.trim() || s.deviceName;
          await this.plugin.saveData(s);
        }),
      );
    if (s.token) {
      new Setting(containerEl)
        .setName("Signed in")
        .setDesc("Share, publish and version history work on any note.")
        .addButton((b) =>
          b.setButtonText("Sign out").onClick(async () => {
            await this.plugin.signOut();
            this.display();
          }),
        );
      new Setting(containerEl)
        .setName("Sync this vault")
        .setDesc(
          "Notes, images, PDFs and canvas files sync while Obsidian is open. Settings (.obsidian) are not synced. Off: only notes you share or publish go to the server.",
        )
        .addToggle((t) =>
          t.setValue(s.syncEnabled).onChange(async (v) => {
            await this.plugin.setSyncEnabled(v);
            this.display();
          }),
        )
        .addButton((b) =>
          b
            .setButtonText("Sync now")
            .setDisabled(!s.syncEnabled)
            .onClick(() => this.plugin.engine.fullSync()),
        );
    } else {
      new Setting(containerEl)
        .setName("Sign in")
        .setDesc("Opens your browser to approve this device. No password or key to copy.")
        .addButton((b) =>
          b
            .setButtonText("Sign in")
            .setCta()
            .onClick(async () => {
              b.setDisabled(true).setButtonText("Waiting for approval…");
              await this.plugin.signIn();
              this.display();
            }),
        );
    }
  }
}
