#!/usr/bin/env python3
"""Checks the store texts against the stores' length limits, and that they name no price and no other platform."""
import pathlib, re, sys
here = pathlib.Path(__file__).resolve().parent; bad = 0
for f in ("app-store.md", "meta-store.md"):
    s = (here / f).read_text(encoding="utf-8")
    for title, limit, body in re.findall(r"## ([^\n]*?) \(max (\d+)[^\n]*\)\n(.*?)(?=\n## |\Z)", s, re.S):
        for lang, text in re.findall(r"```(\w*)\n(.*?)\n```", body, re.S):
            n = len(text); wrong = n > int(limit) or re.search(r"[$€]|\bUSD\b|\bAndroid\b|\bSteam\b", text) or (f[0] == "a" and re.search(r"Meta|Quest", text)); bad += bool(wrong); print("BAD" if wrong else "ok ", f, title, lang or "-", f"{n}/{limit}")
    if f[0] == "a":
        for r in re.findall(r"^\| (derinlik_\w+) \| (.*?) \| (.*?) \| (.*?) \| (.*?) \|$", s, re.M):
            for x, m in zip(r[1:], (30, 45, 30, 45)):
                if len(x) > m: bad += 1; print("BAD", r[0], x, len(x), m)
sys.exit(bool(bad))
