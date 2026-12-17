# Kosh for Obsidian

This is the free Obsidian plugin for [Kosh](https://kosh.ing), and you need a Kosh account to use it.

Your vault stays in sync with your Kosh notes, so the AI apps you connect to Kosh see the same notes you do. The plugin also adds commands to share a note by link, publish it to your blog and open its version history.

## Install with BRAT (before it is in the community store)

1. In Obsidian, open Settings, Community plugins, turn off Restricted mode, and install **BRAT**.
2. Open BRAT's settings and choose **Add beta plugin**.
3. Paste `tejask0/kosh-obsidian` and click **Add plugin**.
4. Go to Settings, Community plugins, and switch **Kosh** on.
5. Open Settings, Kosh, and click **Sign in**. Your browser opens. Approve the device there. There is no password or key to copy.

This works the same on the phone. BRAT updates the plugin for you.

## Commands

Open the command palette and type "Kosh": Sync now, Publish this note, Unpublish this note, Copy share link, Stop sharing this note, Open version history. The same actions are in a note's right-click menu.

## How sync works

- Notes, images, PDFs and canvas files sync while Obsidian is open. Your `.obsidian` settings folder is never synced.
- If you change the same note on two devices, Kosh keeps both and names one `<name> (conflict <date> <device>).md`.
- Deletes go to Kosh's trash and can be restored for 30 days.
- On a phone, sync runs only while Obsidian is open.
- You can switch vault sync off in Settings, Kosh. Share and publish still work and upload only that note.

If you also sync this vault with iCloud, Syncthing or Obsidian Sync, turn one of them off. Two sync tools writing to the same folder can fight.

## Build it yourself

```bash
npm install
npm run build
```

Copy `main.js` and `manifest.json` into `<vault>/.obsidian/plugins/kosh/`.

Licence: MIT.
