#!/usr/bin/env python3
"""
Rebrand the bundled Windows Gecko runtime executable for Flownet.

1. Renames runtime/firefox.exe -> runtime/flownet-browser.exe (if present).
2. Replaces embedded RT_GROUP_ICON / RT_ICON resources with Flownet's app.ico.
3. Updates RT_VERSION (VS_VERSION_INFO) metadata so Task Manager, Volume Mixer,
   and Stream Deck plugins identify the window/audio process as "Flownet".
4. Removes firefox.exe.sig and firefox.VisualElementsManifest.xml if present.

Uses only Python stdlib + Win32 Resource APIs (no external tools required).
"""

from __future__ import annotations

import argparse
import ctypes
from ctypes import wintypes
import json
import os
from pathlib import Path
import shutil
import struct
import sys
import tempfile


RT_ICON = 3
RT_GROUP_ICON = 14
RT_VERSION = 16
LANG_EN_US = 1033


def _align4(buf: bytearray) -> None:
    rem = len(buf) % 4
    if rem:
        buf.extend(b"\x00" * (4 - rem))


def _encode_utf16z(text: str) -> bytes:
    return (text + "\x00").encode("utf-16le")


def _build_version_node(key: str, value: bytes, is_text: bool, children: list[bytes]) -> bytes:
    buf = bytearray()
    # Placeholder for wLength (u16), wValueLength (u16), wType (u16)
    buf.extend(b"\x00" * 6)
    buf.extend(_encode_utf16z(key))
    _align4(buf)

    if is_text:
        # wValueLength for string entries is in WCHARs (including null terminator)
        val_len = len(value) // 2
    else:
        val_len = len(value)

    if value:
        buf.extend(value)
        _align4(buf)

    for child in children:
        _align4(buf)
        buf.extend(child)

    w_type = 1 if is_text else 0
    struct.pack_into("<HHH", buf, 0, len(buf), val_len, w_type)
    return bytes(buf)


def _build_string_entry(key: str, val: str) -> bytes:
    encoded = _encode_utf16z(val)
    return _build_version_node(key, encoded, is_text=True, children=[])


def _parse_version_tuple(version_str: str) -> tuple[int, int, int, int]:
    parts = [p for p in version_str.replace("-", ".").split(".") if p.isdigit()]
    nums = [int(p) & 0xFFFF for p in parts[:4]]
    while len(nums) < 4:
        nums.append(0)
    return nums[0], nums[1], nums[2], nums[3]


def _build_vs_version_info(
    original_ver: bytes | None,
    version_str: str,
    exe_name: str,
    app_name: str = "Flownet",
) -> bytes:
    # Default VS_FIXEDFILEINFO (52 bytes)
    fixed = bytearray(52)
    struct.pack_into("<I", fixed, 0, 0xFEEF04BD)  # dwSignature
    struct.pack_into("<I", fixed, 4, 0x00010000)  # dwStrucVersion
    struct.pack_into("<I", fixed, 28, 0x0000003F)  # dwFileFlagsMask
    struct.pack_into("<I", fixed, 36, 0x00040004)  # dwFileOS (VOS_NT_WINDOWS32)
    struct.pack_into("<I", fixed, 40, 0x00000001)  # dwFileType (VFT_APP)

    if original_ver and len(original_ver) >= 92:
        # Locate VS_FIXEDFILEINFO after "VS_VERSION_INFO\0" + 4-byte align
        sig = struct.pack("<I", 0xFEEF04BD)
        idx = original_ver.find(sig)
        if idx != -1 and idx + 52 <= len(original_ver):
            fixed[:] = original_ver[idx : idx + 52]

    maj, min_, pat, bld = _parse_version_tuple(version_str)
    ms = (maj << 16) | min_
    ls = (pat << 16) | bld
    struct.pack_into("<II", fixed, 8, ms, ls)   # FileVersionMS/LS
    struct.pack_into("<II", fixed, 16, ms, ls)  # ProductVersionMS/LS

    # Language-neutral Unicode table (000004b0) — matches Firefox's original resource
    lang_code = 0x0000
    codepage = 0x04B0
    table_name = f"{lang_code:04x}{codepage:04x}"

    string_entries = [
        _build_string_entry("CompanyName", app_name),
        _build_string_entry("FileDescription", app_name),
        _build_string_entry("FileVersion", version_str),
        _build_string_entry("InternalName", app_name),
        _build_string_entry("LegalCopyright", app_name),
        _build_string_entry("LegalTrademarks", app_name),
        _build_string_entry("OriginalFilename", exe_name),
        _build_string_entry("ProductName", app_name),
        _build_string_entry("ProductVersion", version_str),
    ]

    string_table = _build_version_node(table_name, b"", is_text=True, children=string_entries)
    string_file_info = _build_version_node("StringFileInfo", b"", is_text=True, children=[string_table])

    translation = struct.pack("<HH", lang_code, codepage)
    var_node = _build_version_node("Translation", translation, is_text=False, children=[])
    var_file_info = _build_version_node("VarFileInfo", b"", is_text=True, children=[var_node])

    return _build_version_node(
        "VS_VERSION_INFO",
        bytes(fixed),
        is_text=False,
        children=[string_file_info, var_file_info],
    )


def _parse_ico(ico_path: Path) -> tuple[list[tuple[int, bytes]], bytes]:
    data = ico_path.read_bytes()
    if len(data) < 6:
        raise ValueError(f"Invalid ICO file: {ico_path}")
    reserved, img_type, count = struct.unpack_from("<HHH", data, 0)
    if reserved != 0 or img_type != 1 or count == 0:
        raise ValueError(f"Not a valid icon file: {ico_path}")

    icons: list[tuple[int, bytes]] = []
    grp = bytearray()
    grp.extend(struct.pack("<HHH", 0, 1, count))

    for i in range(count):
        off = 6 + i * 16
        w, h, color_count, b_res, planes, bit_count, size, img_offset = struct.unpack_from(
            "<BBBBHHII", data, off
        )
        if img_offset + size > len(data):
            raise ValueError(f"Corrupt ICO entry {i} in {ico_path}")
        icon_id = i + 1
        img_bytes = data[img_offset : img_offset + size]
        icons.append((icon_id, img_bytes))
        grp.extend(
            struct.pack(
                "<BBBBHHIH",
                w,
                h,
                color_count,
                b_res,
                planes or 1,
                bit_count or 32,
                size,
                icon_id,
            )
        )

    return icons, bytes(grp)


def _setup_kernel32():
    k32 = ctypes.WinDLL("kernel32", use_last_error=True)

    k32.LoadLibraryExW.argtypes = [wintypes.LPCWSTR, wintypes.HANDLE, wintypes.DWORD]
    k32.LoadLibraryExW.restype = wintypes.HMODULE
    k32.FreeLibrary.argtypes = [wintypes.HMODULE]
    k32.FreeLibrary.restype = wintypes.BOOL

    k32.FindResourceExW.argtypes = [wintypes.HMODULE, ctypes.c_void_p, ctypes.c_void_p, wintypes.WORD]
    k32.FindResourceExW.restype = wintypes.HRSRC
    k32.SizeofResource.argtypes = [wintypes.HMODULE, wintypes.HRSRC]
    k32.SizeofResource.restype = wintypes.DWORD
    k32.LoadResource.argtypes = [wintypes.HMODULE, wintypes.HRSRC]
    k32.LoadResource.restype = wintypes.HGLOBAL
    k32.LockResource.argtypes = [wintypes.HGLOBAL]
    k32.LockResource.restype = ctypes.c_void_p

    enum_name_proc = ctypes.WINFUNCTYPE(
        wintypes.BOOL, wintypes.HMODULE, ctypes.c_void_p, ctypes.c_void_p, wintypes.LPARAM
    )
    enum_lang_proc = ctypes.WINFUNCTYPE(
        wintypes.BOOL, wintypes.HMODULE, ctypes.c_void_p, ctypes.c_void_p, wintypes.WORD, wintypes.LPARAM
    )
    k32.EnumResourceNamesW.argtypes = [wintypes.HMODULE, ctypes.c_void_p, enum_name_proc, wintypes.LPARAM]
    k32.EnumResourceNamesW.restype = wintypes.BOOL
    k32.EnumResourceLanguagesW.argtypes = [
        wintypes.HMODULE,
        ctypes.c_void_p,
        ctypes.c_void_p,
        enum_lang_proc,
        wintypes.LPARAM,
    ]
    k32.EnumResourceLanguagesW.restype = wintypes.BOOL

    k32.BeginUpdateResourceW.argtypes = [wintypes.LPCWSTR, wintypes.BOOL]
    k32.BeginUpdateResourceW.restype = wintypes.HANDLE
    k32.UpdateResourceW.argtypes = [
        wintypes.HANDLE,
        ctypes.c_void_p,
        ctypes.c_void_p,
        wintypes.WORD,
        ctypes.c_void_p,
        wintypes.DWORD,
    ]
    k32.UpdateResourceW.restype = wintypes.BOOL
    k32.EndUpdateResourceW.argtypes = [wintypes.HANDLE, wintypes.BOOL]
    k32.EndUpdateResourceW.restype = wintypes.BOOL

    return k32, enum_name_proc, enum_lang_proc


def _read_existing_resources(k32, enum_name_proc, enum_lang_proc, exe_path: Path):
    hmod = k32.LoadLibraryExW(str(exe_path), None, 0x22)
    if not hmod:
        raise OSError(ctypes.get_last_error(), f"LoadLibraryExW failed for {exe_path}")

    try:
        def list_res(rtype: int) -> list[tuple[int | str, list[int]]]:
            out: list[tuple[int | str, list[int]]] = []

            def on_name(h, t, name, lp):
                rid: int | str
                if name and name <= 0xFFFF:
                    rid = int(name)
                elif name:
                    rid = ctypes.wstring_at(name)
                else:
                    return True
                langs: list[int] = []

                def on_lang(h2, t2, n2, lang, lp2):
                    langs.append(int(lang))
                    return True

                k32.EnumResourceLanguagesW(h, t, name, enum_lang_proc(on_lang), 0)
                out.append((rid, langs))
                return True

            k32.EnumResourceNamesW(hmod, ctypes.c_void_p(rtype), enum_name_proc(on_name), 0)
            return out

        icon_groups = list_res(RT_GROUP_ICON)
        icons = list_res(RT_ICON)
        versions = list_res(RT_VERSION)

        orig_ver: bytes | None = None
        if versions:
            vid, vlangs = versions[0]
            if isinstance(vid, int) and vlangs:
                hr = k32.FindResourceExW(hmod, ctypes.c_void_p(RT_VERSION), ctypes.c_void_p(vid), vlangs[0])
                if hr:
                    sz = k32.SizeofResource(hmod, hr)
                    hg = k32.LoadResource(hmod, hr)
                    ptr = k32.LockResource(hg)
                    if ptr and sz:
                        orig_ver = ctypes.string_at(ptr, sz)

        return icon_groups, icons, versions, orig_ver
    finally:
        k32.FreeLibrary(hmod)


def _res_name_arg(rid: int | str) -> ctypes.c_void_p:
    if isinstance(rid, int):
        return ctypes.c_void_p(rid)
    buf = ctypes.create_unicode_buffer(rid)
    return ctypes.cast(buf, ctypes.c_void_p)


def patch_exe_resources(exe_path: Path, ico_path: Path, version_str: str, app_name: str = "Flownet") -> None:
    k32, enum_name_proc, enum_lang_proc = _setup_kernel32()
    icon_groups, old_icons, old_versions, orig_ver = _read_existing_resources(
        k32, enum_name_proc, enum_lang_proc, exe_path
    )

    new_icons, new_group_data = _parse_ico(ico_path)
    new_version_data = _build_vs_version_info(orig_ver, version_str, exe_path.name, app_name=app_name)

    hupd = k32.BeginUpdateResourceW(str(exe_path), False)
    if not hupd:
        raise OSError(ctypes.get_last_error(), f"BeginUpdateResourceW failed for {exe_path}")

    committed = False
    try:
        # Remove old RT_ICON entries so no Firefox icons remain in the binary
        for rid, langs in old_icons:
            name_arg = ctypes.c_void_p(rid) if isinstance(rid, int) else ctypes.create_unicode_buffer(rid)
            for lang in langs:
                k32.UpdateResourceW(hupd, ctypes.c_void_p(RT_ICON), name_arg, lang, None, 0)

        # Write Flownet's RT_ICON frames (IDs 1..N)
        for icon_id, img_bytes in new_icons:
            buf = ctypes.create_string_buffer(img_bytes, len(img_bytes))
            ok = k32.UpdateResourceW(
                hupd,
                ctypes.c_void_p(RT_ICON),
                ctypes.c_void_p(icon_id),
                LANG_EN_US,
                buf,
                len(img_bytes),
            )
            if not ok:
                raise OSError(ctypes.get_last_error(), f"Failed writing RT_ICON {icon_id}")

        # Point every existing RT_GROUP_ICON (including ID 1 and 32512) to Flownet's icon frames
        grp_buf = ctypes.create_string_buffer(new_group_data, len(new_group_data))
        updated_group_ids: set[int | str] = set()
        for rid, langs in icon_groups:
            name_arg = ctypes.c_void_p(rid) if isinstance(rid, int) else ctypes.create_unicode_buffer(rid)
            for lang in langs:
                ok = k32.UpdateResourceW(
                    hupd,
                    ctypes.c_void_p(RT_GROUP_ICON),
                    name_arg,
                    lang,
                    grp_buf,
                    len(new_group_data),
                )
                if not ok:
                    raise OSError(ctypes.get_last_error(), f"Failed writing RT_GROUP_ICON {rid} (lang {lang})")
            updated_group_ids.add(rid)

        for required_gid in (1, 32512):
            if required_gid not in updated_group_ids:
                ok = k32.UpdateResourceW(
                    hupd,
                    ctypes.c_void_p(RT_GROUP_ICON),
                    ctypes.c_void_p(required_gid),
                    LANG_EN_US,
                    grp_buf,
                    len(new_group_data),
                )
                if not ok:
                    raise OSError(ctypes.get_last_error(), f"Failed writing RT_GROUP_ICON {required_gid}")

        # Replace RT_VERSION resource
        ver_buf = ctypes.create_string_buffer(new_version_data, len(new_version_data))
        if old_versions:
            for rid, langs in old_versions:
                name_arg = ctypes.c_void_p(rid) if isinstance(rid, int) else ctypes.create_unicode_buffer(rid)
                for lang in langs:
                    ok = k32.UpdateResourceW(
                        hupd,
                        ctypes.c_void_p(RT_VERSION),
                        name_arg,
                        lang,
                        ver_buf,
                        len(new_version_data),
                    )
                    if not ok:
                        raise OSError(ctypes.get_last_error(), f"Failed writing RT_VERSION {rid} (lang {lang})")
        else:
            ok = k32.UpdateResourceW(
                hupd,
                ctypes.c_void_p(RT_VERSION),
                ctypes.c_void_p(1),
                LANG_EN_US,
                ver_buf,
                len(new_version_data),
            )
            if not ok:
                raise OSError(ctypes.get_last_error(), "Failed writing RT_VERSION 1")

        if not k32.EndUpdateResourceW(hupd, False):
            raise OSError(ctypes.get_last_error(), f"EndUpdateResourceW failed for {exe_path}")
        committed = True
    finally:
        if not committed:
            k32.EndUpdateResourceW(hupd, True)


def resolve_version(repo_root: Path, explicit: str | None) -> str:
    if explicit:
        return explicit.lstrip("v")
    env_ver = os.environ.get("FLOWNET_VERSION")
    if env_ver:
        return env_ver.lstrip("v")
    pkg = repo_root / "package.json"
    if pkg.is_file():
        data = json.loads(pkg.read_text(encoding="utf-8"))
        if data.get("version"):
            return str(data["version"]).lstrip("v")
    return "1.0.0"


def main() -> int:
    if sys.platform != "win32":
        print("Skipping Windows runtime rebranding on non-Windows platform.")
        return 0

    parser = argparse.ArgumentParser(description="Rebrand Flownet's bundled Windows Gecko executable.")
    parser.add_argument("--runtime-dir", type=Path, default=None, help="Path to runtime directory")
    parser.add_argument("--ico", type=Path, default=None, help="Path to Flownet app.ico")
    parser.add_argument("--version", type=str, default=None, help="Version string for VS_VERSION_INFO")
    parser.add_argument("--exe-name", type=str, default="flownet-browser.exe", help="Target executable filename")
    args = parser.parse_args()

    repo_root = Path(__file__).resolve().parent.parent
    runtime_dir = (args.runtime_dir or (repo_root / "runtime")).resolve()
    ico_path = (args.ico or (repo_root / "app.ico")).resolve()
    version_str = resolve_version(repo_root, args.version)

    if not ico_path.is_file():
        raise FileNotFoundError(f"Icon file not found: {ico_path}")

    orig_exe = runtime_dir / "firefox.exe"
    target_exe = runtime_dir / args.exe_name

    if orig_exe.is_file():
        src_exe = orig_exe
    elif target_exe.is_file():
        src_exe = target_exe
    else:
        raise FileNotFoundError(f"Neither {orig_exe} nor {target_exe} exists.")

    # Patch on a temporary copy outside OneDrive/sync folders so EndUpdateResourceW
    # avoids transient locking errors, and only replace runtime/ once patching succeeds.
    with tempfile.TemporaryDirectory(prefix="flownet-rebrand-") as tmp_dir:
        staged_exe = Path(tmp_dir) / args.exe_name
        shutil.copy2(str(src_exe), str(staged_exe))
        patch_exe_resources(staged_exe, ico_path, version_str, app_name="Flownet")
        shutil.move(str(staged_exe), str(target_exe))

    if orig_exe.is_file() and orig_exe.resolve() != target_exe.resolve():
        orig_exe.unlink()
        print(f"Renamed {orig_exe.name} -> {target_exe.name}")

    for leftover in ("firefox.exe.sig", "firefox.VisualElementsManifest.xml"):
        p = runtime_dir / leftover
        if p.is_file():
            p.unlink()
            print(f"Removed {leftover}")

    print(f"Patched {target_exe} with Flownet icon ({ico_path.name}) and version metadata ({version_str}).")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
