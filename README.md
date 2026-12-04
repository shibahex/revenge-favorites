# revenge-favorites

Favorite Manager for [Revenge](https://github.com/revenge-mod/revenge-bundle) (Discord Android), the
phone half of the Vesktop/Vencord FavoriteManager plugin.

## Install

Revenge → Settings → Plugins → **+** → paste:

```
https://shibahex.github.io/revenge-favorites/favorite-manager/
```

## What it does

- Long-press a message with pictures/videos/GIFs:
  **★ Favorite**, **★ Favorite with tag…**, **🔒 Private favorite** (kept only on the phone),
  **Edit tags…**, **Remove from favorites**, **Save to phone**, **Favorites manager**.
- Favorites manager: grid of all favorites with folder/tag chips and search. Tap to send to the
  open chat, hold for tags / private / save / remove. Hidden folders stay hidden until you tap 🔒.
- Tags, folders and private favorites are per Discord account and stay on the phone.
  Move them to/from the PC with **Copy export for PC** / **Import from clipboard** in the plugin
  settings (Vesktop: Favorites manager → Export for phone / Import).

## Build

```
pnpm install
pnpm build   # -> dist/favorite-manager/{index.js,manifest.json}
```

`dist/` is published to the `gh-pages` branch.
