# kosh-obsidian

Public release copy of the Kosh Obsidian plugin (id `kosh`), so BRAT can install it. Source of truth is `~/projects/md-kb/obsidian-plugin`. No secrets here: it is public, never add any. Remote: github.com/tejask0/kosh-obsidian, branch `main`. Author commits as `13568463+tejask0@users.noreply.github.com`.

## Release (BRAT reads the latest GitHub release)
1. Copy `src/` from md-kb `obsidian-plugin/` (the `test/` folder stays there).
2. Bump the version in `manifest.json`, `package.json`, `versions.json` (tag must equal the manifest version).
3. `npm run build`, commit, push, then `gh release create <version> main.js manifest.json --title <version> --notes "..."`.
4. Keep the md-kb copy and this repo's `src/` identical.

Status (2026-12-19): release 0.1.2 (5 MB notes, more file types; not yet tested in real Obsidian). 0.1.1 test record (2026-12-17): Real Obsidian 1.14.5 on the laptop (local server): sign-in, sync both ways, conflicts, share, publish, history, rename, delete, reload, mobile emulation pass. Real Android (Redmi, Obsidian 1.15.1, BRAT install, prod kosh.ing, Google login): install, load, settings, sign-in, push, pull, delete, rename, share, history, reload pass; publish is refused on a trial account by design (server change pending, Tejas decides). Not tested on a phone: conflicts, sign out, iOS. Phone bugs fixed in source 2026-12-17 (device-name trailing space here; More menu and email-based share handle in md-kb, deployed 2026-12-17, More menu unchecked on a phone); release 0.1.1 out (BRAT updates phones on next check).

## Test it in real Obsidian (laptop, no docker, no sudo)
- Server: `apt download postgresql-18 libpq5`, `dpkg -x` into a scratch dir, `initdb -L <share dir>` and run it on 5433. Create roles from md-kb `docker/initdb/01-roles.sql` (run statement by statement), `npx drizzle-kit migrate`, `scripts/seed-demo.mts`, `npm run dev` with `DATABASE_URL`/`DATABASE_ADMIN_URL`/`BETTER_AUTH_URL`/`STORAGE=local` in the environment. md-kb `.env.local` on the laptop is a stub with dead DB URLs. The embedded-postgres npm package's install script is blocked by auto mode.
- Obsidian: `Obsidian.AppImage --appimage-extract-and-run --no-sandbox --user-data-dir=<scratch> --remote-debugging-port=9333` with `<scratch>/obsidian.json` listing a throwaway vault. Click "Trust author" with xdotool. Drive it over the debug port (CDP `Runtime.evaluate`, `app` is global).
- BRAT: download its release files into `.obsidian/plugins/obsidian42-brat/`, then `app.plugins.plugins["obsidian42-brat"].betaPlugins.addPlugin("tejask0/kosh-obsidian", false, false, false, "", false, true)`.
- Sign-in: override `window.open` to capture the approve URL, then approve in the database with md-kb `obsidian-plugin/test/.approve.bundle.mjs` (built by `test/run-sim.mjs`).
- `app.emulateMobile(true)` reloads the app; the plugin keeps its token.
