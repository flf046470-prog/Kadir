#!/usr/bin/env python3
"""Lists the sequel's Turkish texts (src/*.js and the title page make.py writes) that i18n/en.json, or the first game's
en.json, does not translate. Exit code 1 when any is missing. Usage: python3 DerinlikII/strings.py"""
import json, pathlib, re, sys
here = pathlib.Path(__file__).resolve().parent
en = {}
for f in (here.parent / "DerinlikWeb/i18n/en.json", here / "i18n/en.json"):
    en.update(json.loads(f.read_text(encoding="utf-8")))
LIT = re.compile(r"'((?:[^'\\\n]|\\.)*)'|\"((?:[^\"\\\n]|\\.)*)\"")
found = []
for f in sorted((here / "src").glob("*.js")):
    for line in f.read_text(encoding="utf-8").splitlines():
        line = re.sub(r"(^|\s)//.*$|^\s*(/\*\*?|\*).*$", "", line)
        for m in LIT.finditer(line):
            s = (m.group(1) if m.group(1) is not None else m.group(2)).replace("\\'", "'")
            if re.search(r"[A-Za-zÇĞİÖŞÜçğıöşüÂâ]{2}", s) and (re.search(r"[çğıöşüÇĞİÖŞÜ]", s) or (re.search(r"[ .!?]", s) and not re.search(r"[{};:/#]|px |^\.", s))):
                found.append(s)
IDS = {"go ghost"}   # not shown to the player
found += re.findall(r"(?:sub|lede|eyebrow)\">([^<]+)<", (here / "build/game2.html").read_text(encoding="utf-8")) if (here / "build/game2.html").exists() else []
missing = [s for s in dict.fromkeys(x.strip() for x in found) if s and s not in en and s not in IDS and not re.search(r'^derinlik|^rgba|\$\{', s)]
print(json.dumps(missing, ensure_ascii=False, indent=0)); sys.exit(1 if missing else 0)
