"""Makes docs/trailer.webp, the short silent loop at the top of the main README, from docs/trailer.mp4.

    pip install pillow
    python trailer/preview.py

It loops the busiest part of the trailer (the AIs working, the checks and the pull request)
at 24 fps, and stays small (about 3.5 MB) so the README loads quickly. Lower quality leaves blocky trails
where panels fade, so keep it at 75 or above.

The WebP is written with Pillow because ffmpeg's animated WebP leaves blocky trails in Chrome.
"""

import argparse
import subprocess
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parent.parent


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mp4", default=str(ROOT / "docs" / "trailer.mp4"))
    ap.add_argument("--out", default=str(ROOT / "docs" / "trailer.webp"))
    ap.add_argument("--from", dest="start", type=float, default=33.3)
    ap.add_argument("--to", dest="end", type=float, default=46.3)
    ap.add_argument("--width", type=int, default=800)
    ap.add_argument("--fps", type=int, default=24)
    ap.add_argument("--quality", type=int, default=75)
    args = ap.parse_args()

    w = args.width
    h = round(w * 9 / 16 / 2) * 2
    ff = subprocess.Popen(
        [
            "ffmpeg", "-v", "error", "-ss", str(args.start), "-t", str(args.end - args.start), "-i", args.mp4,
            "-vf", f"fps={args.fps},scale={w}:{h}:flags=lanczos", "-f", "rawvideo", "-pix_fmt", "rgb24", "-",
        ],
        stdout=subprocess.PIPE,
    )
    frames = []
    size = w * h * 3
    while True:
        raw = ff.stdout.read(size)
        if len(raw) < size:
            break
        frames.append(Image.frombytes("RGB", (w, h), raw))
    ff.wait()
    if not frames:
        raise SystemExit("ffmpeg gave no frames; check the --mp4 path and that ffmpeg is on your PATH")

    frames[0].save(
        args.out,
        save_all=True,
        append_images=frames[1:],
        duration=round(1000 / args.fps),
        loop=0,
        quality=args.quality,
        method=4,
        kmax=args.fps * 4,
        allow_mixed=False,
    )
    print(f"{args.out}  {len(frames)} frames  {Path(args.out).stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    main()
