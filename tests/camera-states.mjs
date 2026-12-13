/* Forces every camera state the phone can land in, and checks the app says something useful. */
import puppeteer from "puppeteer-core";
const APP = process.argv[2] || "http://127.0.0.1:8788/";
const results = [];
const ok = (n, p, d) => { results.push(p); console.log(`${p ? "✓" : "✗"} ${n}${d ? " — " + d : ""}`); };

const cases = [
  {
    name: "insecure context (an in-app browser or a plain-http page)",
    expect: "insecure",
    inject: () => { Object.defineProperty(window, "isSecureContext", { get: () => false }); },
  },
  {
    name: "no camera API at all",
    expect: "unsupported",
    inject: () => { Object.defineProperty(navigator, "mediaDevices", { get: () => undefined }); },
  },
  {
    name: "permission refused (NotAllowedError)",
    expect: "denied",
    inject: () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("no"), { name: "NotAllowedError" })); },
  },
  {
    name: "no camera found (NotFoundError)",
    expect: "nocamera",
    inject: () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("none"), { name: "NotFoundError" })); },
  },
  {
    name: "camera held by another app (NotReadableError)",
    expect: "busy",
    inject: () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(Object.assign(new Error("busy"), { name: "NotReadableError" })); },
  },
  {
    name: "a constraint error degrades to a plain request instead of failing",
    expect: "granted",
    inject: () => {
      let calls = 0;
      const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = (c) => {
        calls++;
        if (calls === 1) return Promise.reject(Object.assign(new Error("constraint"), { name: "OverconstrainedError" }));
        const cv = document.createElement("canvas");
        cv.width = 640; cv.height = 480;
        const ctx = cv.getContext("2d");
        ctx.fillStyle = "#0a0"; ctx.fillRect(0, 0, 640, 480);
        return Promise.resolve(cv.captureStream(10));
      };
    },
  },
  {
    name: "permission granted but no frames arrive",
    expect: "stalled",
    inject: () => {
      navigator.mediaDevices.getUserMedia = async () => {
        const ac = new (window.AudioContext || window.webkitAudioContext)();
        const dest = ac.createMediaStreamDestination();
        const osc = ac.createOscillator();
        osc.connect(dest); osc.start();
        return dest.stream; // audio only: a granted stream that can never show a picture
      };
    },
  },
];

const browser = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new",
  args: ["--no-sandbox", "--disable-dev-shm-usage"] });

for (const c of cases) {
  const page = await browser.newPage();
  await page.setViewport({ width: 412, height: 892, deviceScaleFactor: 2 });
  await page.evaluateOnNewDocument(c.inject);
  await page.goto(APP, { waitUntil: "networkidle2" });
  await page.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.__sf) { clearInterval(t); r(); } }, 100); }));
  await page.click("#btnCamera");
  await new Promise((r) => setTimeout(r, c.expect === "stalled" ? 4200 : 1500));
  const view = await page.evaluate(() => {
    const v = document.getElementById("view-camera");
    return {
      state: v.getAttribute("data-cam-state"),
      title: document.getElementById("camStatusTitle").textContent.trim(),
      msg: document.getElementById("camStatusMsg").textContent.trim(),
      help: document.getElementById("camStatusHelp").textContent.trim(),
      retry: !document.getElementById("camRetry").classList.contains("hidden"),
      bar: !document.querySelector(".cam-bar").classList.contains("hidden"),
      homeLine: !document.getElementById("camStateHome").classList.contains("hidden"),
    };
  });
  const pass = view.state === c.expect && view.title.length > 0 && (view.state === "granted" ? view.bar : view.msg.length > 0);
  ok(c.name, pass, `state=${view.state} retry=${view.retry} msg="${view.msg.slice(0, 60)}"`);
  await page.close();
}

// the happy path with a fake camera device
const page = await browser.newPage();
await page.setViewport({ width: 412, height: 892, deviceScaleFactor: 2 });
await page.close();

const fake = await puppeteer.launch({ executablePath: "/usr/bin/google-chrome", headless: "new",
  args: ["--no-sandbox", "--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream"] });
const p2 = await fake.newPage();
await p2.setViewport({ width: 412, height: 892, deviceScaleFactor: 2 });
await p2.goto(APP, { waitUntil: "networkidle2" });
await p2.evaluate(() => new Promise((r) => { const t = setInterval(() => { if (window.__sf) { clearInterval(t); r(); } }, 100); }));
await p2.click("#btnCamera");
await new Promise((r) => setTimeout(r, 2500));
const granted = await p2.evaluate(() => ({
  state: document.getElementById("view-camera").getAttribute("data-cam-state"),
  w: document.getElementById("video").videoWidth,
  bar: !document.querySelector(".cam-bar").classList.contains("hidden"),
  status: document.getElementById("camStatus").classList.contains("hidden"),
}));
ok("a real camera (fake device) opens the view, hides the message and shows the shutter",
  granted.state === "granted" && granted.w > 0 && granted.bar && granted.status, JSON.stringify(granted));
await p2.screenshot({ path: "/downloads/sf-cam-granted.png" });
await fake.close();
await browser.close();

const failed = results.filter((r) => !r).length;
console.log(`\n${results.length - failed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
