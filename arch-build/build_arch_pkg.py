import io
import os
import tarfile
import time
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ARCH_BUILD = ROOT / "arch-build"
OUT_DIR = ROOT / "release" / "arch"
OUT_DIR.mkdir(parents=True, exist_ok=True)

PKG_VER = os.environ.get("FLOWNET_VERSION", "1.0.2").lstrip("v")
PKG_REL = os.environ.get("FLOWNET_PKGREL", "1")
FIREFOX_URL = "https://download.mozilla.org/?product=firefox-latest-ssl&os=linux64&lang=en-US"
FIREFOX_TAR = ARCH_BUILD / "firefox-linux64.tar.xz"
PAYLOAD_TAR = OUT_DIR / "flownet-arch-payload.tar.gz"
PKG_TAR = OUT_DIR / f"flownet-browser-{PKG_VER}-{PKG_REL}-x86_64.pkg.tar.gz"

NOW = int(time.time())

if not FIREFOX_TAR.is_file():
    print(f"Downloading Firefox Linux x86_64 runtime to {FIREFOX_TAR}...")
    req = urllib.request.Request(FIREFOX_URL, headers={"User-Agent": "Flownet-Builder/1.0"})
    with urllib.request.urlopen(req) as resp, open(FIREFOX_TAR, "wb") as out_f:
        while True:
            chunk = resp.read(1024 * 1024)
            if not chunk:
                break
            out_f.write(chunk)
    print(f"Downloaded {FIREFOX_TAR} ({FIREFOX_TAR.stat().st_size} bytes)")


def read_lf(path: Path) -> bytes:
    return path.read_bytes().replace(b"\r\n", b"\n")


def add_bytes(tf: tarfile.TarFile, arcname: str, data: bytes, mode: int = 0o644):
    ti = tarfile.TarInfo(name=arcname)
    ti.size = len(data)
    ti.mode = mode
    ti.mtime = NOW
    ti.uid = 0
    ti.gid = 0
    ti.uname = "root"
    ti.gname = "root"
    tf.addfile(ti, io.BytesIO(data))


def add_dir(tf: tarfile.TarFile, arcname: str, mode: int = 0o755):
    ti = tarfile.TarInfo(name=arcname)
    ti.type = tarfile.DIRTYPE
    ti.mode = mode
    ti.mtime = NOW
    ti.uid = 0
    ti.gid = 0
    ti.uname = "root"
    ti.gname = "root"
    tf.addfile(ti)


# 1. Build flownet-arch-payload.tar.gz (for PKGBUILD / makepkg -si)
with tarfile.open(PAYLOAD_TAR, "w:gz") as ptf:
    add_dir(ptf, "flownet-payload")
    add_dir(ptf, "flownet-payload/chrome")
    add_dir(ptf, "flownet-payload/chrome/dist")
    add_dir(ptf, "flownet-payload/actors")

    add_bytes(ptf, "flownet-payload/chrome.manifest", read_lf(ROOT / "chrome.manifest"), 0o644)
    add_bytes(ptf, "flownet-payload/autoconfig.js", read_lf(ROOT / "runtime" / "defaults" / "pref" / "autoconfig.js"), 0o644)
    add_bytes(ptf, "flownet-payload/flownet.cfg", read_lf(ROOT / "runtime" / "flownet.cfg"), 0o644)
    add_bytes(ptf, "flownet-payload/flownet", read_lf(ARCH_BUILD / "flownet.sh"), 0o755)
    add_bytes(ptf, "flownet-payload/flownet.desktop", read_lf(ARCH_BUILD / "flownet.desktop"), 0o644)
    add_bytes(ptf, "flownet-payload/flownet.png", (ROOT / "Flownet Logo.png").read_bytes(), 0o644)

    for rel in ["canvas.xhtml", "logo.png", "dist/app.js", "dist/app.css"]:
        src = ROOT / "chrome" / rel
        if src.is_file():
            add_bytes(ptf, f"flownet-payload/chrome/{rel}", src.read_bytes(), 0o644)

    for actor in (ROOT / "runtime" / "actors").glob("*.sys.mjs"):
        add_bytes(ptf, f"flownet-payload/actors/{actor.name}", read_lf(actor), 0o644)

print(f"Built {PAYLOAD_TAR} ({PAYLOAD_TAR.stat().st_size} bytes)")

# 2. Build ready-to-install Arch Linux pacman package (.pkg.tar.gz)
total_size = 0
added_dirs = set()


def ensure_dirs(tf: tarfile.TarFile, arcname: str):
    parts = arcname.split("/")[:-1]
    cur = ""
    for p in parts:
        cur = f"{cur}/{p}" if cur else p
        if cur not in added_dirs:
            added_dirs.add(cur)
            add_dir(tf, cur, 0o755)


# Collect Firefox Linux x86_64 entries & compute installed size first
ff_entries = []
with tarfile.open(FIREFOX_TAR, "r:xz") as ftf:
    for m in ftf.getmembers():
        # Strip leading "firefox/" prefix
        rel = m.name
        if rel == "firefox" or rel == "firefox/":
            continue
        if rel.startswith("firefox/"):
            rel = rel[len("firefox/"):]
        if not rel:
            continue
        data = None
        if m.isfile():
            f = ftf.extractfile(m)
            data = f.read() if f else b""
            total_size += len(data)
        ff_entries.append((m, rel, data))

extra_files = [
    ("opt/flownet/chrome.manifest", read_lf(ROOT / "chrome.manifest"), 0o644),
    ("opt/flownet/chrome/canvas.xhtml", (ROOT / "chrome" / "canvas.xhtml").read_bytes(), 0o644),
    ("opt/flownet/chrome/logo.png", (ROOT / "chrome" / "logo.png").read_bytes(), 0o644),
    ("opt/flownet/chrome/dist/app.js", (ROOT / "chrome" / "dist" / "app.js").read_bytes(), 0o644),
    ("opt/flownet/chrome/dist/app.css", (ROOT / "chrome" / "dist" / "app.css").read_bytes(), 0o644),
    ("opt/flownet/runtime/browser/chrome/icons/default/flownet-canvas-window.png", (ROOT / "Flownet Logo.png").read_bytes(), 0o644),
    ("opt/flownet/runtime/browser/chrome/icons/default/default128.png", (ROOT / "Flownet Logo.png").read_bytes(), 0o644),
    ("opt/flownet/runtime/defaults/pref/autoconfig.js", read_lf(ROOT / "runtime" / "defaults" / "pref" / "autoconfig.js"), 0o644),
    ("opt/flownet/runtime/flownet.cfg", read_lf(ROOT / "runtime" / "flownet.cfg"), 0o644),
    ("usr/bin/flownet", read_lf(ARCH_BUILD / "flownet.sh"), 0o755),
    ("usr/share/applications/flownet.desktop", read_lf(ARCH_BUILD / "flownet.desktop"), 0o644),
    ("usr/share/icons/hicolor/256x256/apps/flownet.png", (ROOT / "Flownet Logo.png").read_bytes(), 0o644),
]
for actor in (ROOT / "runtime" / "actors").glob("*.sys.mjs"):
    extra_files.append((f"opt/flownet/runtime/actors/{actor.name}", read_lf(actor), 0o644))

for _, data, _ in extra_files:
    total_size += len(data)

pkginfo = f"""# Generated for Arch Linux pacman
pkgname = flownet-browser
pkgbase = flownet-browser
pkgver = {PKG_VER}-{PKG_REL}
pkgdesc = Flownet Spatial Canvas Browser (Gecko Edition)
url = https://github.com/drewdus42/Flownet
builddate = {NOW}
packager = Flownet Builder <flownet@localhost>
size = {total_size}
arch = x86_64
license = MPL-2.0
depend = gtk3
depend = libxt
depend = mime-types
depend = dbus-glib
depend = nss
depend = ttf-font
depend = polkit
depend = alsa-lib
optdepend = networkmanager: Location detection via available WiFi networks
""".encode("utf-8")

with tarfile.open(PKG_TAR, "w:gz", compresslevel=6) as out:
    # .PKGINFO MUST be first in an Arch pacman package
    add_bytes(out, ".PKGINFO", pkginfo, 0o644)

    for m, rel, data in ff_entries:
        arc = f"opt/flownet/runtime/{rel}"
        if m.isdir():
            if arc not in added_dirs:
                ensure_dirs(out, arc + "/_")
                added_dirs.add(arc)
                add_dir(out, arc, m.mode or 0o755)
        elif m.issym():
            ensure_dirs(out, arc)
            ti = tarfile.TarInfo(name=arc)
            ti.type = tarfile.SYMTYPE
            ti.linkname = m.linkname
            ti.mode = 0o777
            ti.mtime = m.mtime or NOW
            ti.uid = 0
            ti.gid = 0
            ti.uname = "root"
            ti.gname = "root"
            out.addfile(ti)
        elif m.isfile():
            ensure_dirs(out, arc)
            add_bytes(out, arc, data, m.mode or 0o644)

    for arc, data, mode in extra_files:
        ensure_dirs(out, arc)
        add_bytes(out, arc, data, mode)

print(f"Built {PKG_TAR} ({PKG_TAR.stat().st_size} bytes, installed size {total_size} bytes)")
