# Mainsail Tray

**Your Klipper 3D printer, one click away.** Mainsail Tray puts your [Mainsail](https://docs.mainsail.xyz/)
web interface in the Linux system tray. Click the Voron icon and Mainsail pops up in a small,
borderless, always-on-top window next to the tray. Click anywhere else and it hides again.
You can check a print, move the toolhead or start a job without opening a browser tab.

It is a Linux port of [HASTy](https://github.com/TheAnomalous/HASTy) (Home Assistant System Tray)
by TheAnomalous, rebuilt for Mainsail and Moonraker. It's built with Electron and tested on
CachyOS with KDE Plasma.

![Settings window](docs/settings.png)

## Features

- **Tray icon:** left-click shows or hides Mainsail; right-click opens a menu with
  *Mostrar / ocultar*, *Recargar*, *Abrir en el navegador*, *Ajustes* and *Salir*.
- **Popup window:** frameless, always on top, placed next to the tray or in a corner you choose.
- **Auto-hide:** the window hides when you click elsewhere. **Esc** also hides it, and **F5** or **Ctrl+R** reloads.
- **Settings window** (the interface is in Spanish):
  - **Server:** your Mainsail address, with a **Test** button that asks Moonraker for the Klipper state.
  - **Window:** width × height (applied and previewed live), drag-to-resize, auto-hide, position and zoom (60–125 %).
  - **Appearance:** System, Light, Medium or Dark theme for the app's own windows.
  - **Global hotkey** to show or hide the popup.
  - **Start with the system:** adds an entry to `~/.config/autostart`.
- **Friendly error page** with a *Retry* button when the printer can't be reached.
- **Links that open new tabs** (docs, GitHub…) open in your normal browser.
- **Secure by default:** Mainsail runs sandboxed, with no access to Node.js or your files.

## Install

Ready-made packages are attached to each release on the
[Releases page](https://github.com/celulari/mainsail-tray/releases/latest).
If there's no release yet, build the packages yourself (see [Build](#build)); they appear in `dist/`.

### Arch / CachyOS (package)

Download `mainsail-tray-<version>.pacman`, then run:

```bash
sudo pacman -U mainsail-tray-1.0.2.pacman
```

*Mainsail Tray* then appears in your applications menu.

### Any Linux (AppImage)

```bash
chmod +x mainsail-tray-1.0.2.AppImage
./mainsail-tray-1.0.2.AppImage
```

### From source

```bash
git clone https://github.com/celulari/mainsail-tray.git
cd mainsail-tray
npm install
npm start        # or ./run.sh
```

When you first start the app, the settings window opens. Type the address you use for Mainsail in
your browser (for example `http://voron.local` or `http://192.168.1.50`) and press **Guardar** (Save).

## Build

```bash
npm run build        # Linux: AppImage + .pacman in dist/
npm run build:win    # Windows installer
```

### Publishing a release

Pushing a version tag makes GitHub build the Linux packages and attach them to a new release:

```bash
git tag v1.0.2
git push origin v1.0.2
```

## Notes for Wayland

- The app runs through XWayland so it can place its window next to the tray. Set
  `MAINSAIL_TRAY_WAYLAND=1` to run as a native Wayland app instead.
- If your panel doesn't report where the tray icon is, the popup goes to the panel's corner.
  You can change this in **Ajustes → Posición** (Settings → Position).
- Global hotkeys may not work everywhere on Wayland. Instead, create a system shortcut
  (*System Settings → Shortcuts*) that runs the app. Launching it again shows or hides the popup,
  and `--settings` opens the settings window.
- Settings are stored in `~/.config/mainsail-tray/settings.json`.

## Credits

- Based on [HASTy](https://github.com/TheAnomalous/HASTy) by TheAnomalous (MIT).
- [Mainsail](https://github.com/mainsail-crew/mainsail) and [Klipper](https://www.klipper3d.org/)
  are their own projects; this app only displays your Mainsail page.
- The Voron logo belongs to [Voron Design](https://vorondesign.com/) and is used as the tray icon.

## License

MIT. See [LICENSE](LICENSE).
