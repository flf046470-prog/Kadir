#!/usr/bin/env python3
"""Fills the missing translations of all three games and the trilogy's own menus, from their English texts.

Usage: <python with ctranslate2 + sentencepiece> DerinlikUcleme/tools/translate.py <model dir> [--langs el,ro] [--part 0/2] [--threads 2]
Model: MADLAD-400 3B (Google, Apache 2.0) converted for CTranslate2. Nothing leaves the machine; the model is not part of the game.
An existing entry is never touched, so a corrected text stays. A text that comes back damaged (a lost {0}, another
number, a runaway length) is tried again with a wider beam and else left out: the game then shows the English one.
With --redo the listed folders are translated again wherever the source needs a clearer wording (PLAIN) or has several sentences.
"""
import argparse, json, pathlib, re, sys, time
import ctranslate2, sentencepiece

REPO = pathlib.Path(__file__).resolve().parents[2]
DIRS = [REPO / d / "i18n" for d in ("DerinlikUcleme", "DerinlikWeb", "DerinlikIII", "DerinlikII")]
OLD = "de fr es pt-BR ru zh-CN zh-TW ja ko it pl uk nl sv cs hu id vi th".split()
NEW = "el ro bg sr hr sk sl da nb fi et lv lt ca sq mk ar he fa hi bn ta ur ka hy az kk ms fil gl af".split()
TAG = {"pt-BR": "pt", "zh-CN": "zh", "zh-TW": "zh_Hant", "nb": "no", "he": "iw"}
ap = argparse.ArgumentParser(); ap.add_argument("model"); ap.add_argument("--langs", default=",".join(NEW + OLD)); ap.add_argument("--part", default="0/1"); ap.add_argument("--threads", type=int, default=4); ap.add_argument("--redo", default="", help="folders, e.g. DerinlikIII,DerinlikUcleme")
a = ap.parse_args(); i, n = map(int, a.part.split("/")); langs = a.langs.split(",")[i::n]
sp = sentencepiece.SentencePieceProcessor(str(pathlib.Path(a.model) / "sentencepiece.model"))
tr = ctranslate2.Translator(a.model, device="cpu", compute_type="int8", inter_threads=1, intra_threads=a.threads)
NUM = lambda s: sorted(re.findall(r"\d+", s.translate({ord(c): str(k % 10) for z in "٠۰०০௦" for k, c in enumerate(chr(ord(z) + j) for j in range(10))})))


# English words the model takes the wrong way without a picture: a torch is not a flame here, a note not a banknote, a conductor leads no orchestra
PLAIN = [(r"\bShift note\b", "Shift log"), (r"\bfour notes\b", "four musical notes"), (r"\btorch lights\b", "flashlight colours"), (r"\bTorch light\b", "Flashlight colour"), (r"\bthe exchange clerk\b", "the telephone operator"), (r"\b[Cc]lerk\b", "telephone operator"), (r"\btorch\b", "flashlight"), (r"\btorches\b", "flashlights"), (r"\bTorch\b", "Flashlight"), (r"\bconductor\b", "ticket inspector"), (r"\bConductor\b", "Ticket inspector"),
    (r"\bin the same hand\b", "in the same handwriting"), (r"(?<!musical )\bnotes\b", "handwritten pages"), (r"\bnote\b", "handwritten page"), (r"\b(?<!telephone )receiver\b", "telephone receiver"), (r"\b(?<!telephone )[Ee]xchange\b", "telephone exchange"), (r"\blast carriage\b", "last car of the train"), (r"\bLast carriage\b", "Last car of the train"), (r"\bcarriage\b", "train car"),
    (r"\b([Tt])he dish\b", r"\1he antenna"), (r"\bon the board\b", "on the display board"), (r"\bcamera bodies\b", "camera designs"), (r"\bLooks only\b", "Only the appearance changes"), (r"\bviewfinder colours\b", "colours for the viewfinder"), (r"\bcamcorder\b", "video camera"), (r"\bCamcorder\b", "Video camera")]
CASED = lambda s: s.upper() == s and s.lower() != s and len(s) > 3 and not re.search(r"[\d.>]", s)


def plain(s):
    if CASED(s): s = s.capitalize()
    for a, b in PLAIN: s = re.sub(a, b, s)
    return s


def pieces(s):
    """The sentences of a text (given several, the model drops some) with what stands between them."""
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
        redo = d.parent.name in a.redo.split(",") and not (lang in OLD and d.parent.name in ("DerinlikWeb", "DerinlikII"))   # those were written by hand
        src = {k: plain(v) for k, v in en.items()}; todo = [k for k in en if k not in have or redo and (src[k] != en[k] or len(pieces(en[k])) > 1)]; total += len(todo)
        for beam in (1, 4):
            if not todo: break
            split = [pieces(src[k]) for k in todo]; flat = sorted({p for s in split for p in s if p.strip()}, key=len)
            done = dict(zip(flat, run(lang, flat, beam))); again = []
            glue = "" if lang.startswith(("zh", "ja")) else None
            for k, s in zip(todo, split):
                v = "".join(done[p] if p.strip() else (p if glue is None or "\n" in p else glue) for p in s)
                if good(src[k], v): have[k] = v.upper() if CASED(en[k]) else v
                else: again.append(k)
            todo = again
        left += len(todo)
        f.write_text(json.dumps({k: have[k] for k in en if k in have} | {k: v for k, v in have.items() if k not in en}, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    print(f"{lang}: {total} texts, {left} left in English, {time.time() - t0:.0f} s", flush=True)
