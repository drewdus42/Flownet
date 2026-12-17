# Flownet — Spatial Canvas Browser

Flownet is a cross-platform spatial canvas web browser built on an isolated Firefox/Gecko runtime (`chrome://flownet/content/canvas.xhtml`) with a React + TypeScript canvas UI, native Gecko `JSWindowActor` integration, and a Rust Windows launcher.

## Highlights

- **Infinite Spatial Canvas**: Pan (`Middle-Click + Drag`), smooth zoom (`Scroll`), box-select multiple frames (`Left-Click + Drag`), branch linked frames (`Middle-Click` any link), drag images out of pages or from File Explorer into minimal image frames, and jump anywhere via the bottom-right minimap.
- **Laptop & Mouse Friendly**:
  - `Hold Right-Click + Left-Click` or `Ctrl + 2-Finger Tap` (single `Ctrl + Right-Click`) or `Ctrl + Shift + Z` to zoom smoothly into the hovered frame and back out to full view.
  - `Ctrl + Scroll` (or touchpad pinch) zooms webpages natively with a momentary zoom percentage badge whenever scale ≠ 100%.
  - `Ctrl + Shift + Space` opens the live search & URL launcher.
- **Multi-Canvas Workspaces & Private Mode**: Horizontal emoji canvas strip with drag-and-drop frame transfers, Private Canvases & Private Frames isolated in a separate Gecko container (`usercontextid=999`) cleared on close.
- **OS-Protected Passwords & Autofill**: Shadow DOM credential autofill and smart login capture, gated by Windows Hello / Passkey on Windows and Polkit (`pkexec`) on Linux.
- **Downloads Manager, Focus Mode & PeerJS Sync**: Built-in Gecko downloads manager with radial progress borders, Focus Mode + split-screen `Ctrl + Tab` carousel, HTML5 fullscreen video support, and 4-digit PeerJS sync with Flownet Android.

See [`CONTROLS.txt`](CONTROLS.txt) for the full mouse and keyboard reference.

## Project Structure

- `src/` — React + TypeScript spatial canvas UI, modals, Gecko bridge (`src/utils/nativeBridge.ts`)
- `chrome/` — XUL/XHTML chrome entry (`canvas.xhtml`), icons, and branding assets
- `runtime/flownet.cfg` & `runtime/defaults/pref/autoconfig.js` — Firefox AutoConfig bootloader
- `runtime/actors/` — `FlownetContentChild.sys.mjs` & `FlownetContentParent.sys.mjs` (`JSWindowActor`)
- `launcher/` — Native Rust Windows launcher (`Flownet.exe`) with taskbar AppUserModelID & Precision Touchpad HID support
- `installer/flownet.iss` — Inno Setup script for the Windows installer
- `arch-build/` & `release/arch/PKGBUILD` — Arch Linux `.pkg.tar.gz` packaging scripts

## Building from Source

```bash
npm install
npm run typecheck
npm run build:vite
```

- **Windows Launcher**: `cargo build --release --manifest-path launcher/Cargo.toml`
- **Windows Installer**: compile `installer/flownet.iss` with Inno Setup 6 (`ISCC.exe`) after placing the Firefox Windows x64 runtime in `runtime/`
- **Arch Linux Package**: run `makepkg -si` with `release/arch/PKGBUILD` (or download the prebuilt `.pkg.tar.gz` from [GitHub Releases](../../releases))
