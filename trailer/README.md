# Roundtable trailer

The trailer at the top of the main README, built in code with Three.js so anyone can change it and render it again.
It is about 90 seconds long, with a voiceover, music and sound effects, and on-screen captions that tell the same story:
the problem, setting up a table and picking the Chair, the plan, routing, Save usage / Balanced / Best quality, parallel work, checks, pull requests, phone alerts, usage limits, sleep-proofing, the routing data it learns from, the usage-savings test results, the built-in safety rules and the features list.

The scene is drawn in the app's own colors and fonts (`web/src/tokens.css`), and the round table is the Roundtable logo.

## Files

- `index.html`, `style.css`, `trailer.js`: the trailer itself. `window.renderAt(t)` draws the frame at `t` seconds, so every frame is exact.
- `timeline.js`: the running order. The main story runs on its own 0 to 50 second clock, and the trailer stops it at three points to show extra scenes (setup, models and usage, and the results). Both the picture and the sound read it, so they stay in step.
- `sound.mjs`: the soundtrack, made entirely in code (no samples, so nothing to license). The music is a four-chord loop at 100 BPM, and each sound effect is timed to an event in the trailer. `node trailer/sound.mjs` writes it on its own to `trailer/stills/trailer-sound.wav`, so you can listen to it before rendering.
- `narration.py`, `narration.wav`, `narration.json`: the voiceover. `narration.py` holds the script and records it with Kokoro-82M, an open voice model (Apache 2.0) that runs on your own computer. You only need it to change the words: the render uses the `narration.wav` that is already here.
- `render.mjs`: opens the page in a headless browser, captures every frame, mixes the voiceover over the music (the music drops about 14 dB whenever the narrator speaks) and encodes `docs/trailer.mp4` in two passes, so it stays under 10 MB.
- `preview.py`: makes `docs/trailer.webp`, the short silent loop at the top of the main README, from the MP4.

## Preview it

```
npm.cmd --prefix trailer install
npm.cmd --prefix trailer run preview
```

Then open the address it prints. Space pauses, the arrow keys skip a second, and the slider scrubs.

## Render it

You need Chrome or Edge installed and `ffmpeg` on your PATH (`winget install Gyan.FFmpeg` on Windows).

```
npm.cmd --prefix trailer run render
```

That writes `docs/trailer.mp4` (1920x1080, 30 fps, with sound, under 10 MB; `--max-mb` changes the limit).
Then `python trailer/preview.py` (needs `pip install pillow`) makes `docs/trailer.webp`, a 13-second loop at 24 fps, about 3.5 MB, so the README loads quickly.
Rendering takes about 15 minutes.

Useful options, passed after `--`:

- `--stills 3,21,47`: save single frames to `trailer/stills/` instead of a video.
- `--from 20 --to 30`: render only part of it (in trailer seconds).
- `--fps 60`, `--no-voice` (music and effects only), `--no-sound`.

If your browser is somewhere unusual, set `CHROME_PATH` to its full path first.

## Sound in the main README

GitHub can't play sound from an image, so the README shows the silent loop and links to the MP4.
To get a video player with sound in the README, edit `README.md` on github.com, drag `docs/trailer.mp4` into the editor, and put the `https://github.com/user-attachments/...` line it makes where the WebP is. GitHub only plays videos uploaded that way, and only up to 10 MB on the free plan.

## Changing it

- To add, remove or lengthen a scene, change `PIECES` in `timeline.js`. The extra scenes themselves are at the end of `trailer.js`, under "extra scenes".
- Sound effect times are in `sound.mjs`, in story time for the main story and in scene time for the extra scenes.
- The narrator's lines and their timing are in `LINES` in `narration.py`. Run it again after a change, then render. `--voice` picks another Kokoro voice.
- Captions are in `CAPTIONS` in `trailer.js`, with their start and end times in story time.
- The camera path is `CAM`. Task cards are `CARDS`. Each scene's panels (plan, check, pull requests, phone, usage, finale) have their own `update...` function.
- Model names and numbers are examples that match what the app shows. Update them if the app changes.
