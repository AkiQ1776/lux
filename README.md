# Lux

A lightweight Fluxer client for Linux. It runs the normal Fluxer web app in its own
sandboxed window, with a few extras on top.

## Install (Debian / Ubuntu)

1. Download the newest `lux_*_amd64.deb` from [Releases](https://github.com/AkiQ1776/lux/releases/latest).
2. Install it:
   ```sh
   sudo apt install ./lux_*_amd64.deb
   ```
3. Open **Lux** from your app menu and log in to Fluxer.

**Updates are automatic.** Lux checks for a new version every few hours, downloads it
in the background and installs it when you quit Lux (you'll be asked for your password).
You can also use **Check for updates** in the tray icon's menu.

## Install (Windows 10 / 11)

1. Download `Lux-Setup-<version>.exe` from the [latest release](https://github.com/AkiQ1776/lux/releases/latest).
2. Run it. Lux installs for your user only (no admin needed) and adds Desktop and Start menu shortcuts.
3. The installer isn't code-signed, so the first time Windows may say "Windows protected your PC": click **More info → Run anyway**.

Updates download in the background, like on Linux.

## Error reports

When Lux crashes or hits a bug it sends an anonymous report (no names, messages, links, accounts or IP addresses) so it can be fixed. Turn it off in **Lux Plugins → Error reports**. **Lux Plugins → Send diagnostics** sends a fuller check (mic, camera, video) and shows it to you first.

## What's in it

- **Tray icon** with an unread count. Closing the window keeps Lux running in the tray.
- **Voice, video and screen share**, including your PC's sound when you share (without
  the call echoing back to your viewers).
- **Safe downloads**: files go to `~/Downloads/Lux Quarantine` and never open by themselves.
- Links to other sites open in your normal browser.
- **Out of the box**: the Ember theme over a golden island wallpaper, with the title bar hidden. Change it all in **Settings → Lux Themes**: themes you can stack (Afterglow, Ember, Deep Pine, Hoarfrost, Clear Water and the church year), your own wallpaper, a see-through
  slider for Ember, and an option to hide the title bar for a cleaner look.
- **Settings → Lux Plugins**:
  - *Silent typing*: others don't see when you're typing.
  - *Translate*: hover a message and click **Translate** for an English version.
  - *Exact volume*: type a % next to any volume slider (e.g. right-click someone in a call).
  - *Follow system audio*: calls switch to earbuds or a headset the moment they connect.
  - *Focus mode*: mute pop-up notifications now or during quiet hours, except for people you pick.
- **Hotkeys**: mute and deafen from anywhere. Bind the *Toggle mute* and *Toggle deafen*
  actions of Lux to keys in your desktop's keyboard shortcut settings, or run
  `lux --toggle-mute` / `lux --toggle-deafen` from any shortcut tool.
- **Your own themes**: drop `.css` files into `~/.config/lux/themes/`. For quick tweaks,
  use **Edit Quick CSS** in the tray menu.
- If the 1Password CLI (`op`) is installed, **Ctrl+Shift+L** fills your Fluxer login.

Keys: **Ctrl+R** reload, **Ctrl+ +/-/0** zoom, **Ctrl+Q** quit.

## Building

```sh
npm ci
npm start        # run from source
npm run dist     # build dist/lux_*_amd64.deb
```

To publish a release: bump `version` in `app/package.json`, commit, then
`git tag v<version> && git push --tags`. GitHub Actions builds and publishes the `.deb`.

Lux is not affiliated with Fluxer. All built-in themes are original to Lux.
