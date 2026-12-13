/* ScannerForge — app shell, camera, editing, OCR and export wiring */
(function () {
  const $ = (id) => document.getElementById(id);
  const t = (k, ...a) => I18N.t(k, ...a);
  const PAGE_MAX = 2400;       // stored page long edge
  const PREVIEW_MAX = 820;     // editing preview long edge
  const UPLOAD_MAX = 2000;     // what we send to an OCR server
  const UPLOAD_BYTES = 950 * 1024;

  const state = {
    pages: [],
    settings: {
      lang: "ar",
      fast: true,
      server: OCR.DEFAULT_SERVER,
      key: "",
      autoCapture: true,
    },
    docId: null,       // the scan currently open
    editing: null,     // {page, step, warped, previewBase, quad, params}
    busy: false,
    cancelFlag: false,
  };

  /* ---------------- small helpers ---------------- */
  let toastTimer = null;
  function toast(msg, bad) {
    const el = $("toast");
    el.textContent = msg;
    el.classList.toggle("bad", !!bad);
    el.classList.remove("hidden");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.add("hidden"), 2600);
  }

  function showView(name) {
    ["home", "camera", "edit", "text"].forEach((v) => {
      const el = $("view-" + v);
      if (el) el.classList.toggle("hidden", v !== name);
    });
    // the camera bar and the editing bar sit at the bottom; keep the toast clear of them
    document.body.classList.toggle("bar-at-bottom", name === "camera" || name === "edit");
    if (name !== "camera") stopCamera();
  }

  function openSheet(id) { $(id).classList.remove("hidden"); }
  function closeSheet(id) { $(id).classList.add("hidden"); }

  function progress(title, meta) {
    $("progTitle").textContent = title;
    $("progMeta").textContent = meta || "";
    $("progFill").style.width = "0%";
    $("progressOverlay").classList.remove("hidden");
  }
  function progressSet(frac, meta) {
    $("progFill").style.width = Math.max(0, Math.min(1, frac)) * 100 + "%";
    if (meta !== undefined) $("progMeta").textContent = meta;
  }
  function progressDone() { $("progressOverlay").classList.add("hidden"); }

  function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }

  function downloadBlob(blob, filename) {
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url; a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 20000);
  }

  async function deliver(blob, filename) {
    const file = new File([blob], filename, { type: blob.type || "application/octet-stream" });
    if (navigator.canShare && navigator.canShare({ files: [file] }) && /Mobi|Android/i.test(navigator.userAgent)) {
      try { await navigator.share({ files: [file], title: filename }); return true; }
      catch (e) { if (e && e.name === "AbortError") return true; }
    }
    downloadBlob(blob, filename);
    return false;
  }

  /* ---------------- settings ---------------- */
  async function loadSettings() {
    const saved = await Store.getSetting("settings", null);
    if (saved) Object.assign(state.settings, saved);
    if (!state.settings.server) state.settings.server = OCR.DEFAULT_SERVER;
    I18N.setLang(state.settings.lang);
    $("selLang").value = state.settings.lang;
    $("chkFast").checked = !!state.settings.fast;
    $("inpServer").value = state.settings.server;
    $("inpKey").value = state.settings.key || "";
    updateEngineNote();
  }
  async function saveSettings() {
    await Store.setSetting("settings", state.settings);
    updateEngineNote();
  }

  function updateEngineNote() {
    const note = $("engineNote");
    const fast = state.settings.fast;
    note.innerHTML = "";
    const b = document.createElement("b");
    b.textContent = fast ? t("engineServer") + " → " + t("engineDevice") : t("engineDevice");
    const span = document.createElement("span");
    span.textContent = fast ? t("engineNoteFast") : t("engineNoteFastOff");
    note.appendChild(b);
    note.appendChild(span);
    $("fastHint").textContent = fast ? t("engineNoteFast") : t("engineNoteFastOff");
  }

  /* ---------------- pages ---------------- */
  async function createDoc() {
    const now = Date.now();
    const doc = {
      id: uid(),
      title: t("untitledScan") + " " + new Date(now).toLocaleDateString(I18N.lang === "ar" ? "ar-EG" : "en-GB", { day: "2-digit", month: "short" }),
      createdAt: now, updatedAt: now, pageCount: 0, thumb: null,
    };
    await Store.putDoc(doc);
    return doc;
  }

  async function ensureDoc() {
    if (state.docId) return state.docId;
    const doc = await createDoc();
    state.docId = doc.id;
    await Store.setSetting("currentDocId", doc.id);
    return doc.id;
  }

  async function updateDoc() {
    if (!state.docId) return;
    const docs = await Store.allDocs();
    const doc = docs.find((d) => d.id === state.docId);
    if (!doc) return;
    if (!state.pages.length) { await Store.deleteDoc(doc.id); return; }
    doc.pageCount = state.pages.length;
    doc.updatedAt = Date.now();
    doc.thumb = state.pages[0].imgBlob || null;
    await Store.putDoc(doc);
    renderRecent();
  }

  async function loadPages() {
    const all = await Store.allPages();
    const currentId = await Store.getSetting("currentDocId", null);
    // pages saved before scans had a name belong to a scan of their own
    const orphans = all.filter((p) => !p.docId);
    if (orphans.length) {
      const doc = await createDoc();
      for (const p of orphans) { p.docId = doc.id; await Store.putPage(stripRuntime(p)); }
      state.docId = doc.id;
      await Store.setSetting("currentDocId", doc.id);
      state.pages = orphans.sort((a, b) => a.order - b.order);
    } else if (currentId) {
      state.docId = currentId;
      state.pages = all.filter((p) => p.docId === currentId).sort((a, b) => a.order - b.order);
    } else {
      state.docId = null;
      state.pages = [];
    }
    renderPages();
    renderRecent();
  }

  async function newDocument() {
    for (const p of state.pages) if (p._url) URL.revokeObjectURL(p._url);
    state.pages = [];
    state.docId = null;
    await Store.setSetting("currentDocId", null);
    renderPages();
    renderRecent();
    showView("home");
  }

  async function openDocument(id) {
    for (const p of state.pages) if (p._url) URL.revokeObjectURL(p._url);
    state.docId = id;
    await Store.setSetting("currentDocId", id);
    state.pages = (await Store.allPages()).filter((p) => p.docId === id).sort((a, b) => a.order - b.order);
    renderPages();
    renderRecent();
    showView("home");
  }

  async function deleteDocument(id) {
    const pages = (await Store.allPages()).filter((p) => p.docId === id);
    for (const p of pages) await Store.deletePage(p.id);
    await Store.deleteDoc(id);
    if (state.docId === id) { state.pages = []; state.docId = null; await Store.setSetting("currentDocId", null); }
    renderPages();
    renderRecent();
  }

  let recentUrls = [];
  async function renderRecent() {
    const list = $("recentList");
    if (!list) return;
    for (const u of recentUrls) URL.revokeObjectURL(u);
    recentUrls = [];
    const docs = (await Store.allDocs()).filter((d) => d.pageCount > 0);
    const others = docs.filter((d) => d.id !== state.docId);
    $("recentWrap").classList.toggle("hidden", others.length === 0);
    $("homeEmpty").classList.toggle("hidden", state.pages.length > 0 || others.length > 0);
    list.innerHTML = "";
    for (const doc of others.slice(0, 6)) {
      const item = document.createElement("button");
      item.className = "recent-item";
      item.title = t("openScan");
      if (doc.thumb) {
        const url = URL.createObjectURL(doc.thumb);
        recentUrls.push(url);
        const img = document.createElement("img");
        img.src = url; img.alt = doc.title; img.loading = "lazy";
        item.appendChild(img);
      }
      const meta = document.createElement("div");
      meta.className = "meta";
      const b = document.createElement("b");
      b.textContent = doc.title;
      const small = document.createElement("span");
      small.textContent = t("docPages", doc.pageCount);
      meta.appendChild(b); meta.appendChild(small);
      item.appendChild(meta);
      item.onclick = () => openDocument(doc.id);
      list.appendChild(item);
    }
  }

  function pageUrl(page) {
    if (!page._url) page._url = URL.createObjectURL(page.imgBlob);
    return page._url;
  }

  function renderPages() {
    const grid = $("pageGrid");
    grid.innerHTML = "";
    const n = state.pages.length;
    $("pagesWrap").classList.toggle("hidden", n === 0);
    $("pagesCount").textContent = t("pagesCount", n);
    $("btnOcr").disabled = n === 0;
    $("btnExport").disabled = n === 0;
    const empty = $("homeEmpty");
    if (empty) empty.classList.toggle("hidden", n > 0);

    state.pages.forEach((page, i) => {
      const card = document.createElement("div");
      card.className = "page-card";
      const img = document.createElement("img");
      img.src = pageUrl(page);
      img.alt = t("page") + " " + (i + 1);
      img.loading = "lazy";
      const num = document.createElement("div");
      num.className = "num"; num.textContent = i + 1;
      card.appendChild(img); card.appendChild(num);

      if (page.ocr && page.ocr.text) {
        const badge = document.createElement("div");
        badge.className = "badge" + (page.ocr.engine === "device" ? " dev" : "");
        badge.textContent = page.ocr.engine === "device" ? t("engineDevice") : t("engineServer");
        card.appendChild(badge);
      }
      const del = document.createElement("button");
      del.className = "del"; del.textContent = "✕"; del.title = t("delete");
      del.onclick = (e) => { e.stopPropagation(); removePage(page.id); };
      card.appendChild(del);

      const mv = document.createElement("div");
      mv.className = "mv";
      const up = document.createElement("button");
      up.textContent = "◀"; up.title = t("moveUp"); up.disabled = i === 0;
      up.onclick = (e) => { e.stopPropagation(); movePage(i, -1); };
      const down = document.createElement("button");
      down.textContent = "▶"; down.title = t("moveDown"); down.disabled = i === n - 1;
      down.onclick = (e) => { e.stopPropagation(); movePage(i, 1); };
      mv.appendChild(up); mv.appendChild(down);
      card.appendChild(mv);

      card.onclick = () => openEdit(page.id);
      grid.appendChild(card);
    });
  }

  async function movePage(index, delta) {
    const j = index + delta;
    if (j < 0 || j >= state.pages.length) return;
    const arr = state.pages;
    const [p] = arr.splice(index, 1);
    arr.splice(j, 0, p);
    for (let i = 0; i < arr.length; i++) { arr[i].order = i; await Store.putPage(stripRuntime(arr[i])); }
    await updateDoc();
    renderPages();
  }

  async function removePage(id) {
    const page = state.pages.find((p) => p.id === id);
    if (page && page._url) URL.revokeObjectURL(page._url);
    await Store.deletePage(id);
    state.pages = state.pages.filter((p) => p.id !== id);
    for (let i = 0; i < state.pages.length; i++) state.pages[i].order = i;
    await updateDoc();
    renderPages();
    renderRecent();
  }

  function stripRuntime(page) {
    const copy = Object.assign({}, page);
    delete copy._url;
    return copy;
  }

  async function addPageFromSource(srcCanvas, quadNorm) {
    const docId = await ensureDoc();
    const page = {
      id: uid(),
      docId,
      order: state.pages.length,
      createdAt: Date.now(),
      srcBlob: await Geom.toJpegBlob(srcCanvas, PAGE_MAX, 0.9),
      srcW: srcCanvas.width, srcH: srcCanvas.height,
      quad: quadNorm || null,
      params: { rotate: 0, mode: "color", brightness: 0, contrast: 0, deskew: 0, auto: true },
      ocr: null,
    };
    const rendered = await renderPage(page, srcCanvas);
    page.imgBlob = rendered.blob;
    page.w = rendered.w; page.h = rendered.h;
    state.pages.push(page);
    await Store.putPage(stripRuntime(page));
    await updateDoc();
    renderPages();
    return page;
  }

  /* full render pipeline: crop (quad) -> rotate -> deskew -> enhance */
  async function renderPage(page, srcCanvas, opts) {
    opts = opts || {};
    const src = srcCanvas || (await Geom.canvasFromBlob(page.srcBlob, PAGE_MAX));
    const quadPx = (page.quad || [[0, 0], [1, 0], [1, 1], [0, 1]]).map(([x, y]) => [x * src.width, y * src.height]);
    const warped = Geom.warpQuad(src, quadPx, opts.maxEdge || PAGE_MAX);
    let out = warped ? warped.canvas : src;
    const p = page.params || {};
    if (p.rotate) out = Geom.rotate90(out, p.rotate / 90);
    if (p.deskew) out = Geom.rotateFine(out, p.deskew);
    out = Enhance.apply(out, { mode: p.mode, brightness: p.brightness, contrast: p.contrast, auto: p.auto !== false });
    const blob = await Geom.toJpegBlob(out, opts.maxEdge || PAGE_MAX, 0.88);
    return { blob, w: out.width, h: out.height, canvas: out };
  }

  /* ---------------- camera ---------------- */
  let stream = null, camRaf = null, workCanvas = null, workCtx = null, tracker = new Capture.Tracker();
  let lastLockedAt = 0, camShots = 0;

  /* ---------------- camera: explicit states, no silent failures ---------------- */
  const cam = { state: "idle", errorName: null, asking: false, watchdog: null };

  const CAM_VIEW = {
    asking:     { icon: "📷", title: "camAskingTitle", msg: "camAskingMsg", help: null, retry: false, bar: false },
    granted:    { icon: "📷", title: "camGrantedTitle", msg: null, help: null, retry: false, bar: true },
    denied:     { icon: "🚫", title: "camDeniedTitle", msg: "camDeniedMsg", help: "camDeniedHelp", retry: true, bar: false },
    insecure:   { icon: "🔒", title: "camInsecureTitle", msg: "camInsecureMsg", help: "camInsecureHelp", retry: true, bar: false },
    unsupported:{ icon: "🧭", title: "camUnsupportedTitle", msg: "camUnsupportedMsg", help: "camUnsupportedHelp", retry: false, bar: false },
    nocamera:   { icon: "🔍", title: "camNoCamTitle", msg: "camNoCamMsg", help: null, retry: true, bar: false },
    busy:       { icon: "⏳", title: "camBusyTitle", msg: "camBusyMsg", help: null, retry: true, bar: false },
    stalled:    { icon: "🖤", title: "camStalledTitle", msg: "camStalledMsg", help: null, retry: true, bar: false },
    error:      { icon: "⚠️", title: "camErrorTitle", msg: "camErrorMsg", help: null, retry: true, bar: false },
  };

  function setCamState(state, errorName) {
    cam.state = state;
    cam.errorName = errorName || null;
    renderCamState();
  }

  function renderCamState() {
    const view = $("view-camera");
    const spec = CAM_VIEW[cam.state] || CAM_VIEW.error;
    view.setAttribute("data-cam-state", cam.state);
    $("camStatusIcon").textContent = spec.icon;
    $("camStatusTitle").textContent = t(spec.title);
    $("camStatusMsg").textContent = spec.msg ? t(spec.msg) : "";
    $("camStatusHelp").textContent = spec.help ? t(spec.help) : "";
    const galleryLine = $("camStatusGallery");
    if (galleryLine) {
      galleryLine.textContent = cam.state === "denied" ? t("camDeniedGallery") : "";
      galleryLine.classList.toggle("hidden", cam.state !== "denied");
    }
    $("camRetry").classList.toggle("hidden", !spec.retry);
    $("camStatus").classList.toggle("hidden", cam.state === "granted");
    $("camHint").classList.toggle("hidden", cam.state !== "granted");
    document.querySelector(".cam-bar").classList.toggle("hidden", !spec.bar);
    if (cam.errorName) {
      const line = document.createElement("div");
      line.className = "cam-status-code";
      line.textContent = cam.errorName;
      $("camStatusMsg").appendChild(line);
    }
    renderCamHomeLine();
  }

  function renderCamHomeLine() {
    const box = $("camStateHome");
    const bad = ["denied", "insecure", "unsupported", "nocamera"].includes(cam.state);
    box.classList.toggle("hidden", !bad);
    if (!bad) return;
    const key = cam.state === "denied" ? "camStateDenied" : "camStateBlocked";
    $("camStateHomeText").textContent = t(key);
  }

  function cameraSupportProblem() {
    if (!window.isSecureContext) return "insecure";
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== "function") return "unsupported";
    return null;
  }

  function cameraErrorState(err) {
    const name = (err && err.name) || "Error";
    switch (name) {
      case "NotAllowedError":
      case "PermissionDeniedError":
      case "SecurityError": return "denied";
      case "NotFoundError":
      case "DevicesNotFoundError":
      case "OverconstrainedError":
      case "ConstraintNotSatisfiedError": return "nocamera";
      case "NotReadableError":
      case "TrackStartError": return "busy";
      case "AbortError": return "error";
      default: return "error";
    }
  }

  /* A constraint problem is worth a second, plainer ask; a refusal is not. */
  function worthRetrying(err) {
    const name = (err && err.name) || "";
    return ["OverconstrainedError", "ConstraintNotSatisfiedError", "TypeError", "NotFoundError",
      "DevicesNotFoundError", "NotReadableError", "TrackStartError", "AbortError"].includes(name);
  }

  const CAMERA_ATTEMPTS = [
    { video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } }, audio: false },
    { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
    { video: true, audio: false },
  ];

  async function requestCamera() {
    if (cam.asking) return;
    cam.asking = true;
    stopCamera();
    showView("camera");
    setCamState("asking");
    try {
      const problem = cameraSupportProblem();
      if (problem) { setCamState(problem); return; }

      let lastErr = null;
      for (const constraints of CAMERA_ATTEMPTS) {
        try {
          stream = await navigator.mediaDevices.getUserMedia(constraints);
          break;
        } catch (e) {
          lastErr = e;
          if (!worthRetrying(e)) break;
        }
      }
      if (!stream) { setCamState(cameraErrorState(lastErr), lastErr && lastErr.name); return; }

      const video = $("video");
      video.srcObject = stream;
      await video.play().catch(() => {});
      setCamState("granted");
      $("camCount").textContent = camShots ? camShots + "" : "";
      tracker.reset(); lastLockedAt = 0;
      loopCamera();

      // an accepted permission with no frames is its own failure, and it must not stay black
      clearTimeout(cam.watchdog);
      cam.watchdog = setTimeout(() => {
        const v = $("video");
        if (!v.videoWidth) setCamState("stalled");
      }, 3000);
    } finally {
      cam.asking = false;
    }
  }

  async function refreshCameraPermission() {
    if (cameraSupportProblem()) return;
    if (!navigator.permissions || !navigator.permissions.query) return;
    try {
      const status = await navigator.permissions.query({ name: "camera" });
      if (status.state === "denied") setCamState("denied");
      else if (status.state === "granted" && cam.state === "idle") cam.state = "idle";
    } catch (e) { /* Brave and some builds do not answer this */ }
  }

  function stopCamera() {
    if (camRaf) cancelAnimationFrame(camRaf);
    camRaf = null;
    if (stream) { stream.getTracks().forEach((tr) => tr.stop()); stream = null; }
    const v = $("video"); if (v) v.srcObject = null;
  }

  function loopCamera() {
    const video = $("video");
    const overlay = $("overlay");
    const ctx = overlay.getContext("2d");
    const step = () => {
      if (!stream) return;
      const vw = video.videoWidth || 0, vh = video.videoHeight || 0;
      if (vw && vh) {
        const scale = Math.min(overlay.clientWidth / vw, overlay.clientHeight / vh);
        const dw = vw * scale, dh = vh * scale;
        const ox = (overlay.clientWidth - dw) / 2, oy = (overlay.clientHeight - dh) / 2;
        overlay.width = overlay.clientWidth; overlay.height = overlay.clientHeight;
        ctx.clearRect(0, 0, overlay.width, overlay.height);

        if (!workCanvas) { workCanvas = Geom.makeCanvas(240, 240); workCtx = workCanvas.getContext("2d", { willReadFrequently: true }); }
        const ww = 240, wh = Math.max(40, Math.round((vh / vw) * 240));
        if (workCanvas.width !== ww || workCanvas.height !== wh) { workCanvas.width = ww; workCanvas.height = wh; }
        workCtx.drawImage(video, 0, 0, ww, wh);
        const detected = Capture.detectFromCanvas(workCanvas);
        const res = tracker.push(detected);
        const quad = res.quad;

        if (quad) {
          const pts = quad.map(([x, y]) => [ox + x * dw, oy + y * dh]);
          ctx.beginPath();
          ctx.moveTo(pts[0][0], pts[0][1]);
          for (let i = 1; i < 4; i++) ctx.lineTo(pts[i][0], pts[i][1]);
          ctx.closePath();
          ctx.fillStyle = res.locked ? "rgba(31,111,235,.20)" : "rgba(255,255,255,.12)";
          ctx.fill();
          // white under a blue line: readable on a bright page and on a dark desk
          ctx.lineWidth = 5;
          ctx.strokeStyle = "rgba(255,255,255,.9)";
          ctx.stroke();
          ctx.lineWidth = 3;
          ctx.strokeStyle = res.locked ? "#1f6feb" : "#ffffff";
          ctx.setLineDash(res.locked ? [] : [9, 7]);
          ctx.stroke();
          ctx.setLineDash([]);
          for (const [x, y] of pts) {
            ctx.beginPath(); ctx.arc(x, y, 8, 0, Math.PI * 2);
            ctx.fillStyle = "#ffffff"; ctx.fill();
            ctx.lineWidth = 3;
            ctx.strokeStyle = res.locked ? "#1f6feb" : "#c6d4e6";
            ctx.stroke();
          }
          $("camHint").textContent = res.locked ? t("camHintFound") : t("camHint");
        } else {
          $("camHint").textContent = t("camHintSearch");
        }

        if (state.settings.autoCapture && res.locked) {
          if (!lastLockedAt) lastLockedAt = performance.now();
          else if (performance.now() - lastLockedAt > 900) { lastLockedAt = 0; captureFrame(true); }
        } else {
          lastLockedAt = 0;
        }
      }
      camRaf = requestAnimationFrame(step);
    };
    camRaf = requestAnimationFrame(step);
  }

  async function captureFrame(auto) {
    const video = $("video");
    const vw = video.videoWidth, vh = video.videoHeight;
    if (!vw) return;
    const long = Math.max(vw, vh);
    const scale = Math.min(1, PAGE_MAX / long);
    const canvas = Geom.makeCanvas(vw * scale, vh * scale);
    canvas.getContext("2d").drawImage(video, 0, 0, canvas.width, canvas.height);
    const quad = tracker.quad ? tracker.quad.map((p) => p.slice()) : null;
    const page = await addPageFromSource(canvas, quad);
    camShots++;
    $("camCount").textContent = camShots + "";
    if (!auto) { stopCamera(); showView("home"); openEdit(page.id); }
    else { toast(t("saved")); }
  }

  /* ---------------- edit ---------------- */
  const edit = { step: 1, page: null, src: null, warped: null, previewBase: null, quadPx: null };

  async function openEdit(pageId) {
    const page = state.pages.find((p) => p.id === pageId);
    if (!page) return;
    edit.page = page;
    edit.src = await Geom.canvasFromBlob(page.srcBlob, PAGE_MAX);
    const q = page.quad || [[0, 0], [1, 0], [1, 1], [0, 1]];
    edit.quadPx = q.map(([x, y]) => [x * edit.src.width, y * edit.src.height]);
    edit.step = 1;
    state.editing = page;
    showView("edit");
    drawCropStage();
    renderSideTools();
    $("editStepLabel").textContent = t("editCrop");
    $("editNext").textContent = t("next");
  }

  function stageFit(canvas, stageEl) {
    const pad = 12;
    const availW = stageEl.clientWidth - pad * 2;
    const availH = stageEl.clientHeight - pad * 2;
    const s = Math.min(availW / canvas.width, availH / canvas.height);
    const w = canvas.width * s, h = canvas.height * s;
    const left = (stageEl.clientWidth - w) / 2, top = (stageEl.clientHeight - h) / 2;
    return { left, top, w, h, s };
  }

  function drawCropStage() {
    const canvas = $("editCanvas");
    const stage = canvas.parentElement;
    const fit = stageFit(edit.src, stage);
    canvas.width = edit.src.width; canvas.height = edit.src.height;
    canvas.style.width = fit.w + "px"; canvas.style.height = fit.h + "px";
    canvas.style.position = "absolute";
    canvas.style.left = fit.left + "px";
    canvas.style.top = fit.top + "px";
    canvas.getContext("2d").drawImage(edit.src, 0, 0);

    const handles = $("handles");
    handles.classList.remove("hidden");
    handles.innerHTML = "";
    handles.style.position = "absolute";
    handles.style.left = fit.left + "px";
    handles.style.top = fit.top + "px";
    handles.style.width = fit.w + "px";
    handles.style.height = fit.h + "px";
    edit.fit = fit;

    edit.quadPx.forEach((pt, i) => {
      const h = document.createElement("div");
      h.className = "handle";
      h.style.left = (pt[0] / edit.src.width) * 100 + "%";
      h.style.top = (pt[1] / edit.src.height) * 100 + "%";
      handles.appendChild(h);
      const drag = (ev) => {
        ev.preventDefault();
        const rect = handles.getBoundingClientRect();
        const x = ((ev.clientX - rect.left) / rect.width) * edit.src.width;
        const y = ((ev.clientY - rect.top) / rect.height) * edit.src.height;
        edit.quadPx[i] = [Math.max(0, Math.min(edit.src.width, x)), Math.max(0, Math.min(edit.src.height, y))];
        h.style.left = (edit.quadPx[i][0] / edit.src.width) * 100 + "%";
        h.style.top = (edit.quadPx[i][1] / edit.src.height) * 100 + "%";
      };
      h.addEventListener("pointerdown", (ev) => {
        h.setPointerCapture(ev.pointerId);
        const move = (e) => drag(e);
        const up = () => { h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); };
        h.addEventListener("pointermove", move);
        h.addEventListener("pointerup", up);
      });
    });
  }

  async function autoDetectOnSource() {
    const quad = Capture.detectFromCanvas(edit.src);
    if (!quad) { toast(t("camHintSearch")); return; }
    edit.quadPx = quad.map(([x, y]) => [x * edit.src.width, y * edit.src.height]);
    drawCropStage();
    toast(t("autoDetect"));
  }

  function goEnhance() {
    edit.step = 2;
    edit.page.quad = edit.quadPx.map(([x, y]) => [x / edit.src.width, y / edit.src.height]);
    const warped = Geom.warpQuad(edit.src, edit.quadPx, PAGE_MAX);
    edit.warped = warped ? warped.canvas : edit.src;
    const s = Math.min(1, PREVIEW_MAX / Math.max(edit.warped.width, edit.warped.height));
    edit.previewBase = Geom.makeCanvas(edit.warped.width * s, edit.warped.height * s);
    edit.previewBase.getContext("2d").drawImage(edit.warped, 0, 0, edit.previewBase.width, edit.previewBase.height);
    $("handles").classList.add("hidden");
    $("editStepLabel").textContent = t("editEnhance");
    $("editNext").textContent = t("saved");
    renderSideTools();
    drawEnhancePreview();
  }

  let previewTimer = null;
  function drawEnhancePreview() {
    clearTimeout(previewTimer);
    previewTimer = setTimeout(() => {
      const p = edit.page.params;
      let out = edit.previewBase;
      if (p.rotate) out = Geom.rotate90(out, p.rotate / 90);
      if (p.deskew) out = Geom.rotateFine(out, p.deskew);
      out = Enhance.apply(out, { mode: p.mode, brightness: p.brightness, contrast: p.contrast, auto: p.auto !== false });
      const canvas = $("editCanvas");
      const stage = canvas.parentElement;
      const fit = stageFit(out, stage);
      canvas.width = out.width; canvas.height = out.height;
      canvas.style.width = fit.w + "px"; canvas.style.height = fit.h + "px";
      canvas.style.left = fit.left + "px"; canvas.style.top = fit.top + "px";
      canvas.getContext("2d").drawImage(out, 0, 0);
    }, 40);
  }

  function renderSideTools() {
    const wrap = $("sideTools");
    wrap.innerHTML = "";
    wrap.classList.toggle("hidden", edit.step !== 2);
    if (edit.step !== 2) return;
    const p = edit.page.params;

    const circle = (label, title, active, onClick) => {
      const b = document.createElement("button");
      b.className = "circ";
      b.textContent = label;
      b.title = title;
      if (active) b.setAttribute("aria-pressed", "true");
      b.onclick = onClick;
      wrap.appendChild(b);
      return b;
    };

    circle("⟲", t("rotateLeft"), false, () => { p.rotate = (p.rotate + 270) % 360; drawEnhancePreview(); });
    circle("⟳", t("rotateRight"), false, () => { p.rotate = (p.rotate + 90) % 360; drawEnhancePreview(); });
    circle("⌐", t("deskew"), !!p.deskew, () => {
      const deg = Geom.estimateSkew(edit.previewBase);
      p.deskew = deg;
      toast(t("deskew") + ": " + deg.toFixed(1) + "°");
      drawEnhancePreview();
    });
    const modes = [["colorMode", "color"], ["grayMode", "gray"], ["bwMode", "bw"]];
    const modeLabels = { color: "◐", gray: "◑", bw: "◼" };
    circle(modeLabels[p.mode || "color"], t("colorMode") + " / " + t("grayMode") + " / " + t("bwMode"), (p.mode || "color") !== "color", () => {
      const idx = modes.findIndex((m) => m[1] === (p.mode || "color"));
      const next = modes[(idx + 1) % modes.length];
      p.mode = next[1];
      toast(t(next[0]));
      renderSideTools();
      drawEnhancePreview();
    });
    circle("☀", t("brightness") + " / " + t("contrast"), false, () => toggleSliders());
    circle("↺", t("reset"), false, () => {
      edit.page.params = { rotate: 0, mode: "color", brightness: 0, contrast: 0, deskew: 0, auto: true };
      renderSideTools(); drawEnhancePreview();
    });
  }

  function formatLevel(v) {
    if (!v) return t("neutralLevel");
    return (v > 0 ? "+" : "−") + Math.abs(v) + "%";
  }

  function toggleSliders() {
    const view = $("view-edit");
    let panel = document.getElementById("sliderPanel");
    if (panel) { panel.remove(); drawEnhancePreview(); return; }
    panel = document.createElement("div");
    panel.id = "sliderPanel";
    panel.className = "side-panel";
    const p = edit.page.params;
    const mk = (key, labelKey, min, max) => {
      const l = document.createElement("label");
      const name = document.createElement("span");
      name.textContent = t(labelKey);
      const val = document.createElement("b");
      val.textContent = formatLevel(p[key]);
      l.appendChild(name); l.appendChild(val);
      const r = document.createElement("input");
      r.type = "range"; r.min = min; r.max = max; r.value = p[key];
      r.setAttribute("aria-label", t(labelKey));
      r.oninput = () => {
        p[key] = parseInt(r.value, 10);
        val.textContent = formatLevel(p[key]);
        drawEnhancePreview();
      };
      panel.appendChild(l); panel.appendChild(r);
    };
    mk("brightness", "brightness", -100, 100);
    mk("contrast", "contrast", -100, 100);
    // under the page, above the toolbar: the document is never covered
    view.insertBefore(panel, $("sideTools"));
    drawEnhancePreview();
  }

  async function saveEnhance() {
    const page = edit.page;
    progress(t("progressPrep"), "");
    await new Promise((r) => setTimeout(r, 30));
    try {
      const rendered = await renderPage(page, edit.src);
      if (page._url) URL.revokeObjectURL(page._url);
      page._url = null;
      page.imgBlob = rendered.blob;
      page.w = rendered.w; page.h = rendered.h;
      page.ocr = null; // the picture changed, the old text no longer matches
      await Store.putPage(stripRuntime(page));
      renderPages();
      showView("home");
      toast(t("saved"));
    } catch (e) {
      toast(t("unknownError") + ": " + e.message, true);
    } finally {
      progressDone();
    }
  }

  /* ---------------- OCR ---------------- */
  async function prepareUpload(page) {
    const canvas = await Geom.canvasFromBlob(page.imgBlob, UPLOAD_MAX);
    let quality = 0.8;
    for (let i = 0; i < 4; i++) {
      const blob = await Geom.toJpegBlob(canvas, UPLOAD_MAX, quality);
      if (blob.size <= UPLOAD_BYTES) return blob;
      quality -= 0.12;
    }
    const small = Geom.makeCanvas(canvas.width * 0.7, canvas.height * 0.7);
    small.getContext("2d").drawImage(canvas, 0, 0, small.width, small.height);
    return Geom.toJpegBlob(small, UPLOAD_MAX, 0.6);
  }

  async function runOcr() {
    if (state.busy || !state.pages.length) return;
    state.busy = true;
    state.cancelFlag = false;
    const targets = state.pages.slice();
    let done = 0;
    progress(t("progressOcr"), t("progressPage", 0, targets.length));
    try {
      for (let i = 0; i < targets.length; i++) {
        if (state.cancelFlag) break;
        const page = targets[i];
        progressSet(i / targets.length, t("progressPage", i + 1, targets.length));
        const blob = await prepareUpload(page);
        const uploadImg = await Geom.loadImage(blob);
        const onProgress = (m) => {
          if (m.status === "loading language traineddata") progressSet(i / targets.length, t("progressLangs"));
          else if (m.status === "recognizing text") progressSet((i + (m.progress || 0)) / targets.length, t("progressPage", i + 1, targets.length));
        };
        const out = await OCR.recognizePage(blob, {
          mode: state.settings.fast ? "auto" : "device",
          serverUrl: state.settings.server,
          key: state.settings.key,
          onProgress,
          onStage: (stage, frac) => {
            if (state.cancelFlag) return;
            if (stage === "download") progressSet((i + frac * 0.85) / targets.length, t("progressEngine", Math.round(frac * 100)));
            else if (stage === "engine") progressSet(i / targets.length, t("progressEngineStart"));
          },
          state: { get cancelled() { return state.cancelFlag; } },
        });
        page.ocr = {
          engine: out.engine, via: out.via, text: out.text, words: out.words,
          w: out.w || uploadImg.naturalWidth, h: out.h || uploadImg.naturalHeight, ms: out.ms,
          fellBack: !!out.fellBack, at: Date.now(),
        };
        await Store.putPage(stripRuntime(page));
        done++;
        renderPages();
      }
      progressDone();
      if (state.cancelFlag) toast(t("cancelled"));
      else { toast(t("doneOcr", done)); openText(); }
    } catch (e) {
      progressDone();
      toast(t("unknownError") + ": " + (e && e.message ? e.message : e), true);
    } finally {
      state.busy = false;
    }
  }

  function cancelOcr() {
    state.cancelFlag = true;
    OCR.terminateWorker();
    progressDone();
  }

  /* ---------------- text view ---------------- */
  function openText() {
    const body = $("textBody");
    body.innerHTML = "";
    const withText = state.pages.filter((p) => p.ocr && p.ocr.text);
    if (!withText.length) {
      const d = document.createElement("div");
      d.className = "empty"; d.textContent = t("noText");
      body.appendChild(d);
    }
    state.pages.forEach((page, i) => {
      const card = document.createElement("div");
      card.className = "text-card";
      const head = document.createElement("header");
      const title = document.createElement("span");
      title.textContent = t("page") + " " + (i + 1);
      const right = document.createElement("span");
      if (page.ocr) {
        const eng = document.createElement("span");
        eng.className = "eng" + (page.ocr.engine === "device" ? " dev" : "");
        eng.textContent = page.ocr.engine === "device" ? t("engineDevice") : t("engineServer");
        eng.title = page.ocr.engine === "device" ? t("engineDeviceLong") : t("engineServerLong");
        right.appendChild(eng);
        const copy = document.createElement("button");
        copy.className = "btn small"; copy.textContent = t("copy");
        copy.style.marginInlineStart = "8px";
        copy.onclick = async () => { await navigator.clipboard.writeText(page.ocr.text || ""); toast(t("copied")); };
        right.appendChild(copy);
      }
      head.appendChild(title); head.appendChild(right);
      const pre = document.createElement("pre");
      pre.dir = "auto";
      pre.textContent = (page.ocr && page.ocr.text) || t("noText");
      card.appendChild(head); card.appendChild(pre);
      body.appendChild(card);
    });
    showView("text");
  }

  /* ---------------- export ---------------- */
  async function exportPdf(withText) {
    closeSheet("sheetExport");
    progress(t("progressPdf"), "");
    try {
      const res = await PdfExport.buildPdf(state.pages, {
        textLayer: withText,
        title: "ScannerForge scan",
        onProgress: (f) => progressSet(f),
      });
      const blob = new Blob([res.bytes], { type: "application/pdf" });
      const name = "scannerforge-" + new Date().toISOString().slice(0, 10) + ".pdf";
      await deliver(blob, name);
      if (withText && res.pagesWithText < res.pages) {
        toast(t("partialOcr", res.pages - res.pagesWithText));
      } else {
        toast(t("exportDone"));
      }
    } catch (e) {
      toast(t("unknownError") + ": " + (e && e.message ? e.message : e), true);
    } finally {
      progressDone();
    }
  }

  async function exportImages(kind) {
    closeSheet("sheetExport");
    progress(t("progressExport"), "");
    try {
      if (kind === "png-current") {
        const page = state.pages[0];
        const canvas = await Geom.canvasFromBlob(page.imgBlob, PAGE_MAX);
        const blob = await Geom.toPngBlob(canvas);
        await deliver(blob, "scannerforge-page-1.png");
      } else {
        const files = [];
        const ext = kind.startsWith("png") ? "png" : "jpg";
        for (let i = 0; i < state.pages.length; i++) {
          const page = state.pages[i];
          const canvas = await Geom.canvasFromBlob(page.imgBlob, PAGE_MAX);
          const blob = kind.startsWith("png") ? await Geom.toPngBlob(canvas) : await Geom.toJpegBlob(canvas, PAGE_MAX, 0.9);
          files.push({ name: "scannerforge-" + String(i + 1).padStart(2, "0") + "." + ext, bytes: new Uint8Array(await blob.arrayBuffer()) });
          progressSet((i + 1) / state.pages.length);
        }
        const zip = Zip.makeZip(files);
        await deliver(zip, "scannerforge-" + ext + "-" + new Date().toISOString().slice(0, 10) + ".zip");
      }
      toast(t("exportDone"));
    } catch (e) {
      toast(t("unknownError") + ": " + (e && e.message ? e.message : e), true);
    } finally {
      progressDone();
    }
  }

  /* ---------------- settings UI ---------------- */
  async function testServer() {
    const url = ($("inpServer").value || "").trim().replace(/\/+$/, "");
    const status = $("serverStatus");
    if (!url) { status.textContent = t("serverOff"); status.className = "status"; return; }
    status.textContent = "…"; status.className = "status";
    const started = performance.now();
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(url + "/health", { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) throw new Error("HTTP " + res.status);
      status.textContent = t("serverOk", Math.round(performance.now() - started));
      status.className = "status ok";
    } catch (e) {
      status.textContent = t("serverBad");
      status.className = "status bad";
    }
  }

  async function downloadLangs() {
    const status = $("langStatus");
    status.textContent = t("langsDownloading");
    try {
      await Loader.ensureOcrAssets((frac) => { status.textContent = t("langsDownloading") + " " + Math.round(frac * 100) + "%"; });
      status.textContent = t("langsDownloaded");
      status.className = "status ok";
    } catch (e) {
      status.textContent = t("serverBad");
      status.className = "status bad";
    }
  }

  async function refreshLangStatus() {
    const status = $("langStatus");
    try {
      const ready = await Loader.ocrAssetsReady();
      status.textContent = ready ? t("langsReady") : t("langsMissing");
      status.className = "status " + (ready ? "ok" : "");
    } catch (err) { status.textContent = t("langsMissing"); }
  }

  /* ---------------- wiring ---------------- */
  function bind() {
    $("brandHome").onclick = (e) => { e.preventDefault(); showView("home"); };
    $("btnLang").onclick = async () => {
      state.settings.lang = I18N.lang === "ar" ? "en" : "ar";
      I18N.setLang(state.settings.lang);
      $("selLang").value = state.settings.lang;
      await saveSettings();
      renderPages();
      if (edit.page) { $("editStepLabel").textContent = edit.step === 1 ? t("editCrop") : t("editEnhance"); renderSideTools(); }
    };
    $("btnSettings").onclick = () => { openSheet("sheetSettings"); refreshLangStatus(); };
    $("btnCamera").onclick = requestCamera;
    $("btnImport").onclick = () => $("fileInput").click();
    $("fileInput").onchange = async (ev) => {
      const files = Array.from(ev.target.files || []);
      ev.target.value = "";
      for (const f of files) {
        const canvas = await Geom.canvasFromBlob(f, PAGE_MAX);
        const quad = Capture.detectFromCanvas(canvas);
        await addPageFromSource(canvas, quad);
      }
      toast(t("saved"));
    };
    $("btnAddMore").onclick = () => openSheet("sheetExport") && false;
    $("btnAddMore").onclick = requestCamera;
    $("btnClear").onclick = async () => {
      if (!confirm(t("confirmClear"))) return;
      const id = state.docId;
      for (const p of state.pages) if (p._url) URL.revokeObjectURL(p._url);
      state.pages = [];
      if (id) await deleteDocument(id);
      renderPages();
      renderRecent();
    };
    const newScanBtn = $("btnNewScan");
    if (newScanBtn) newScanBtn.onclick = newDocument;
    $("btnOcr").onclick = runOcr;
    $("btnExport").onclick = () => {
      const hasText = state.pages.some((p) => p.ocr && p.ocr.text);
      $("optPdfText").disabled = !hasText;
      openSheet("sheetExport");
    };
    document.querySelectorAll("[data-export]").forEach((b) => {
      b.onclick = () => {
        const kind = b.getAttribute("data-export");
        if (kind === "pdf-images") exportPdf(false);
        else if (kind === "pdf-text") exportPdf(true);
        else exportImages(kind);
      };
    });
    document.querySelectorAll("[data-close-sheet]").forEach((b) => {
      b.onclick = () => b.closest(".sheet-wrap").classList.add("hidden");
    });
    document.querySelectorAll(".sheet-wrap").forEach((w) => {
      w.addEventListener("click", (e) => { if (e.target === w) w.classList.add("hidden"); });
    });

    $("camClose").onclick = () => { stopCamera(); showView("home"); };
    $("camRetry").onclick = requestCamera;
    $("camPickImages").onclick = () => { stopCamera(); showView("home"); $("fileInput").click(); };
    $("camStateHomeBtn").onclick = requestCamera;
    $("camShutter").onclick = () => captureFrame(false);
    $("camAuto").onclick = () => {
      state.settings.autoCapture = !state.settings.autoCapture;
      $("camAuto").setAttribute("aria-pressed", state.settings.autoCapture ? "true" : "false");
      saveSettings();
    };

    $("editBack").onclick = () => {
      if (edit.step === 2) { edit.step = 1; drawCropStage(); renderSideTools(); $("editStepLabel").textContent = t("editCrop"); $("editNext").textContent = t("next"); const p = document.getElementById("sliderPanel"); if (p) p.remove(); }
      else showView("home");
    };
    $("editNext").onclick = () => {
      if (edit.step === 1) goEnhance();
      else saveEnhance();
    };

    $("textBack").onclick = () => showView("home");
    $("textCopyAll").onclick = async () => {
      const all = state.pages.map((p, i) => (p.ocr && p.ocr.text ? "— " + (i + 1) + " —\n" + p.ocr.text : "")).filter(Boolean).join("\n\n");
      await navigator.clipboard.writeText(all);
      toast(t("copied"));
    };

    $("selLang").onchange = async (e) => {
      state.settings.lang = e.target.value;
      I18N.setLang(state.settings.lang);
      await saveSettings();
      renderPages();
    };
    $("chkFast").onchange = async (e) => {
      state.settings.fast = e.target.checked;
      await saveSettings();
    };
    $("inpServer").onchange = async (e) => {
      state.settings.server = e.target.value.trim() || OCR.DEFAULT_SERVER;
      await saveSettings();
    };
    $("btnTestServer").onclick = testServer;
    $("inpKey").onchange = async (e) => {
      state.settings.key = e.target.value.trim();
      await saveSettings();
    };
    $("btnDlLangs").onclick = downloadLangs;
    $("btnClearData").onclick = async () => {
      if (!confirm(t("confirmClearData"))) return;
      await Store.clearAll();
      state.pages = [];
      state.settings = { lang: I18N.lang, fast: true, server: OCR.DEFAULT_SERVER, key: "", autoCapture: true };
      renderPages();
      toast(t("saved"));
    };
    $("progCancel").onclick = cancelOcr;

    window.addEventListener("resize", () => {
      if (edit.page && edit.step === 1) drawCropStage();
      else if (edit.page && edit.step === 2) drawEnhancePreview();
    });
  }

  /* Warm the on-device engine once the screen is idle, on a connection that can take it,
     so the first OCR is not the first download. Never on a slow or metered connection. */
  function prewarmOcr() {
    try {
      const c = navigator.connection || {};
      if (c.saveData) return;
      if (c.effectiveType && !/4g|wifi|ethernet|unknown/.test(c.effectiveType)) return;
      const idle = window.requestIdleCallback || ((fn) => setTimeout(fn, 4000));
      setTimeout(() => idle(() => { Loader.ensureOcrAssets().catch(() => {}); }, { timeout: 10000 }), 8000);
    } catch (e) { /* no connection info: leave it to the first use */ }
  }

  function registerSw() {
    if (!("serviceWorker" in navigator)) return;
    // nothing heavy is pulled here on purpose: the OCR engine downloads when OCR is used,
    // or when he taps "download now" in Settings, so the first screen stays light.
    navigator.serviceWorker.register("sw.js").catch(() => {});
  }

  async function init() {
    await loadSettings();
    bind();
    await loadPages();
    $("camAuto").setAttribute("aria-pressed", state.settings.autoCapture ? "true" : "false");
    const about = $("about");
    about.innerHTML = "";
    const p1 = document.createElement("p");
    p1.textContent = "ScannerForge — " + t("textLayerNote");
    const p2 = document.createElement("p");
    p2.innerHTML = 'v1.0 · <a href="help.html">' + (I18N.lang === "ar" ? "المساعدة والحدود" : "Help and limits") + "</a>";
    about.appendChild(p1); about.appendChild(p2);
    registerSw();
    refreshCameraPermission();
    prewarmOcr();
    // expose a small handle for the automated checks
    window.__sf = { state, openEdit, runOcr, exportPdf, addPageFromSource, goEnhance, saveEnhance, renderPage,
      requestCamera, camState: () => cam.state };
  }

  document.addEventListener("DOMContentLoaded", init);
})();
