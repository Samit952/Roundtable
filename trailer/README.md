# Roundtable trailer

The trailer at the top of the main README, built in code with Three.js so anyone can change it and render it again.
It is about 50 seconds long, with music and sound effects, and tells the whole story with on-screen captions:
the problem, the Chair's plan, routing, parallel work, checks, pull requests, phone alerts, usage limits, sleep-proofing and the features list.

The scene is drawn in the app's own colors and fonts (`web/src/tokens.css`), and the round table is the Roundtable logo.

## Files

- `index.html`, `style.css`, `trailer.js`: the trailer itself. `window.renderAt(t)` draws the frame at `t` seconds, so every frame is exact.
- `sound.mjs`: the soundtrack, made entirely in code (no samples, so nothing to license). The music is a four-chord loop at 100 BPM, and each sound effect is timed to an event in the trailer. `node trailer/sound.mjs` writes it on its own to `trailer/stills/trailer-sound.wav`, so you can listen to it before rendering.
- `render.mjs`: opens the page in a headless browser, captures every frame, mixes in the soundtrack and encodes `docs/trailer.mp4` and `docs/trailer.webp`.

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

That writes `docs/trailer.mp4` (1920x1080, 30 fps, with sound, kept under 10 MB) and `docs/trailer.webp` (a silent animated preview, 960 wide, 24 fps, for the README).
Rendering takes a few minutes.

Useful options, passed after `--`:

- `--stills 3,21,47`: save single frames to `trailer/stills/` instead of a video.
- `--from 20 --to 30`: render only part of it.
- `--fps 60`, `--webp-width 1280`, `--webp-fps 30`, `--webp-quality 70`, `--no-webp`, `--no-sound`.

If your browser is somewhere unusual, set `CHROME_PATH` to its full path first.

## Sound in the main README

GitHub can't play sound from an image, so the README shows the silent WebP and links to the MP4.
To get a video player with sound in the README, edit `README.md` on github.com, drag `docs/trailer.mp4` into the editor, and put the `https://github.com/user-attachments/...` line it makes where the WebP is. GitHub only plays videos uploaded that way, and only up to 10 MB on the free plan.

## Changing it

- Sound effect times are in `sound.mjs`; move one there if you move its scene.
- Captions are in `CAPTIONS` in `trailer.js`, with their start and end times.
- The camera path is `CAM`. Task cards are `CARDS`. Each scene's panels (plan, check, pull requests, phone, usage, finale) have their own `update...` function.
- Model names and numbers are examples that match what the app shows. Update them if the app changes.
