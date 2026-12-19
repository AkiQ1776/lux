# Lux

A Fluxer client for Linux and Windows with themes, plugins and better screen share. It loads the normal Fluxer web app in its own window. Not affiliated with Fluxer.

## Install

**Debian / Ubuntu:** download the `.deb` from [Releases](https://github.com/AkiQ1776/lux/releases/latest), then:

```sh
sudo apt install ./lux_*_amd64.deb
```

**Windows 10 / 11:** download and run `Lux-Setup-<version>.exe` from the same page. It isn't code-signed, so Windows may warn you the first time. Click "More info", then "Run anyway".

Lux updates itself. The update downloads in the background and installs when you quit (on Linux it asks for your password).

## Features

- Voice, video and screen share with system sound, without viewers hearing the call echo back
- Tray icon with unread count
- Themes you can stack, your own wallpaper, and an optional hidden title bar (Settings → Lux Themes)
- Church year and holiday themes
- Plugins: silent typing, message translation, exact volume in %, focus mode, clean links, media blur (Settings → Lux Plugins)
- Calls follow your system audio device, so plugging in a headset just works
- Downloads go to `~/Downloads/Lux Quarantine` and never open by themselves
- Fills your login with Ctrl+Shift+L if you have the 1Password CLI (`op`)

For your own CSS, put `.css` files in `~/.config/lux/themes/` or use "Edit Quick CSS" in the tray menu.

To mute or deafen from anywhere, bind `lux --toggle-mute` and `lux --toggle-deafen` to keys in your desktop's shortcut settings.

Other keys: Ctrl+R reload, Ctrl +/-/0 zoom, Ctrl+Q quit.

## Error reports

If Lux crashes or hits an error it sends an anonymous report, without names, messages, links, accounts or IP addresses. You can turn this off in Settings → Lux Plugins → Error reports.

## Building

```sh
npm ci
npm start
npm run dist      # .deb
npm run dist:win  # Windows installer
```

## License

See [LICENSE](LICENSE).
