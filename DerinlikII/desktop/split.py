#!/usr/bin/env python3
"""Packs release/win-unpacked into zips under 30 MB for download; BIRLESTIR.bat joins the executable again.
python3 DerinlikII/desktop/split.py <output folder>"""
import pathlib, sys, zipfile, zlib
from concurrent.futures import ThreadPoolExecutor
LIMIT, CHUNK, EXE = 28_000_000, 44_000_000, "DerinlikII.exe"
src = pathlib.Path(__file__).resolve().parent / "release/win-unpacked"
out = pathlib.Path(sys.argv[1]); out.mkdir(parents=True, exist_ok=True)
items, exe = [], (src / EXE).read_bytes()
chunks = [exe[i:i + CHUNK] for i in range(0, len(exe), CHUNK)]
for f in sorted(src.rglob("*")):
    if f.is_file() and f.name != EXE: items.append((f.relative_to(src).as_posix(), f.read_bytes()))
names = [f"{EXE}.{i + 1:03}" for i in range(len(chunks))]; items += zip(names, chunks)
with ThreadPoolExecutor(4) as ex: sizes = list(ex.map(lambda it: len(zlib.compress(it[1], 6)) + 300, items))
bins = []   # first fit, largest first
for size, i in sorted(((s, i) for i, s in enumerate(sizes)), reverse=True):
    b = next((b for b in bins if b[0] + size <= LIMIT), None)
    if b is None: bins.append(b := [0, []])
    b[0] += size; b[1].append(i)
n = len(bins); need = names + ["resources.pak", "icudtl.dat", "dxcompiler.dll", "ffmpeg.dll", "resources\\app.asar"]
bat = ["@echo off", 'cd /d "%~dp0"', f"for /l %%n in (1,1,{n}) do if exist \"..\\derinlik2_windows_%%n\\\" xcopy \"..\\derinlik2_windows_%%n\" \".\" /e /y /q >nul 2>nul"]
bat += [f'if not exist "{x}" goto eksik' for x in need]
bat += ["echo Parcalar birlestiriliyor...", f"copy /b {'+'.join(names)} {EXE} >nul", f'for %%A in ({EXE}) do if not "%%~zA"=="{len(exe)}" goto bozuk']
bat += [f"del {x}" for x in names] + [f"echo Tamam. {EXE} hazir.", "goto son", ":eksik", f"echo Eksik parca var. 1-{n} arasi butun zipleri AYNI klasore cikar, sonra tekrar dene.", "goto son", ":bozuk", f"del {EXE}", "echo Bir parca eksik kaldi. Zipleri yeniden cikar.", ":son", "pause", ""]
def pack(k):
    p = out / f"derinlik2_windows_{k + 1}.zip"
    with zipfile.ZipFile(p, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as z:
        for i in bins[k][1]: z.writestr(items[i][0], items[i][1])
        if k == n - 1: z.writestr("BIRLESTIR.bat", "\r\n".join(bat))
    return p
with ThreadPoolExecutor(4) as ex:
    for p in ex.map(pack, range(n)): print(p.name, p.stat().st_size); assert p.stat().st_size < 30_000_000
