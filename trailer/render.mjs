// Renders the trailer frame by frame in a headless browser and encodes it with ffmpeg.
//
//   npm.cmd run render                  -> ../docs/trailer.mp4, with music, effects and the voiceover
//   (python trailer/preview.py then makes ../docs/trailer.webp, the short loop in the README)
//   npm.cmd run preview                 -> serves the page so you can watch it in your browser
//   npm.cmd run stills                  -> a few PNG frames in stills/
//   node render.mjs --from 10 --to 20   -> render only part of it (still writes the MP4)
//
// Needs ffmpeg on PATH (Windows: `winget install ffmpeg`) and Chrome or Edge. Set CHROME_PATH
// to use another browser. Every frame is a pure function of time, so renders are repeatable.
import { createServer } from "node:http";
import { readFile, mkdir, writeFile, stat } from "node:fs/promises";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import os from "node:os";
import { makeSoundtrack, toWav } from "./sound.mjs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback;
};

const FPS = Number(opt("fps", 30));
const W = 1920;
const H = 1080;
const OUT_MP4 = path.resolve(here, opt("mp4", "../docs/trailer.mp4"));
// GitHub plays a video in a README only if it was uploaded there, up to 10 MB on the free plan,
// so the MP4 is encoded in two passes to land just under this size.
const MAX_MB = Number(opt("max-mb", 9.5));

// ------------------------------------------------------------ a tiny static server for this folder
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".mjs": "text/javascript", ".css": "text/css", ".woff2": "font/woff2", ".json": "application/json" };
function serve() {
  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, "http://localhost");
      const rel = decodeURIComponent(url.pathname === "/" ? "/index.html" : url.pathname);
      const file = path.resolve(here, "." + rel);
      if (!file.startsWith(here + path.sep)) throw new Error("outside");
      const body = await readFile(file);
      res.writeHead(200, { "content-type": TYPES[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
      res.end(body);
    } catch {
      res.writeHead(404).end("not found");
    }
  });
  return new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server)));
}

// ------------------------------------------------------------ find a browser
async function browserPath() {
  if (process.env.CHROME_PATH) return { exe: process.env.CHROME_PATH, args: [] };
  const candidates =
    process.platform === "win32"
      ? [
          `${process.env["PROGRAMFILES"]}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env["PROGRAMFILES(X86)"]}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env["LOCALAPPDATA"]}\\Google\\Chrome\\Application\\chrome.exe`,
          `${process.env["PROGRAMFILES(X86)"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
          `${process.env["PROGRAMFILES"]}\\Microsoft\\Edge\\Application\\msedge.exe`,
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  for (const c of candidates) if (existsSync(c)) return { exe: c, args: [] };
  // Linux servers with no browser: `npm install --no-save @sparticuz/chromium` and it is used here.
  try {
    const { default: chromium } = await import("@sparticuz/chromium");
    return { exe: await chromium.executablePath(), args: chromium.args };
  } catch {
    throw new Error("No Chrome or Edge found. Set CHROME_PATH to your browser's program file.");
  }
}

// ------------------------------------------------------------ ffmpeg
function ffmpeg(ffArgs, { input = false } = {}) {
  const p = spawn("ffmpeg", ffArgs, { stdio: [input ? "pipe" : "ignore", "ignore", "pipe"] });
  let err = "";
  p.stderr.on("data", (d) => (err = (err + d).slice(-4000)));
  const done = new Promise((resolve, reject) => {
    p.on("error", () => reject(new Error("ffmpeg isn't on PATH. Windows: winget install ffmpeg")));
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed:\n${err}`))));
  });
  return { p, done };
}
const write = (stream, buf) => new Promise((resolve) => (stream.write(buf) ? resolve() : stream.once("drain", resolve)));

// ------------------------------------------------------------ main
const server = await serve();
const base = `http://127.0.0.1:${server.address().port}/index.html`;

if (flag("preview")) {
  console.log(`Trailer preview: ${base}\nSpace pauses, the arrow keys skip a second. Ctrl+C to stop.`);
} else {
  const { default: puppeteer } = await import("puppeteer-core");
  const b = await browserPath();
  const browser = await puppeteer.launch({
    executablePath: b.exe,
    headless: true,
    args: [...b.args, "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--hide-scrollbars", "--force-color-profile=srgb"],
  });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
    page.on("pageerror", (e) => console.error("page error:", e.message));
    await page.goto(`${base}?render`, { waitUntil: "load" });
    await page.waitForFunction("window.__ready === true", { timeout: 60000 });
    const duration = await page.evaluate("window.DURATION");

    if (args.includes("--stills")) {
      const times = opt("stills", "").split(",").map(Number).filter((n) => !Number.isNaN(n));
      await mkdir(path.join(here, "stills"), { recursive: true });
      for (const t of times) {
        await page.evaluate((x) => window.renderAt(x), t);
        const file = path.join(here, "stills", `t${String(t).replace(".", "_")}.png`);
        await writeFile(file, await page.screenshot({ type: "png" }));
        console.log(file);
      }
    } else {
      const from = Number(opt("from", 0));
      const to = Math.min(Number(opt("to", duration)), duration);
      const frames = Math.round((to - from) * FPS);
      await mkdir(path.dirname(OUT_MP4), { recursive: true });
      // The soundtrack is made in code (sound.mjs) and mixed in while the frames are encoded.
      const audio = [];
      if (!flag("no-sound")) {
        const wav = path.join(os.tmpdir(), "roundtable-trailer-sound.wav");
        await writeFile(wav, toWav(flag("no-voice") ? makeSoundtrack(null) : makeSoundtrack()));
        audio.push("-ss", String(from), "-i", wav);
      }
      // First a near-lossless master of the frames, then two passes to hit the size limit.
      const master = path.join(os.tmpdir(), "roundtable-trailer-master.mp4");
      const enc = ffmpeg(
        ["-y", "-f", "image2pipe", "-framerate", String(FPS), "-c:v", "png", "-i", "-", "-c:v", "libx264", "-preset", "veryfast", "-crf", "12", "-pix_fmt", "yuv420p", master],
        { input: true },
      );
      const started = Date.now();
      for (let f = 0; f < frames; f++) {
        await page.evaluate((x) => window.renderAt(x), from + f / FPS);
        await write(enc.p.stdin, await page.screenshot({ type: "png" }));
        if (f % FPS === 0) process.stdout.write(`\rframe ${f}/${frames}  ${((Date.now() - started) / 1000).toFixed(0)} s`);
      }
      enc.p.stdin.end();
      await enc.done;
      process.stdout.write("\nencoding...");
      const audioKbps = 128;
      const videoKbps = Math.floor(((MAX_MB * 8e6) / (to - from) / 1000 - audioKbps) * 0.96);
      const passlog = path.join(os.tmpdir(), "roundtable-trailer-pass");
      const x264 = ["-c:v", "libx264", "-preset", "slow", "-b:v", `${videoKbps}k`, "-pix_fmt", "yuv420p", "-passlogfile", passlog];
      await ffmpeg(["-y", "-i", master, ...x264, "-pass", "1", "-an", "-f", "mp4", os.platform() === "win32" ? "NUL" : "/dev/null"]).done;
      await ffmpeg([
        "-y", "-i", master, ...audio,
        "-map", "0:v", ...(audio.length ? ["-map", "1:a", "-c:a", "aac", "-b:a", `${audioKbps}k`, "-shortest"] : []),
        ...x264, "-pass", "2", "-movflags", "+faststart", OUT_MP4,
      ]).done;
      console.log(`\n${OUT_MP4}  ${((await stat(OUT_MP4)).size / 1e6).toFixed(1)} MB`);

    }
  } finally {
    await browser.close();
    server.close();
  }
}
