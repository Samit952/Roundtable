# Roundtable trailer

The trailer at the top of the main README, built in code with Three.js so anyone can change it and render it again.
It is about 50 seconds long, has no sound, and tells the whole story with on-screen captions:
the problem, the Chair's plan, routing, parallel work, checks, pull requests, phone alerts, usage limits, sleep-proofing and the features list.

The scene is drawn in the app's own colors and fonts (`web/src/tokens.css`), and the round table is the Roundtable logo.

## Files

- `index.html`, `style.css`, `trailer.js`: the trailer itself. `window.renderAt(t)` draws the frame at `t` seconds, so every frame is exact.
- `render.mjs`: opens the page in a headless browser, captures every frame and encodes `docs/trailer.mp4` and `docs/trailer.gif`.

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

That writes `docs/trailer.mp4` (1920x1080, 30 fps) and `docs/trailer.gif` (720 wide, 10 fps, kept under 10 MB for the README).
Rendering takes a few minutes.

Useful options, passed after `--`:

- `--stills 3,21,47`: save single frames to `trailer/stills/` instead of a video.
- `--from 20 --to 30`: render only part of it.
- `--fps 60`, `--gif-width 960`, `--gif-fps 12`, `--no-gif`.

If your browser is somewhere unusual, set `CHROME_PATH` to its full path first.

## Changing it

- Captions are in `CAPTIONS` in `trailer.js`, with their start and end times.
- The camera path is `CAM`. Task cards are `CARDS`. Each scene's panels (plan, check, pull requests, phone, usage, finale) have their own `update...` function.
- Model names and numbers are examples that match what the app shows. Update them if the app changes.
