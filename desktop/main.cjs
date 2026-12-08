const { app, BrowserWindow, ipcMain, net, protocol, safeStorage, session } = require("electron");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { createNetease, createSessionStore } = require("./netease.cjs");

const scheme = "nodradio";
const appUrl = `${scheme}://player/index.html`;
const webFiles = new Set([
  "index.html", "styles.css", "main.js", "views.js", "player.js", "netease-view.js", "artwork.js", "gestures.js", "head.js",
  "hand.js", "hand-tracker.js", "hand-worker.js", "vision.js", "voice.js", "voice-capture.js", "voice-commands.js",
  "smart-voice-view.js", "voice-clip.js",
]);
const assetDirectories = new Set(["media", "vendor"]);

protocol.registerSchemesAsPrivileged([{
  scheme,
  privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true },
}]);

function isPlayerUrl(value) {
  if (!value || !URL.canParse(value)) return false;
  const url = new URL(value);
  return url.protocol === `${scheme}:` && url.host === "player";
}

async function serveAudio(file, range) {
  let audio;
  try {
    audio = await readFile(file);
  } catch (error) {
    if (error.code === "ENOENT") return new Response(null, { status: 404 });
    throw error;
  }
  const size = audio.byteLength;
  const headers = { "Content-Type": "audio/wav", "Accept-Ranges": "bytes", "Content-Length": String(size) };
  const bounds = /^bytes=(\d{0,20})-(\d{0,20})$/.exec(range ?? "");
  if (!bounds || !(bounds[1] || bounds[2])) return new Response(audio, { headers });

  const [, first, last] = bounds;
  const start = first ? Number(first) : Math.max(0, size - Number(last));
  const end = first && last ? Math.min(Number(last), size - 1) : size - 1;
  if (start > end) {
    return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
  }
  headers["Content-Range"] = `bytes ${start}-${end}/${size}`;
  headers["Content-Length"] = String(end - start + 1);
  return new Response(audio.subarray(start, end + 1), { status: 206, headers });
}

function servePlayer(request) {
  const url = new URL(request.url);
  const relative = url.pathname.slice(1);
  const parts = relative.split("/");
  const isSafePath = parts.every((part) => part && /^[a-zA-Z0-9._-]+$/.test(part) && part !== "." && part !== "..");
  const isAsset = parts.length > 1 && assetDirectories.has(parts[0]);
  if (!isPlayerUrl(request.url) || !isSafePath || !(isAsset || webFiles.has(relative))) {
    return new Response(null, { status: 404 });
  }

  const file = path.join(app.getAppPath(), ...parts);
  if (parts[0] === "media" && path.extname(file) === ".wav") {
    return serveAudio(file, request.headers.get("range"));
  }
  return net.fetch(pathToFileURL(file).href, { headers: request.headers });
}

function createWindow() {
  const window = new BrowserWindow({
    title: "点头电台",
    width: 1160,
    height: 780,
    minWidth: 420,
    minHeight: 540,
    backgroundColor: "#faf7ec",
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, "preload.cjs"),
    },
  });
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event) => event.preventDefault());
  void window.loadURL(appUrl);
}

app.whenReady().then(() => {
  protocol.handle(scheme, servePlayer);
  const netease = createNetease({
    getApi: () => require("NeteaseCloudMusicApi"),
    store: createSessionStore(app.getPath("userData"), safeStorage),
  });
  for (const [action, handler] of Object.entries(netease)) {
    ipcMain.handle(`netease:${action}`, (event, ...args) => {
      if (event.senderFrame?.url !== appUrl) return { error: "unavailable" };
      return handler(...args);
    });
  }
  session.defaultSession.setPermissionCheckHandler((contents, permission, origin, details) =>
    permission === "media" && isPlayerUrl(contents?.getURL()) &&
    isPlayerUrl(details.requestingUrl || origin));
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback, details) => {
    const inputDevices = details.mediaTypes ?? [];
    callback(permission === "media" && isPlayerUrl(contents?.getURL()) &&
      isPlayerUrl(details.requestingUrl) && inputDevices.every((type) => type === "video" || type === "audio"));
  });
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
