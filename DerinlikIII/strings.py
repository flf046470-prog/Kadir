#!/usr/bin/env python3
"""Lists DERİNLİK III's Turkish texts that i18n/en.json (on top of the two earlier games') does not translate. Exit code 1 when any is missing."""
import json, pathlib, re, sys
here = pathlib.Path(__file__).resolve().parent; root = here.parent; lang = sys.argv[1] if len(sys.argv) > 1 else "en"; done = {}
for d in ("DerinlikWeb", "DerinlikII", "DerinlikIII"): done.update(json.loads((root / d / "i18n" / f"{lang}.json").read_text(encoding="utf-8")))
LIT = re.compile(r"'((?:[^'\\\n]|\\.)*)'"); found = []
for f in sorted((here / "src").glob("*.js")):
    for line in f.read_text(encoding="utf-8").splitlines():
        line = re.sub(r"(^|\s)//.*$|^\s*(/\*\*?|\*).*$", "", line)
        for m in LIT.finditer(line):
            s = m.group(1).replace("\\'", "'")
            if re.search(r"[A-Za-zÇĞİÖŞÜçğıöşüÂâ]{2}", s) and (re.search(r"[çğıöşüÇĞİÖŞÜ]", s) or (re.search(r"[ .!?“]", s) and not re.search(r"[{};:/#]|px |^\.|rgba", s)) or re.fullmatch(r"[A-Z ]{2,}", s)): found.append(s)
mk = (here / "make.py").read_text(encoding="utf-8"); found += re.findall(r"(?:sub|lede|eyebrow)\">([^<]+)<", mk) + re.findall(r"(?:place|title): '([^']+)'", mk)
SKIP = {"opacity .18s", "derinlik3.legacy.v1", "derinlik2.legacy.v1", "THE DEPTHS: ECHOES OF THE FORGOTTEN", "2028\\\\. Ekin Yalın.*?", "KeyR", "ABCDEF", "ABC", "III", "YXZ", "XYZ", "BAYKAL", "TAKLAMAKAN", "KII", "LADAKH", "JIRISAN", "E. YALIN", "I"}
miss = [s for s in dict.fromkeys(found) if s not in done and s not in SKIP]
print(json.dumps(miss, ensure_ascii=False, indent=0)); print(len(miss), "missing"); sys.exit(bool(miss))
