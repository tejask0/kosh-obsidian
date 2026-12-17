# kosh-obsidian

Public release copy of the Kosh Obsidian plugin (id `kosh`), so BRAT can install it. Source of truth is `~/projects/md-kb/obsidian-plugin`. No secrets here: it is public, never add any. Remote: github.com/tejask0/kosh-obsidian, branch `main`. Author commits as `13568463+tejask0@users.noreply.github.com`.

## Release (BRAT reads the latest GitHub release)
1. Copy `src/` from md-kb `obsidian-plugin/` (the `test/` folder stays there).
2. Bump the version in `manifest.json`, `package.json`, `versions.json` (tag must equal the manifest version).
3. `npm run build`, commit, push, then `gh release create <version> main.js manifest.json --title <version> --notes "..."`.
4. Keep the md-kb copy and this repo's `src/` identical.

Status (2026-12-17): release 0.1.0. Installed through BRAT in real Obsidian 1.14.5 on the laptop; sign-in, sync both ways, conflicts, share, publish, history, rename, delete, reload and mobile emulation all passed against a local server. Real iPhone and Android not tested.

## Test it in real Obsidian (laptop, no docker, no sudo)
- Server: `apt download postgresql-18 libpq5`, `dpkg -x` into a scratch dir, `initdb -L <share dir>` and run it on 5433. Create roles from md-kb `docker/initdb/01-roles.sql` (run statement by statement), `npx drizzle-kit migrate`, `scripts/seed-demo.mts`, `npm run dev` with `DATABASE_URL`/`DATABASE_ADMIN_URL`/`BETTER_AUTH_URL`/`STORAGE=local` in the environment. md-kb `.env.local` on the laptop is a stub with dead DB URLs. The embedded-postgres npm package's install script is blocked by auto mode.
- Obsidian: `Obsidian.AppImage --appimage-extract-and-run --no-sandbox --user-data-dir=<scratch> --remote-debugging-port=9333` with `<scratch>/obsidian.json` listing a throwaway vault. Click "Trust author" with xdotool. Drive it over the debug port (CDP `Runtime.evaluate`, `app` is global).
- BRAT: download its release files into `.obsidian/plugins/obsidian42-brat/`, then `app.plugins.plugins["obsidian42-brat"].betaPlugins.addPlugin("tejask0/kosh-obsidian", false, false, false, "", false, true)`.
- Sign-in: override `window.open` to capture the approve URL, then approve in the database with md-kb `obsidian-plugin/test/.approve.bundle.mjs` (built by `test/run-sim.mjs`).
- `app.emulateMobile(true)` reloads the app; the plugin keeps its token.
