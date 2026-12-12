# revenge-favorites

Media Manager for [Revenge](https://github.com/revenge-mod/revenge-bundle) (Discord Android), the
phone half of the Vesktop/Vencord MediaManager plugin.

## Install

Revenge → Settings → Plugins → **+** → paste:

```
https://shibahex.github.io/revenge-favorites/media-manager/
```

## What it does

- Long-press a message with pictures/videos/GIFs:
  **★ Favorite**, **★ Favorite with tag…**, **📱 Local favorite** (stored only on the phone),
  **Edit tags…**, **Remove from favorites**, **Save to phone**, **Media Manager**.
- `/manager` in any chat opens the Media Manager.
- `/favsync` reads your favorites channel again and syncs tags + folders with the PC.
- Media Manager: grid of all favorites with folder/tag chips and search. Tap to send to the
  open chat, hold for tags / local / save / remove.
- Tags stay on each device; move them between PC and phone with export/import.
- Favorites channel: pick a channel in your own server (PC: right-click it; phone: type
  `/favchannel` in it). Favorites can be saved there when Discord's favorites are full, and
  tags + folders sync between PC and phone through it automatically.
- Folders and local favorites are per Discord account and stay on the phone.
  Move them to/from the PC with **Copy export for PC** / **Import from clipboard** in the plugin
  settings (Vesktop: Media Manager → Export for phone / Import).

## Build

```
pnpm install
pnpm build   # -> dist/media-manager/{index.js,manifest.json}
```

`dist/` is published to the `gh-pages` branch.

# Account Switcher

Switch between Discord accounts on the phone, like the desktop account switcher.

```
https://shibahex.github.io/revenge-favorites/account-switcher/
```

- Accounts you log into are remembered automatically (name, avatar, login token).
- Switch with the **Switch Account** button under Edit Profile on the You tab, from the plugin's settings (tap an account), or type `/switch` (optionally `/switch name`).
- **+ Add account** shows the login screen without logging the current account out on Discord's
  servers, so its saved login keeps working.
- Saved logins are stored only on the phone, in the plugin's storage. A login token is full access
  to an account: only install plugins you trust next to it.
