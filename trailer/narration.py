"""Records the trailer's voiceover into narration.wav and narration.json.

You only need this to change what the narrator says. The rendered trailer uses the
narration.wav that is already in this folder.

The voice is Kokoro-82M (Apache 2.0), run on your own computer:

    pip install kokoro-onnx soundfile
    # download kokoro-v1.0.onnx and voices-v1.0.bin from
    # https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0
    python trailer/narration.py --model kokoro-v1.0.onnx --voices voices-v1.0.bin

Each line has a window (start and end in trailer seconds) that matches what is on screen;
see timeline.js for where each scene sits.
A line that runs long is read a little faster, up to 1.3x, so it fits its window.
"""

import argparse
import json
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

HERE = Path(__file__).resolve().parent
DURATION = 89  # a little over the trailer's length (timeline.js)
RATE = 24000

LINES = [
    (0.5, 3.5, "You've got three AI coding tools."),
    (3.75, 7.5, "But they work one at a time. Copy, paste, wait. Hit a limit."),
    (8.3, 11.4, "This is Roundtable. Your AI tools, as one team."),
    (11.95, 17.3, "Open your project, and pick a Chair: Claude Code, or Codex."),
    (17.9, 23.4, "Ask once. The Chair breaks it into tasks, and picks the right AI for each one. You approve."),
    (23.75, 26.6, "Each task goes to the AI that fits it best."),
    (27.0, 32.95, "Choose Save usage, Balanced, or Best quality. Each task gets the cheapest model that should still pass."),
    (33.3, 36.4, "And they all work at the same time, each on its own branch."),
    (36.6, 39.5, "The Chair runs your tests, and checks every task."),
    (39.7, 42.7, "Not quite right? It goes back, with notes."),
    (43.0, 47.5, "Good work lands as a pull request. Merge it right from your phone."),
    (47.85, 50.7, "Live meters track every AI's usage."),
    (50.85, 53.3, "Out of usage? The work keeps moving."),
    (53.5, 55.5, "Close the lid. Nothing's lost."),
    (55.95, 61.4, "Every checked task teaches it which AI and model work best. You can even download the data."),
    (61.9, 67.0, "In our test, the team used at least five times less of Claude's limit than Claude alone."),
    (67.3, 72.4, "So the same plan covers at least five times more work, and it finished faster."),
    (72.9, 78.4, "It all runs on your computer, with the logins you already have. Your main branch is never touched."),
    (80.0, 87.6, "Roundtable. Free and open source. Try the demo, no usage needed."),
]


def trim(audio):
    loud = np.where(np.abs(audio) > 0.01)[0]
    if not len(loud):
        return audio
    return audio[max(loud[0] - 240, 0) : loud[-1] + 1200]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", default="kokoro-v1.0.onnx")
    ap.add_argument("--voices", default="voices-v1.0.bin")
    ap.add_argument("--voice", default="af_heart")
    args = ap.parse_args()

    kokoro = Kokoro(args.model, args.voices)
    track = np.zeros(DURATION * RATE, np.float32)
    timings = []
    for start, end, text in LINES:
        speed = 1.0
        while True:
            audio, rate = kokoro.create(text, voice=args.voice, speed=speed, lang="en-us")
            audio = trim(np.asarray(audio, np.float32))
            if len(audio) / rate <= end - start or speed >= 1.3:
                break
            speed = round(speed + 0.05, 2)
        assert rate == RATE
        # Every line at the same loudness, with a little headroom.
        rms = np.sqrt(np.mean(audio[np.abs(audio) > 0.01] ** 2))
        audio = audio * (10 ** (-18 / 20) / rms)
        audio = audio / max(1.0, float(np.abs(audio).max()) / 0.95)
        s = int(start * RATE)
        track[s : s + len(audio)] += audio[: len(track) - s]
        timings.append({"start": start, "end": round(start + len(audio) / RATE, 3), "text": text})
        print(f"{start:5.2f}s  {len(audio) / RATE:4.2f}s  x{speed}  {text}")

    sf.write(HERE / "narration.wav", track, RATE, subtype="PCM_16")
    (HERE / "narration.json").write_text(json.dumps(timings, indent=2) + "\n")


if __name__ == "__main__":
    main()
