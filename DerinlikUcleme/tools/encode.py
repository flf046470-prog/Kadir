#!/usr/bin/env python3
"""Scores and encodes a filmed cut (film.mjs). Usage: python3 encode.py <meta|apple|appleipad> <frames dir> <out.mp4>
App Store previews: H.264 High at level 4.0, 30 fps, 10-12 Mbps, stereo AAC 256 kbps, 15-30 s. Meta: the same codec at 1080p, 16 Mbps."""
import json, pathlib, subprocess, sys, tempfile
cut, frames, out = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]; tl = json.loads((frames / "timeline.json").read_text())
missing = [i for i in range(1, tl["frames"] + 1) if not (frames / f"{i:05d}.jpg").exists()]
if missing: sys.exit(f"{len(missing)} frames missing, first {missing[:3]}")
rate = ("16M", "20M", "24M") if cut == "meta" else ("11M", "12M", "12M")
with tempfile.TemporaryDirectory() as t:
    subprocess.run([sys.executable, str(pathlib.Path(__file__).with_name("score.py")), str(frames / "timeline.json"), f"{t}/s.wav"], check=True)
    subprocess.run(["ffmpeg", "-y", "-v", "error", "-framerate", str(tl["fps"]), "-i", str(frames / "%05d.jpg"), "-i", f"{t}/s.wav", "-vf", "scale=out_color_matrix=bt709:out_range=tv,format=yuv420p,setsar=1", "-c:v", "libx264", "-preset", "medium", "-profile:v", "high", "-level", "4.0" if cut != "meta" else "4.2",
        "-b:v", rate[0], "-maxrate", rate[1], "-bufsize", rate[2], "-g", "30", "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-c:a", "aac", "-b:a", "256k", "-ar", "48000", "-ac", "2", "-shortest", "-movflags", "+faststart", out], check=True)
