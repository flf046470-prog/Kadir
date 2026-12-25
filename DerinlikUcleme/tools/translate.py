#!/usr/bin/env python3
"""Fills the missing translations of all three games and the trilogy's own menus, from their English texts.

Usage: <python with ctranslate2 + sentencepiece> DerinlikUcleme/tools/translate.py <model dir> [--langs el,ro] [--part 0/2] [--threads 2]
Model: MADLAD-400 3B (Google, Apache 2.0) converted for CTranslate2. Nothing leaves the machine; the model is not part of the game.
An existing entry is never touched, so a corrected text stays. A text that comes back damaged (a lost {0}, another
number, a runaway length) is tried again with a wider beam and else left out: the game then shows the English one.
"""
import argparse, json, pathlib, re, sys, time
import ctranslate2, sentencepiece

REPO = pathlib.Path(__file__).resolve().parents[2]
DIRS = [REPO / d / "i18n" for d in ("DerinlikUcleme", "DerinlikWeb", "DerinlikIII", "DerinlikII")]
OLD = "de fr es pt-BR ru zh-CN zh-TW ja ko it pl uk nl sv cs hu id vi th".split()
NEW = "el ro bg sr hr sk sl da nb fi et lv lt ca sq mk ar he fa hi bn ta ur ka hy az kk ms fil gl af".split()
TAG = {"pt-BR": "pt", "zh-CN": "zh", "zh-TW": "zh_Hant", "nb": "no", "he": "iw"}
ap = argparse.ArgumentParser(); ap.add_argument("model"); ap.add_argument("--langs", default=",".join(NEW + OLD)); ap.add_argument("--part", default="0/1"); ap.add_argument("--threads", type=int, default=4)
a = ap.parse_args(); i, n = map(int, a.part.split("/")); langs = a.langs.split(",")[i::n]
sp = sentencepiece.SentencePieceProcessor(str(pathlib.Path(a.model) / "sentencepiece.model"))
tr = ctranslate2.Translator(a.model, device="cpu", compute_type="int8", inter_threads=1, intra_threads=a.threads)
NUM = lambda s: sorted(re.findall(r"\d+", s.translate({ord(c): str(k % 10) for z in "٠۰०০௦" for k, c in enumerate(chr(ord(z) + j) for j in range(10))})))


def pieces(s):
    """Sentences of a long text (the model works best on one or two at a time) with what stands between them."""
    if len(s) < 160: return [s]
    return [p for p in re.split(r"(?<=[.!?”])(\s+)(?=[A-Z“])", s) if p]


def run(lang, texts, beam):
    src = [sp.encode(f"<2{TAG.get(lang, lang)}> {x}", out_type=str) + ["</s>"] for x in texts]   # without the end mark the model never stops
    out = tr.translate_batch(src, beam_size=beam, max_batch_size=2048, batch_type="tokens", repetition_penalty=1.05, no_repeat_ngram_size=5, max_decoding_length=300)
    return [re.sub(r"(?<=[^\W\d])([.!?])(?=[^\W\d])", r"\1 ", sp.decode(o.hypotheses[0]).strip()) if " " in x else sp.decode(o.hypotheses[0]).strip() for o, x in zip(out, texts)]


def good(src, dst):
    return bool(dst) and sorted(re.findall(r"\{\d\}", src)) == sorted(re.findall(r"\{\d\}", dst)) and NUM(src) == NUM(dst) and len(dst) < 3 * len(src) + 24 and "⁇" not in dst and "<2" not in dst


for lang in langs:
    t0 = time.time(); left = total = 0
    for d in DIRS:
        en = json.loads((d / "en.json").read_text(encoding="utf-8")); f = d / f"{lang}.json"
        have = json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}
        todo = [k for k in en if k not in have]; total += len(todo)
        for beam in (1, 4):
            if not todo: break
            split = [pieces(en[k]) for k in todo]; flat = sorted({p for s in split for p in s if p.strip()}, key=len)
            done = dict(zip(flat, run(lang, flat, beam))); again = []
            glue = "" if lang.startswith(("zh", "ja")) else None
            for k, s in zip(todo, split):
                v = "".join(done[p] if p.strip() else (p if glue is None or "\n" in p else glue) for p in s)
                if good(en[k], v): have[k] = v
                else: again.append(k)
            todo = again
        left += len(todo)
        f.write_text(json.dumps({k: have[k] for k in en if k in have} | {k: v for k, v in have.items() if k not in en}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{lang}: {total} texts, {left} left in English, {time.time() - t0:.0f} s", flush=True)
