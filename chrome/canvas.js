(() => {
  const XUL_NS = "http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul";
  const HTML_NS = "http://www.w3.org/1999/xhtml";

  const viewport = document.getElementById("viewport");
  const world = document.getElementById("world");
  const zoomLabel = document.getElementById("zoom-label");
  const urlForm = document.getElementById("url-form");
  const urlInput = document.getElementById("url-input");

  let camX = 40;
  let camY = 30;
  let camZoom = 0.85;
  let nextZ = 10;
  let frameCount = 0;

  function applyCamera() {
    world.style.transform = `translate3d(${camX}px, ${camY}px, 0) scale(${camZoom})`;
    zoomLabel.textContent = `${Math.round(camZoom * 100)}%`;
    viewport.style.backgroundPosition = `${camX}px ${camY}px`;
  }

  function normalizeUrl(raw) {
    const s = (raw || "").trim();
    if (!s) return "https://www.google.com";
    if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(s)) return s;
    if (s.includes(".") && !s.includes(" ")) return "https://" + s;
    return "https://www.google.com/search?q=" + encodeURIComponent(s);
  }

  function createFrame(rawUrl, x, y, width = 960, height = 680) {
    const url = normalizeUrl(rawUrl);
    frameCount += 1;

    const frame = document.createElementNS(HTML_NS, "div");
    frame.className = "frame";
    frame.style.left = `${x}px`;
    frame.style.top = `${y}px`;
    frame.style.width = `${width}px`;
    frame.style.height = `${height}px`;
    frame.style.zIndex = String(++nextZ);

    const header = document.createElementNS(HTML_NS, "div");
    header.className = "frame-header";

    const backBtn = document.createElementNS(HTML_NS, "button");
    backBtn.className = "frame-btn";
    backBtn.textContent = "←";
    backBtn.title = "Back";

    const fwdBtn = document.createElementNS(HTML_NS, "button");
    fwdBtn.className = "frame-btn";
    fwdBtn.textContent = "→";
    fwdBtn.title = "Forward";

    const reloadBtn = document.createElementNS(HTML_NS, "button");
    reloadBtn.className = "frame-btn";
    reloadBtn.textContent = "↻";
    reloadBtn.title = "Reload";

    const addressInput = document.createElementNS(HTML_NS, "input");
    addressInput.className = "frame-url";
    addressInput.type = "text";
    addressInput.value = url;

    const closeBtn = document.createElementNS(HTML_NS, "button");
    closeBtn.className = "frame-btn close";
    closeBtn.textContent = "✕";
    closeBtn.title = "Close frame";

    header.append(backBtn, fwdBtn, reloadBtn, addressInput, closeBtn);

    const body = document.createElementNS(HTML_NS, "div");
    body.className = "frame-body";

    const browser = document.createElementNS(XUL_NS, "browser");
    browser.setAttribute("class", "frame-browser");
    browser.setAttribute("type", "content");
    browser.setAttribute("remote", "true");
    browser.setAttribute("maychangeremoteness", "true");
    browser.setAttribute("flex", "1");
    browser.setAttribute("src", url);

    const resizeHandle = document.createElementNS(HTML_NS, "div");
    resizeHandle.className = "frame-resize";

    body.append(browser, resizeHandle);
    frame.append(header, body);
    world.append(frame);

    function bringToFront() {
      document.querySelectorAll(".frame.active").forEach((el) => el.classList.remove("active"));
      frame.classList.add("active");
      frame.style.zIndex = String(++nextZ);
    }

    frame.addEventListener("mousedown", bringToFront);

    backBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      try { browser.goBack(); } catch (_) {}
    });
    fwdBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      try { browser.goForward(); } catch (_) {}
    });
    reloadBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      try { browser.reload(); } catch (_) {}
    });
    closeBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      frame.remove();
    });

    addressInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        const nextUrl = normalizeUrl(addressInput.value);
        addressInput.value = nextUrl;
        try {
          browser.setAttribute("src", nextUrl);
        } catch (_) {}
      }
    });

    // Drag frame by header
    header.addEventListener("mousedown", (e) => {
      if (e.target.closest("button, input")) return;
      e.preventDefault();
      e.stopPropagation();
      bringToFront();

      const startX = e.clientX;
      const startY = e.clientY;
      const origLeft = parseFloat(frame.style.left) || 0;
      const origTop = parseFloat(frame.style.top) || 0;

      function onMove(ev) {
        const dx = (ev.clientX - startX) / camZoom;
        const dy = (ev.clientY - startY) / camZoom;
        frame.style.left = `${origLeft + dx}px`;
        frame.style.top = `${origTop + dy}px`;
      }
      function onUp() {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      }
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    // Resize frame from bottom-right corner
    resizeHandle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      bringToFront();

      const startX = e.clientX;
      const startY = e.clientY;
      const origW = parseFloat(frame.style.width) || width;
      const origH = parseFloat(frame.style.height) || height;

      function onMove(ev) {
        const dw = (ev.clientX - startX) / camZoom;
        const dh = (ev.clientY - startY) / camZoom;
        frame.style.width = `${Math.max(360, origW + dw)}px`;
        frame.style.height = `${Math.max(260, origH + dh)}px`;
      }
      function onUp() {
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      }
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    });

    bringToFront();
    return frame;
  }

  // Pan canvas by dragging background
  viewport.addEventListener("mousedown", (e) => {
    if (e.target !== viewport && e.target !== world) return;
    e.preventDefault();
    viewport.classList.add("panning");
    const startX = e.clientX;
    const startY = e.clientY;
    const origCamX = camX;
    const origCamY = camY;

    function onMove(ev) {
      camX = origCamX + (ev.clientX - startX);
      camY = origCamY + (ev.clientY - startY);
      applyCamera();
    }
    function onUp() {
      viewport.classList.remove("panning");
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    }
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  });

  // Zoom canvas on wheel (background or Ctrl+wheel)
  viewport.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && e.target !== viewport && e.target !== world) return;
    e.preventDefault();
    const rect = viewport.getBoundingClientRect();
    const mx = e.clientX - rect.left;
    const my = e.clientY - rect.top;

    const factor = e.deltaY < 0 ? 1.1 : 0.9;
    const nextZoom = Math.min(2.5, Math.max(0.2, camZoom * factor));
    const ratio = nextZoom / camZoom;

    camX = mx - (mx - camX) * ratio;
    camY = my - (my - camY) * ratio;
    camZoom = nextZoom;
    applyCamera();
  }, { passive: false });

  // Topbar controls
  urlForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const offset = (frameCount % 6) * 40;
    createFrame(urlInput.value, 80 + offset, 60 + offset);
    urlInput.value = "";
  });

  document.getElementById("btn-google-signin").addEventListener("click", () => {
    createFrame("https://accounts.google.com", 60, 40, 820, 720);
  });
  document.getElementById("btn-youtube").addEventListener("click", () => {
    createFrame("https://www.youtube.com", 940, 40, 1020, 720);
  });
  document.getElementById("btn-github").addEventListener("click", () => {
    createFrame("https://github.com", 500, 120, 960, 700);
  });

  document.getElementById("btn-zoom-in").addEventListener("click", () => {
    camZoom = Math.min(2.5, camZoom * 1.15);
    applyCamera();
  });
  document.getElementById("btn-zoom-out").addEventListener("click", () => {
    camZoom = Math.max(0.2, camZoom / 1.15);
    applyCamera();
  });
  document.getElementById("btn-zoom-reset").addEventListener("click", () => {
    camX = 40;
    camY = 30;
    camZoom = 0.85;
    applyCamera();
  });

  applyCamera();

  // Starter test frames: Google Sign-In + YouTube
  createFrame("https://accounts.google.com", 40, 40, 760, 700);
  createFrame("https://www.youtube.com", 840, 40, 980, 700);
})();
