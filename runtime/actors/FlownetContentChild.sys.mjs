export class FlownetContentChild extends JSWindowActorChild {
  #rockerTriggered = false;
  #lastCtrlZoomAt = 0;
  #lastMiddleSpawnAt = 0;
  #mmbDown = null;
  #lastCanvasZoomAt = 0;
  #lastAutoScrollToggleAt = 0;
  #autoScroll = null;
  #timerMod = null;
  #getTimers() {
    if (!this.#timerMod) {
      this.#timerMod = ChromeUtils.importESModule("resource://gre/modules/Timer.sys.mjs");
    }
    return this.#timerMod;
  }
  #autoScrollMoveListener = (event) => {
    if (!this.#autoScroll) return;
    this.#autoScroll.curX = event.screenX;
    this.#autoScroll.curY = event.screenY;
  };
  #autofillHost = null;
  #autofillAnchor = null;
  #lastDetectedKey = "";
  #lastDetectedAt = 0;
  #touchGesture = null;
  #isFrozen = false;
  #timeoutsSuspended = false;
  #pausedVideos = new WeakSet();
  #backtickHeld = false;
  #musicTargetVolume = null;
  #musicTargetMuted = null;
  #musicVolLockInstalled = false;
  #enforcingMusicVolume = false;
  #musicVolGuardListener = () => {
    this.#enforceMusicVolume(false);
  };
  #videoFreezeListener = (ev) => {
    if (!this.#isFrozen) return;
    try {
      const target = ev.target;
      if (target && target.tagName && target.tagName.toUpperCase() === "VIDEO") {
        this.#pausedVideos.add(target);
        target.pause();
      }
    } catch (_) {}
  };

  handleEvent(event) {
    switch (event.type) {
      case "chromelinkclick":
        if (event.button === 1) {
          const href = this.#findLinkHref(event);
          if (href) {
            event.preventDefault();
            event.stopPropagation();
            this.#emitSpawnChild(href);
          }
        }
        break;
      case "auxclick":
        this.#onAuxClick(event);
        break;
      case "mousedown":
        this.#onMouseDown(event);
        break;
      case "mouseup":
        this.#onMouseUp(event);
        break;
      case "wheel":
        this.#onWheel(event);
        break;
      case "contextmenu":
        this.#onContextMenu(event);
        break;
      case "keydown":
        this.#onKeyDown(event);
        break;
      case "keyup":
        if (event.key === "`" || event.code === "Backquote") {
          this.#backtickHeld = false;
        }
        break;
      case "blur":
        this.#backtickHeld = false;
        this.#mmbDown = null;
        this.#stopAutoScroll();
        break;
      case "submit":
        this.#onSubmit(event);
        break;
      case "dragstart":
        this.#onDragStart(event);
        break;
      case "focusin":
        this.#onFocusOrClickInput(event);
        break;
      case "click":
        this.#onClick(event);
        break;
      case "input":
        this.#onInput(event);
        break;
      case "touchstart":
        this.#onTouchStart(event);
        break;
      case "touchmove":
        this.#onTouchMove(event);
        break;
      case "touchend":
        this.#onTouchEnd(event);
        break;
      case "touchcancel":
        this.#touchGesture = null;
        break;
    }
  }

  // Deterministic forward Tab navigation confined to this webpage (never leaves into Flownet UI)
  #tabForwardInPage() {
    try {
      const doc = this.document;
      const win = this.contentWindow;
      if (!doc || !win) return;
      const sel =
        'a[href],area[href],button,input:not([type="hidden"]),select,textarea,summary,iframe,[contenteditable=""],[contenteditable="true"],[tabindex]';
      const all = Array.from(doc.querySelectorAll(sel)).filter((el) => {
        try {
          if (el.disabled || el.tabIndex < 0) return false;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 && r.height <= 0) return false;
          const cs = win.getComputedStyle(el);
          return cs.visibility !== "hidden" && cs.display !== "none";
        } catch (_) {
          return false;
        }
      });
      if (all.length === 0) return;
      const positive = all
        .filter((el) => el.tabIndex > 0)
        .sort((a, b) => a.tabIndex - b.tabIndex);
      const zero = all.filter((el) => el.tabIndex === 0);
      const order = [...positive, ...zero];
      const cur = doc.activeElement;
      let idx = cur && cur !== doc.body && cur !== doc.documentElement ? order.indexOf(cur) : -1;
      if (idx === -1 && cur && cur !== doc.body) {
        idx = order.findIndex((el) => el.contains(cur));
      }
      const next = order[(idx + 1) % order.length];
      if (next) {
        try {
          next.focus({ focusVisible: true });
        } catch (_) {
          next.focus();
        }
      }
    } catch (_) {}
  }

  receiveMessage(message) {
    if (message.name === "Flownet:Ping") {
      const u = this.contentWindow?.location?.href || "";
      this.sendAsyncMessage("Flownet:Hello", { url: "ASYNC_HELLO:" + u });
      return "PONG:" + u;
    } else if (message.name === "Flownet:SetDarkMode") {
      this.#applyDarkMode(message.data?.enabled, message.data?.css || "");
    } else if (message.name === "Flownet:FillCredentials") {
      this.#fillCredentials(message.data?.username || "", message.data?.password || "", null);
    } else if (message.name === "Flownet:SetFrozen") {
      this.#applyFrozen(Boolean(message.data?.frozen));
    } else if (message.name === "Flownet:CancelMmb") {
      this.#lastCanvasZoomAt = Date.now();
      if (this.#mmbDown) {
        this.#mmbDown.scrolled = true;
      }
    } else if (message.name === "Flownet:GetMusicState") {
      return this.#getMusicState();
    } else if (message.name === "Flownet:MusicControl") {
      this.#handleMusicControl(message.data || {});
    } else if (message.name === "Flownet:Find") {
      const q = String(message.data?.query || "");
      if (q && this.contentWindow?.find) {
        try {
          this.contentWindow.find(
            q,
            Boolean(message.data?.caseSensitive),
            Boolean(message.data?.backwards),
            true,
            false,
            true,
            false
          );
        } catch (_) {}
      }
    }
  }

  #collectVideos(root, out = []) {
    if (!root) return out;
    try {
      const vids = root.querySelectorAll?.("video");
      if (vids) {
        for (const v of vids) out.push(v);
      }
      const all = root.querySelectorAll?.("*");
      if (all) {
        for (const el of all) {
          if (el.shadowRoot) {
            this.#collectVideos(el.shadowRoot, out);
          }
        }
      }
    } catch (_) {}
    return out;
  }

  #applyFrozen(frozen) {
    try {
      const win = this.contentWindow;
      const doc = this.document;
      if (!win) return;
      this.#isFrozen = Boolean(frozen);

      if (frozen) {
        try {
          win.addEventListener("play", this.#videoFreezeListener, true);
          win.addEventListener("playing", this.#videoFreezeListener, true);
        } catch (_) {}
        if (doc) {
          for (const v of this.#collectVideos(doc)) {
            try {
              if (!v.paused && !v.ended) {
                this.#pausedVideos.add(v);
                v.pause();
              } else if (v.autoplay) {
                this.#pausedVideos.add(v);
                v.pause();
              }
            } catch (_) {}
          }
        }
        if (!this.#timeoutsSuspended && win.windowUtils?.suspendTimeouts) {
          win.windowUtils.suspendTimeouts();
          this.#timeoutsSuspended = true;
        }
      } else {
        try {
          win.removeEventListener("play", this.#videoFreezeListener, true);
          win.removeEventListener("playing", this.#videoFreezeListener, true);
        } catch (_) {}
        if (this.#timeoutsSuspended && win.windowUtils?.resumeTimeouts) {
          win.windowUtils.resumeTimeouts();
          this.#timeoutsSuspended = false;
        }
        if (doc) {
          for (const v of this.#collectVideos(doc)) {
            try {
              if (this.#pausedVideos.has(v)) {
                this.#pausedVideos.delete(v);
                v.play?.().catch?.(() => {});
              }
            } catch (_) {}
          }
        }
      }
    } catch (_) {}
  }

  #emitSpawnChild(href) {
    const now = Date.now();
    if (now - this.#lastMiddleSpawnAt < 250) return;
    this.#lastMiddleSpawnAt = now;
    this.sendAsyncMessage("Flownet:SpawnChild", { url: href });
  }

  #findLinkHref(event) {
    try {
      const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
      for (const node of path) {
        if (node && node.nodeType === 1 && node.tagName && node.tagName.toUpperCase() === "A" && node.href) {
          if (/^(http|https):/i.test(node.href)) return node.href;
        }
      }
      const el = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
      const anchor = el?.closest?.("a[href]");
      if (anchor && anchor.href && /^(http|https):/i.test(anchor.href)) {
        return anchor.href;
      }
    } catch (_) {}
    return null;
  }

  #onAuxClick(event) {
    if (event.button === 3 || event.button === 4) {
      event.preventDefault();
      event.stopPropagation();
      return;
    }
    if (event.button !== 1) return;
    const href = this.#findLinkHref(event);
    if (!href) return;
    event.preventDefault();
    event.stopPropagation();
    this.#emitSpawnChild(href);
  }

  #findScrollableTarget(startEl) {
    try {
      const win = this.contentWindow;
      const doc = this.document;
      if (!win || !doc) return null;
      let el = startEl?.nodeType === 1 ? startEl : startEl?.parentElement;
      while (el && el !== doc.body && el !== doc.documentElement) {
        const cs = win.getComputedStyle(el);
        const canY =
          (cs.overflowY === "auto" || cs.overflowY === "scroll" || cs.overflowY === "overlay") &&
          el.scrollHeight > el.clientHeight + 2;
        const canX =
          (cs.overflowX === "auto" || cs.overflowX === "scroll" || cs.overflowX === "overlay") &&
          el.scrollWidth > el.clientWidth + 2;
        if (canY || canX) {
          return { el, canX, canY };
        }
        el = el.parentElement;
      }
      return { el: null, canX: true, canY: true };
    } catch (_) {
      return { el: null, canX: true, canY: true };
    }
  }

  #stopAutoScroll() {
    const state = this.#autoScroll;
    this.#autoScroll = null;
    if (state) {
      try {
        if (state.timerId !== null) {
          this.#getTimers().clearInterval(state.timerId);
        }
      } catch (_) {}
      try {
        this.contentWindow?.removeEventListener?.("mousemove", this.#autoScrollMoveListener, true);
      } catch (_) {}
      try {
        state.indicator?.remove?.();
      } catch (_) {}
    }
    try {
      const orphans = this.document?.querySelectorAll?.('[data-flownet-autoscroll="1"]');
      if (orphans) {
        for (const el of orphans) {
          try { el.remove(); } catch (_) {}
        }
      }
    } catch (_) {}
  }

  #startAutoScroll(event) {
    this.#stopAutoScroll();
    const win = this.contentWindow;
    const doc = this.document;
    if (!win || !doc?.documentElement) return;
    const target = this.#findScrollableTarget(event.target);

    const state = {
      originX: event.screenX || 0,
      originY: event.screenY || 0,
      curX: event.screenX || 0,
      curY: event.screenY || 0,
      lastTime: Date.now(),
      target,
      indicator: null,
      timerId: null,
    };
    this.#autoScroll = state;

    try {
      const indicator = doc.createElement("div");
      indicator.setAttribute("data-flownet-autoscroll", "1");
      indicator.style.cssText =
        `position:fixed;left:${(event.clientX || 0) - 15}px;top:${(event.clientY || 0) - 15}px;` +
        "width:30px;height:30px;border-radius:50%;pointer-events:none;z-index:2147483647;" +
        "background:rgba(20,22,34,0.88);border:1.5px solid rgba(255,255,255,0.65);" +
        "box-shadow:0 4px 14px rgba(0,0,0,0.45);display:flex;align-items:center;" +
        "justify-content:center;";
      const SVG_NS = "http://www.w3.org/2000/svg";
      const svg = doc.createElementNS(SVG_NS, "svg");
      svg.setAttribute("width", "16");
      svg.setAttribute("height", "16");
      svg.setAttribute("viewBox", "0 0 16 16");
      svg.setAttribute("fill", "none");
      const up = doc.createElementNS(SVG_NS, "path");
      up.setAttribute("d", "M8 2L10.5 5H5.5L8 2Z");
      up.setAttribute("fill", "white");
      up.setAttribute("opacity", "0.9");
      const dn = doc.createElementNS(SVG_NS, "path");
      dn.setAttribute("d", "M8 14L10.5 11H5.5L8 14Z");
      dn.setAttribute("fill", "white");
      dn.setAttribute("opacity", "0.9");
      const dot = doc.createElementNS(SVG_NS, "circle");
      dot.setAttribute("cx", "8");
      dot.setAttribute("cy", "8");
      dot.setAttribute("r", "1.6");
      dot.setAttribute("fill", "white");
      svg.appendChild(up);
      svg.appendChild(dn);
      svg.appendChild(dot);
      indicator.appendChild(svg);
      doc.documentElement.appendChild(indicator);
      state.indicator = indicator;
    } catch (_) {}

    try {
      win.addEventListener("mousemove", this.#autoScrollMoveListener, true);
    } catch (_) {}

    const tick = () => {
      if (this.#autoScroll !== state) return;
      const now = Date.now();
      const dt = Math.min(0.05, Math.max(0.004, (now - state.lastTime) / 1000));
      state.lastTime = now;
      const rawDx = state.curX - state.originX;
      const rawDy = state.curY - state.originY;
      const deadZone = 10;
      const computeSpeed = (d) => {
        const ad = Math.abs(d);
        if (ad <= deadZone) return 0;
        const n = ad - deadZone;
        return Math.sign(d) * Math.min(3600, n * 6.5 + (n * n) * 0.08);
      };
      const vx = state.target?.canX ? computeSpeed(rawDx) : 0;
      const vy = state.target?.canY ? computeSpeed(rawDy) : 0;
      if (vx !== 0 || vy !== 0) {
        const sx = vx * dt;
        const sy = vy * dt;
        try {
          if (state.target?.el) {
            state.target.el.scrollLeft += sx;
            state.target.el.scrollTop += sy;
          } else {
            win.scrollBy({ left: sx, top: sy, behavior: "instant" });
          }
        } catch (_) {}
      }
    };
    try {
      state.timerId = this.#getTimers().setInterval(tick, 16);
    } catch (_) {}
  }

  #onWheel(event) {
    if (this.#autoScroll) {
      this.#stopAutoScroll();
      return;
    }
    if (this.#mmbDown || (event.buttons & 4) !== 0) {
      event.preventDefault();
      event.stopPropagation();
      this.#lastCanvasZoomAt = Date.now();
      const firstScroll = Boolean(this.#mmbDown && !this.#mmbDown.scrolled);
      if (this.#mmbDown) {
        this.#mmbDown.scrolled = true;
      }
      this.sendAsyncMessage("Flownet:CanvasZoom", {
        deltaY: event.deltaY || 0,
        deltaMode: event.deltaMode || 0,
        screenX: event.screenX || 0,
        screenY: event.screenY || 0,
        firstScroll,
      });
    }
  }

  #onMouseUp(event) {
    if (event.button !== 1) return;
    const mmb = this.#mmbDown;
    this.#mmbDown = null;
    if (!mmb) return;
    const now = Date.now();
    // Never toggle autoscroll after MMB+scroll zoom (including cross-iframe scrolls),
    // long holds, or cursor movement/drags.
    if (mmb.scrolled) return;
    if (now - this.#lastCanvasZoomAt < 600) return;
    if (mmb.downAt && now - mmb.downAt > 450) return;
    const dist = Math.hypot(
      (event.screenX || 0) - mmb.screenX,
      (event.screenY || 0) - mmb.screenY
    );
    if (dist > 10) return;

    if (now - this.#lastAutoScrollToggleAt < 180) return;
    this.#lastAutoScrollToggleAt = now;

    if (mmb.wasAutoScrolling) {
      // Already dismissed on mousedown — don't immediately re-enable on the same click release
      return;
    }
    if (this.#autoScroll) {
      this.#stopAutoScroll();
    } else {
      event.preventDefault();
      event.stopPropagation();
      this.#startAutoScroll(event);
    }
  }

  #onMouseDown(event) {
    this.sendAsyncMessage("Flownet:DismissContextMenu", {});
    this.sendAsyncMessage("Flownet:FrameFocused", {});

    // Dismiss active autoscroll on any mouse press (remember if MMB so release won't re-toggle it on)
    const wasAutoScrolling = Boolean(this.#autoScroll);
    if (wasAutoScrolling) {
      this.#stopAutoScroll();
      if (event.button === 1) {
        event.preventDefault();
        event.stopPropagation();
        this.#mmbDown = {
          screenX: event.screenX || 0,
          screenY: event.screenY || 0,
          downAt: Date.now(),
          scrolled: false,
          wasAutoScrolling: true,
        };
        return;
      }
    }

    // Dismiss autofill popup if clicking outside both popup and its anchor input
    if (this.#autofillHost) {
      const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
      if (!path.includes(this.#autofillHost) && !path.includes(this.#autofillAnchor)) {
        this.#removeAutofillPopup();
      }
    }

    // Mouse buttons 4 & 5 (back / forward) dispatch to chrome for remappable binding handling
    if (event.button === 3 || event.button === 4) {
      event.preventDefault();
      event.stopPropagation();
      this.sendAsyncMessage("Flownet:MouseButton", {
        button: event.button,
        ctrlKey: Boolean(event.ctrlKey),
        shiftKey: Boolean(event.shiftKey),
        altKey: Boolean(event.altKey),
        metaKey: Boolean(event.metaKey),
      });
      return;
    }

    // Middle-click on a link: open in new branched frame immediately;
    // otherwise capture MMB press so release toggles autoscroll (with debounce)
    // and holding MMB + scrolling zooms the canvas.
    if (event.button === 1) {
      const href = this.#findLinkHref(event);
      if (href) {
        event.preventDefault();
        event.stopPropagation();
        this.#mmbDown = null;
        this.#emitSpawnChild(href);
        return;
      }
      event.preventDefault();
      this.#mmbDown = {
        screenX: event.screenX || 0,
        screenY: event.screenY || 0,
        downAt: Date.now(),
        scrolled: false,
        wasAutoScrolling: false,
      };
      return;
    }

    if (event.button === 2) {
      this.#rockerTriggered = false;
      if (event.ctrlKey && !event.altKey && !event.metaKey) {
        // Ctrl + 2-finger tap / Ctrl + Right-click -> zoom into frame or zoom out full
        this.#rockerTriggered = true;
        this.#lastCtrlZoomAt = Date.now();
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:DoubleRightClick", {});
      }
    } else if (event.button === 0 && (event.buttons & 2) !== 0) {
      this.#rockerTriggered = true;
      event.preventDefault();
      event.stopPropagation();
      try {
        this.contentWindow?.getSelection?.()?.removeAllRanges?.();
      } catch (_) {}
      this.sendAsyncMessage("Flownet:DoubleRightClick", {});
    }
  }

  #onContextMenu(event) {
    event.preventDefault();
    event.stopPropagation();
    if (this.#rockerTriggered) {
      this.#rockerTriggered = false;
      return;
    }
    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      const now = Date.now();
      if (now - this.#lastCtrlZoomAt > 350) {
        this.#lastCtrlZoomAt = now;
        this.sendAsyncMessage("Flownet:DoubleRightClick", {});
      }
      return;
    }
    const sel = String(this.contentWindow?.getSelection?.() || "").trim();
    const linkUrl = this.#findLinkHref(event) || "";
    const targetEl = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
    const anchorEl = linkUrl ? targetEl?.closest?.("a[href]") : null;
    const linkText = anchorEl
      ? (anchorEl.innerText || anchorEl.textContent || anchorEl.title || "").trim().slice(0, 200)
      : "";
    const imgEl = targetEl?.closest?.("img[src]");
    const imageUrl = imgEl?.src && /^(http|https|data):/i.test(imgEl.src) ? imgEl.src : "";
    const tag = (targetEl?.tagName || "").toUpperCase();
    const isEditable =
      tag === "INPUT" || tag === "TEXTAREA" || Boolean(targetEl?.isContentEditable);
    const inFrame = Boolean(this.contentWindow && this.contentWindow !== this.contentWindow.top);
    const frameUrl = inFrame ? this.contentWindow?.location?.href || "" : "";
    const pageUrl = this.contentWindow?.top?.location?.href || this.contentWindow?.location?.href || "";
    let docLang = (this.document?.documentElement?.lang || "").trim();
    if (!docLang || docLang.toLowerCase().startsWith("en")) {
      try {
        const sample = (this.document?.body?.innerText || "").slice(0, 4000);
        const jp = (sample.match(/[\u3040-\u30ff]/g) || []).length;
        const ko = (sample.match(/[\uac00-\ud7af]/g) || []).length;
        const cjk = (sample.match(/[\u4e00-\u9fff]/g) || []).length;
        const cyr = (sample.match(/[\u0400-\u04ff]/g) || []).length;
        const ar = (sample.match(/[\u0600-\u06ff]/g) || []).length;
        if (jp >= 25) docLang = "ja";
        else if (ko >= 25) docLang = "ko";
        else if (cjk >= 30) docLang = "zh-Hans";
        else if (cyr >= 40) docLang = "ru";
        else if (ar >= 40) docLang = "ar";
      } catch (_) {}
    }
    this.sendAsyncMessage("Flownet:ContextMenu", {
      screenX: event.screenX || 0,
      screenY: event.screenY || 0,
      linkUrl,
      linkText,
      imageUrl,
      selectionText: sel,
      isEditable,
      inFrame,
      frameUrl,
      pageUrl,
      docLang,
    });
  }

  #onKeyDown(event) {
    if (event.key === "Escape" && this.#autoScroll) {
      event.preventDefault();
      event.stopPropagation();
      this.#stopAutoScroll();
      return;
    }
    if (event.key === "Escape" && this.#autofillHost) {
      this.#removeAutofillPopup();
    }

    // Enter inside a password input: capture login on SPA forms
    if (event.key === "Enter" && event.target?.tagName?.toUpperCase() === "INPUT") {
      if ((event.target.type || "").toLowerCase() === "password" && event.target.value) {
        this.#tryCaptureCredentials(event.target.form || this.document);
      }
    }

    const tag = (event.target?.tagName || "").toUpperCase();
    const isEditable =
      tag === "INPUT" ||
      tag === "TEXTAREA" ||
      tag === "SELECT" ||
      event.target?.isContentEditable;

    if (event.key === "F20") {
      event.preventDefault();
      event.stopPropagation();
      this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "four-finger-tap" });
      return;
    }

    if (event.key === "F12") {
      event.preventDefault();
      event.stopPropagation();
      this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "f12" });
      return;
    }

    if (event.ctrlKey && !event.altKey && !event.metaKey) {
      const k = event.key.toLowerCase();
      if (
        !isEditable &&
        (k === "arrowleft" ||
          k === "arrowright" ||
          k === "arrowup" ||
          k === "arrowdown")
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: `ctrl-${k}` });
        return;
      }
      if (k === "f" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "ctrl-f" });
        return;
      }
      if (event.shiftKey && (event.code === "Space" || event.key === " " || event.key === "Spacebar")) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "ctrl-shift-space" });
        return;
      }
      if (!isEditable && k === "z" && !event.shiftKey) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "ctrl-z" });
        return;
      }
      if (!isEditable && ((k === "y" && !event.shiftKey) || (k === "z" && event.shiftKey))) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "ctrl-y" });
        return;
      }
    }

    if (
      event.altKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.metaKey &&
      !isEditable &&
      event.key.toLowerCase() === "f"
    ) {
      event.preventDefault();
      event.stopPropagation();
      this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "alt-f" });
      return;
    }

    if (
      (event.key === "`" || event.code === "Backquote") &&
      !event.ctrlKey &&
      !event.altKey &&
      !event.metaKey &&
      !event.shiftKey &&
      !isEditable
    ) {
      this.#backtickHeld = true;
      event.preventDefault();
      event.stopPropagation();
      return;
    }

    if (this.#backtickHeld && !event.ctrlKey && !event.altKey && !event.metaKey && !isEditable) {
      const k = event.key.toLowerCase();
      if (event.code === "Space" || event.key === " " || event.key === "Spacebar") {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "backtick-space" });
        return;
      }
      if (k === "m") {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "backtick-m" });
        return;
      }
      if (k === "p") {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "backtick-p" });
        return;
      }
      if (k === "t") {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "backtick-t" });
        return;
      }
      if (
        k === "arrowleft" ||
        k === "arrowright" ||
        k === "arrowup" ||
        k === "arrowdown"
      ) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: `backtick-${k}` });
        return;
      }
    }

    if (event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey) {
      const k = event.key.toLowerCase();
      if (k === "z" && !isEditable) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:Shortcut", { shortcut: "alt-z" });
        return;
      }
    }
  }

  #onTouchStart(event) {
    const count = event.touches ? event.touches.length : 0;
    const now = Date.now();
    if (!this.#touchGesture || now - this.#touchGesture.startTime > 600) {
      this.#touchGesture = {
        startTime: now,
        maxCount: count,
        moved: false,
        starts: new Map(),
      };
    }
    this.#touchGesture.maxCount = Math.max(this.#touchGesture.maxCount, count);
    for (const t of Array.from(event.touches || [])) {
      if (!this.#touchGesture.starts.has(t.identifier)) {
        this.#touchGesture.starts.set(t.identifier, { x: t.screenX, y: t.screenY });
      }
    }
  }

  #onTouchMove(event) {
    if (!this.#touchGesture) return;
    for (const t of Array.from(event.touches || [])) {
      const origin = this.#touchGesture.starts.get(t.identifier);
      if (origin && Math.hypot(t.screenX - origin.x, t.screenY - origin.y) > 32) {
        this.#touchGesture.moved = true;
        break;
      }
    }
  }

  #onTouchEnd(event) {
    if (!this.#touchGesture) return;
    const remaining = event.touches ? event.touches.length : 0;
    if (remaining === 0) {
      const g = this.#touchGesture;
      this.#touchGesture = null;
      if (g.maxCount === 4 && !g.moved && Date.now() - g.startTime <= 450) {
        event.preventDefault();
        event.stopPropagation();
        this.sendAsyncMessage("Flownet:DoubleRightClick", {});
      }
    }
  }

  #onDragStart(event) {
    try {
      const path = typeof event.composedPath === "function" ? event.composedPath() : [event.target];
      let img = null;
      for (const node of path) {
        if (node && node.nodeType === 1 && node.tagName && node.tagName.toUpperCase() === "IMG") {
          img = node;
          break;
        }
      }
      if (!img) {
        const el = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
        img = el?.closest?.("img[src]") || el?.querySelector?.("img[src]") || null;
      }
      const src = img?.currentSrc || img?.src || "";
      if (src && /^(http|https|data|blob):/i.test(src)) {
        this.sendAsyncMessage("Flownet:ImageDragStart", {
          imageUrl: src,
          alt: (img?.alt || img?.title || "").trim(),
        });
        return;
      }
      // Hyperlink dragged out of a webpage onto the canvas
      const href = this.#findLinkHref(event);
      if (href && /^https?:/i.test(href)) {
        const el = event.target?.nodeType === 1 ? event.target : event.target?.parentElement;
        const anchor = el?.closest?.("a[href]");
        const label = (anchor?.textContent || anchor?.title || "").trim().slice(0, 80);
        this.sendAsyncMessage("Flownet:LinkDragStart", { url: href, title: label });
      }
    } catch (_) {}
  }

  // ============================================================
  // Email & Password Autofill + Smart Save Login Detection
  // ============================================================
  #isEmailOrUserInput(el) {
    if (!el || el.tagName?.toUpperCase() !== "INPUT") return false;
    const type = (el.type || "text").toLowerCase();
    if (type === "email") return true;
    if (type !== "text" && type !== "tel") return false;
    const hint = [
      el.autocomplete || "",
      el.name || "",
      el.id || "",
      el.placeholder || "",
      el.getAttribute?.("aria-label") || "",
    ]
      .join(" ")
      .toLowerCase();
    return /\b(email|e-mail|user|username|login|signin|account|identifier|handle)\b|email|user|login/.test(
      hint
    );
  }

  #isPasswordInput(el) {
    if (!el || el.tagName?.toUpperCase() !== "INPUT") return false;
    return (el.type || "").toLowerCase() === "password";
  }

  #isCredentialInput(el) {
    if (!el || el.disabled || el.readOnly) return false;
    return this.#isPasswordInput(el) || this.#isEmailOrUserInput(el);
  }

  #isVisibleInput(el) {
    if (!el) return false;
    try {
      const r = el.getBoundingClientRect();
      return r.width > 10 && r.height > 10;
    } catch {
      return false;
    }
  }

  #onInput(event) {
    try {
      const el = event.target;
      if (!el || el.tagName?.toUpperCase() !== "INPUT") return;
      if (this.#isEmailOrUserInput(el) && el.value && el.value.trim().length >= 3) {
        try {
          this.contentWindow?.sessionStorage?.setItem(
            "__flownet_last_user__",
            el.value.trim()
          );
        } catch (_) {}
      }
    } catch (_) {}
  }

  #onClick(event) {
    const target = event.target;
    if (this.#isCredentialInput(target)) {
      this.#onFocusOrClickInput(event);
      return;
    }
    // Detect SPA login button clicks (when form submit doesn't fire)
    try {
      const btn = target?.closest?.('button, input[type="submit"], [role="button"]');
      if (btn) {
        const text = (btn.textContent || btn.value || btn.getAttribute?.("aria-label") || "").toLowerCase();
        const isSubmitBtn =
          (btn.type || "").toLowerCase() === "submit" ||
          /sign\s*in|log\s*in|continue|next|submit|unlock/.test(text);
        if (isSubmitBtn) {
          this.#tryCaptureCredentials(btn.form || this.document);
        }
      }
    } catch (_) {}
  }

  async #onFocusOrClickInput(event) {
    try {
      const target = event.target;
      if (!this.#isCredentialInput(target)) return;
      const host = this.contentWindow?.location?.hostname || "";
      if (!host) return;
      const creds = await this.sendQuery("Flownet:RequestCredentials", { host });
      if (!Array.isArray(creds) || creds.length === 0) {
        this.#removeAutofillPopup();
        return;
      }
      this.#showAutofillPopup(target, creds);
    } catch (_) {}
  }

  #removeAutofillPopup() {
    try {
      this.#autofillHost?.remove();
    } catch (_) {}
    this.#autofillHost = null;
    this.#autofillAnchor = null;
  }

  #showAutofillPopup(anchorEl, creds) {
    const doc = this.document;
    if (!doc || !doc.documentElement) return;
    this.#removeAutofillPopup();

    const rect = anchorEl.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const hostEl = doc.createElement("div");
    hostEl.id = "__flownet_autofill_host__";
    const left = Math.max(8, Math.round(rect.left));
    const top = Math.round(rect.bottom + 4);
    const width = Math.max(240, Math.min(360, Math.round(rect.width)));

    hostEl.style.cssText = `
      position: fixed !important;
      left: ${left}px !important;
      top: ${top}px !important;
      width: ${width}px !important;
      z-index: 2147483647 !important;
      pointer-events: auto !important;
    `;

    const shadow = hostEl.attachShadow({ mode: "closed" });
    const style = doc.createElement("style");
    style.textContent = `
      .fn-af-card {
        background: rgba(18, 20, 30, 0.98);
        border: 1px solid rgba(129, 140, 248, 0.45);
        border-radius: 10px;
        padding: 5px;
        box-shadow: 0 14px 36px rgba(0, 0, 0, 0.65);
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
        color: #f3f4f6;
      }
      .fn-af-hdr {
        font-size: 10.5px;
        font-weight: 600;
        text-transform: uppercase;
        letter-spacing: 0.06em;
        color: #9ca3af;
        padding: 4px 8px 5px;
      }
      .fn-af-row {
        display: flex;
        flex-direction: column;
        gap: 2px;
        width: 100%;
        text-align: left;
        border: none;
        border-radius: 7px;
        background: transparent;
        color: #f3f4f6;
        padding: 7px 9px;
        cursor: pointer;
      }
      .fn-af-row:hover {
        background: rgba(129, 140, 248, 0.22);
      }
      .fn-af-user {
        font-size: 13px;
        font-weight: 600;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .fn-af-host {
        font-size: 11px;
        color: #9ca3af;
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
    `;

    const card = doc.createElement("div");
    card.className = "fn-af-card";

    const hdr = doc.createElement("div");
    hdr.className = "fn-af-hdr";
    hdr.textContent = "Flownet Autofill";
    card.appendChild(hdr);

    for (const c of creds) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "fn-af-row";

      const u = doc.createElement("div");
      u.className = "fn-af-user";
      u.textContent = c.username || c.name || c.host;

      const h = doc.createElement("div");
      h.className = "fn-af-host";
      h.textContent = `${c.host} · ••••••••`;

      btn.append(u, h);
      btn.addEventListener("mousedown", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        this.#fillCredentials(c.username || "", c.password || "", anchorEl);
        this.#removeAutofillPopup();
      });
      card.appendChild(btn);
    }

    shadow.append(style, card);
    doc.documentElement.appendChild(hostEl);
    this.#autofillHost = hostEl;
    this.#autofillAnchor = anchorEl;
  }

  #setNativeInputValue(el, value) {
    try {
      const proto = this.contentWindow?.HTMLInputElement?.prototype;
      const setter = proto
        ? Object.getOwnPropertyDescriptor(proto, "value")?.set
        : null;
      if (setter) {
        setter.call(el, value);
      } else {
        el.value = value;
      }
      el.dispatchEvent(new this.contentWindow.Event("input", { bubbles: true }));
      el.dispatchEvent(new this.contentWindow.Event("change", { bubbles: true }));
    } catch (_) {
      try {
        el.value = value;
      } catch (__) {}
    }
  }

  #onSubmit(event) {
    this.#tryCaptureCredentials(event.target || this.document);
  }

  #tryCaptureCredentials(scope) {
    try {
      const root = scope && scope.querySelectorAll ? scope : this.document;
      if (!root) return;
      const pwInputs = Array.from(root.querySelectorAll('input[type="password"]'));
      const pwInput = pwInputs.find((i) => i.value && i.value.length > 0);
      if (!pwInput) return;

      const allInputs = Array.from(root.querySelectorAll("input"));
      let userInput =
        allInputs.find((i) => this.#isEmailOrUserInput(i) && i.value && i.value.trim()) ||
        allInputs.find(
          (i) =>
            (i.type === "text" || i.type === "email") &&
            i !== pwInput &&
            this.#isVisibleInput(i) &&
            i.value &&
            i.value.trim()
        );

      let username = (userInput?.value || "").trim();
      if (!username) {
        try {
          username = (
            this.contentWindow?.sessionStorage?.getItem("__flownet_last_user__") || ""
          ).trim();
        } catch (_) {}
      }

      const password = pwInput.value;
      const url = this.contentWindow?.location?.href || "";
      const host = this.contentWindow?.location?.hostname || "";
      if (!password || !host) return;

      const key = `${host}|${username}|${password}`;
      const now = Date.now();
      if (key === this.#lastDetectedKey && now - this.#lastDetectedAt < 2000) return;
      this.#lastDetectedKey = key;
      this.#lastDetectedAt = now;

      this.sendAsyncMessage("Flownet:CredentialDetected", {
        url,
        host,
        username,
        password,
      });
    } catch (_) {}
  }

  #fillCredentials(username, password, anchorEl) {
    try {
      const root = anchorEl?.form || this.document;
      if (!root) return;

      const allInputs = Array.from(root.querySelectorAll("input")).filter((i) =>
        this.#isVisibleInput(i)
      );
      const pwInput =
        (this.#isPasswordInput(anchorEl) ? anchorEl : null) ||
        allInputs.find((i) => this.#isPasswordInput(i));
      const userInput =
        (this.#isEmailOrUserInput(anchorEl) ? anchorEl : null) ||
        allInputs.find((i) => this.#isEmailOrUserInput(i)) ||
        allInputs.find((i) => (i.type === "text" || i.type === "email") && i !== pwInput);

      if (userInput && username) {
        this.#setNativeInputValue(userInput, username);
      }
      if (pwInput && password) {
        this.#setNativeInputValue(pwInput, password);
      }
    } catch (_) {}
  }

  #applyDarkMode(enabled, css) {
    try {
      const doc = this.document;
      if (!doc) return;
      const existing = doc.getElementById("__flownet_dark_mode__");
      if (!enabled) {
        existing?.remove();
        return;
      }
      const style = existing || doc.createElement("style");
      style.id = "__flownet_dark_mode__";
      style.textContent = css;
      if (!existing) {
        (doc.head || doc.documentElement).appendChild(style);
      }
    } catch (_) {}
  }

  // ============================================================
  // Built-in Music Widget Bridge (YouTube Music & Spotify Web Player)
  // ============================================================
  #parseClockSeconds(text) {
    if (!text) return 0;
    const parts = String(text)
      .trim()
      .split(":")
      .map((p) => Number(p.trim()));
    if (parts.some((n) => !Number.isFinite(n) || n < 0)) return 0;
    if (parts.length === 2) return parts[0] * 60 + parts[1];
    if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
    return 0;
  }

  #pickLargestArtwork(ms) {
    try {
      const list = ms?.metadata?.artwork;
      if (!list || !list.length) return "";
      let bestSrc = "";
      let bestArea = -1;
      for (const item of list) {
        if (!item?.src) continue;
        let area = 0;
        const m = String(item.sizes || "").match(/(\d+)\s*x\s*(\d+)/i);
        if (m) area = Number(m[1]) * Number(m[2]);
        if (area >= bestArea) {
          bestArea = area;
          bestSrc = item.src;
        }
      }
      return bestSrc;
    } catch (_) {
      return "";
    }
  }

  #ensureMusicVolumeLock() {
    if (this.#musicVolLockInstalled) return;
    const win = this.contentWindow;
    if (!win) return;
    this.#musicVolLockInstalled = true;
    try {
      for (const evt of ["volumechange", "play", "playing", "loadedmetadata"]) {
        win.addEventListener(evt, this.#musicVolGuardListener, true);
      }
    } catch (_) {}
  }

  #enforceMusicVolume(commit = false) {
    if (this.#enforcingMusicVolume || this.#musicTargetVolume === null) return;
    const win = this.contentWindow;
    const doc = this.document;
    if (!win || !doc) return;
    const host = (win.location?.hostname || "").toLowerCase();
    const vol = Math.max(0, Math.min(1, Number(this.#musicTargetVolume)));
    const isMuted = Boolean(this.#musicTargetMuted);

    this.#enforcingMusicVolume = true;
    try {
      const mediaEls = doc.querySelectorAll("video, audio");
      for (const el of mediaEls) {
        try {
          if (Math.abs((Number(el.volume) || 0) - vol) > 0.01) {
            el.volume = vol;
          }
          if (Boolean(el.muted) !== isMuted) {
            el.muted = isMuted;
          }
        } catch (_) {}
      }

      if (commit && host.includes("music.youtube.com")) {
        try {
          const player = doc.querySelector("#movie_player");
          const rawPlayer = player?.wrappedJSObject || player;
          if (rawPlayer) {
            const targetPct = Math.round(vol * 100);
            const curVol =
              typeof rawPlayer.getVolume === "function" ? Number(rawPlayer.getVolume()) : -1;
            if (curVol < 0 || Math.abs(curVol - targetPct) > 1) {
              rawPlayer.setVolume?.(targetPct);
            }
            if (typeof rawPlayer.isMuted === "function") {
              if (Boolean(rawPlayer.isMuted()) !== isMuted) {
                if (isMuted) rawPlayer.mute?.();
                else rawPlayer.unMute?.();
              }
            }
          }
        } catch (_) {}
      } else if (host.includes("open.spotify.com")) {
        const muteBtn = doc.querySelector('[data-testid="volume-bar-toggle-mute-button"]');
        if (muteBtn) {
          const label = (muteBtn.getAttribute("aria-label") || "").toLowerCase();
          const currentlyMuted = label.includes("unmute");
          if (currentlyMuted !== isMuted) {
            muteBtn.click();
          }
        }
        if (commit && !isMuted) {
          const bar =
            doc.querySelector('[data-testid="volume-bar"] [data-testid="progress-bar"]') ||
            doc.querySelector('[data-testid="volume-bar"]');
          if (bar) {
            const rect = bar.getBoundingClientRect();
            if (rect.width > 0) {
              const clientX = rect.left + rect.width * vol;
              const clientY = rect.top + rect.height / 2;
              const opts = { bubbles: true, cancelable: true, clientX, clientY, button: 0 };
              for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup", "click"]) {
                const EvCtor = type.startsWith("pointer")
                  ? win.PointerEvent || win.MouseEvent
                  : win.MouseEvent;
                bar.dispatchEvent(new EvCtor(type, opts));
              }
            }
          }
        }
      }
    } finally {
      this.#enforcingMusicVolume = false;
    }
  }

  #getMusicState() {
    try {
      const win = this.contentWindow;
      const doc = this.document;
      if (!win || !doc) return null;
      if (this.#musicTargetVolume !== null) {
        this.#enforceMusicVolume(false);
      }
      const host = (win.location?.hostname || "").toLowerCase();
      const ms = win.navigator?.mediaSession;
      const msTitle = (ms?.metadata?.title || "").trim();
      const msArtist = (ms?.metadata?.artist || "").trim();
      const msAlbum = (ms?.metadata?.album || "").trim();
      const msArtwork = this.#pickLargestArtwork(ms);

      let title = msTitle;
      let artist = msArtist;
      let artwork = msArtwork;
      let isPlaying = ms?.playbackState === "playing";
      let currentTime = 0;
      let duration = 0;

      if (host.includes("music.youtube.com")) {
        const video = doc.querySelector("video");
        if (!title) {
          title =
            doc.querySelector("ytmusic-player-bar .title.ytmusic-player-bar")?.textContent?.trim() ||
            "";
        }
        if (!artist) {
          artist =
            doc.querySelector("ytmusic-player-bar .byline.ytmusic-player-bar")?.textContent?.trim() ||
            "";
        }
        if (!artwork) {
          artwork = doc.querySelector("ytmusic-player-bar img.image")?.src || "";
        }
        if (video) {
          if (Number.isFinite(video.currentTime)) currentTime = video.currentTime;
          if (Number.isFinite(video.duration)) duration = video.duration;
          isPlaying = !video.paused && !video.ended && video.readyState > 0;
        }
      } else if (host.includes("open.spotify.com")) {
        if (!title) {
          title =
            doc
              .querySelector('[data-testid="context-item-link"], [data-testid="nowplaying-track-link"]')
              ?.textContent?.trim() || "";
        }
        if (!artist) {
          artist =
            doc
              .querySelector(
                '[data-testid="context-item-info-subtitles"], [data-testid="context-item-info-artist"]'
              )
              ?.textContent?.trim() || "";
        }
        if (!artwork) {
          artwork = doc.querySelector('[data-testid="cover-art-image"]')?.src || "";
        }
        const playBtn = doc.querySelector('[data-testid="control-button-playpause"]');
        const playLabel = (playBtn?.getAttribute?.("aria-label") || "").toLowerCase();
        isPlaying = ms?.playbackState === "playing" || playLabel.includes("pause");

        const posText =
          doc.querySelector('[data-testid="playback-position"]')?.textContent?.trim() || "";
        const durText =
          doc.querySelector('[data-testid="playback-duration"]')?.textContent?.trim() || "";
        currentTime = this.#parseClockSeconds(posText);
        duration = this.#parseClockSeconds(durText);
        if (duration <= 0) {
          const rangeInput = doc.querySelector('[data-testid="playback-progressbar"] input');
          if (rangeInput) {
            const vNow = Number(rangeInput.getAttribute("aria-valuenow") || rangeInput.value || 0);
            const vMax = Number(rangeInput.getAttribute("aria-valuemax") || rangeInput.max || 0);
            if (Number.isFinite(vNow) && Number.isFinite(vMax) && vMax > 0) {
              // Spotify range inputs can be in ms or seconds
              const scale = vMax > 36000 ? 1000 : 1;
              currentTime = vNow / scale;
              duration = vMax / scale;
            }
          }
        }
      }

      let resumeUrl = win.location?.href || "";
      if (host.includes("music.youtube.com")) {
        try {
          const p = doc.querySelector("#movie_player");
          const rawPlayer = p?.wrappedJSObject || p || null;
          let videoId = "";
          let listId = "";
          try {
            videoId = String(rawPlayer?.getVideoData?.()?.video_id || "").trim();
          } catch (_) {}
          if (!videoId) {
            try {
              const vUrl = String(rawPlayer?.getVideoUrl?.() || "");
              const m = vUrl.match(/[?&]v=([^&]+)/);
              if (m) videoId = decodeURIComponent(m[1]);
            } catch (_) {}
          }
          if (!videoId) {
            const m = String(win.location?.search || "").match(/[?&]v=([^&]+)/);
            if (m) videoId = decodeURIComponent(m[1]);
          }
          try {
            listId = String(rawPlayer?.getPlaylistId?.() || "").trim();
          } catch (_) {}
          if (!listId) {
            const m = String(win.location?.search || "").match(/[?&]list=([^&]+)/);
            if (m) listId = decodeURIComponent(m[1]);
          }
          if (videoId) {
            resumeUrl =
              "https://music.youtube.com/watch?v=" +
              encodeURIComponent(videoId) +
              (listId ? "&list=" + encodeURIComponent(listId) : "");
          }
        } catch (_) {}
      } else if (host.includes("open.spotify.com")) {
        try {
          const link =
            doc.querySelector('[data-testid="context-link"]')?.href ||
            doc.querySelector('[data-testid="context-item-link"]')?.href ||
            "";
          if (link && link.startsWith("https://open.spotify.com/")) {
            resumeUrl = link;
          }
        } catch (_) {}
      }

      return {
        url: resumeUrl,
        title,
        artist,
        album: msAlbum,
        artwork,
        isPlaying: Boolean(isPlaying),
        currentTime: Number.isFinite(currentTime) ? currentTime : 0,
        duration: Number.isFinite(duration) ? duration : 0,
        hasTrack: Boolean(title || duration > 0),
      };
    } catch (_) {
      return null;
    }
  }

  #handleMusicControl(data) {
    try {
      const win = this.contentWindow;
      const doc = this.document;
      if (!win || !doc) return;
      const host = (win.location?.hostname || "").toLowerCase();
      const command = data?.command || "";
      const ratio = Math.max(0, Math.min(1, Number(data?.ratio) || 0));

      if (command === "volume") {
        const vol = Math.max(
          0,
          Math.min(1, Number.isFinite(Number(data?.volume)) ? Number(data.volume) : 1)
        );
        const isMuted = Boolean(data?.muted);
        this.#musicTargetVolume = vol;
        this.#musicTargetMuted = isMuted;
        this.#ensureMusicVolumeLock();
        this.#enforceMusicVolume(Boolean(data?.commit));
        return;
      }

      if (host.includes("music.youtube.com")) {
        const video = doc.querySelector("video");
        const rawPlayer = (() => {
          try {
            const p = doc.querySelector("#movie_player");
            return p?.wrappedJSObject || p || null;
          } catch (_) {
            return null;
          }
        })();
        if (command === "pause") {
          for (const el of doc.querySelectorAll("video, audio")) {
            try {
              if (!el.paused) el.pause();
            } catch (_) {}
          }
          try {
            rawPlayer?.pauseVideo?.();
          } catch (_) {}
        } else if (command === "toggle") {
          const isCurrentlyPlaying = Boolean(video && !video.paused && !video.ended && video.readyState > 0);
          if (isCurrentlyPlaying) {
            const btn = doc.querySelector("ytmusic-player-bar #play-pause-button");
            if (btn) btn.click();
            try {
              if (!video.paused) video.pause();
            } catch (_) {}
          } else {
            const barBtn = doc.querySelector("ytmusic-player-bar #play-pause-button");
            if (barBtn && !barBtn.hasAttribute("disabled")) {
              barBtn.click();
            }
            // Fallback for cold startup where player-bar button needs direct playVideo() / video.play()
            if (rawPlayer && typeof rawPlayer.playVideo === "function") {
              try {
                rawPlayer.playVideo();
              } catch (_) {}
            }
            if (video) {
              try {
                if (video.paused) void video.play();
              } catch (_) {}
            }
            // If still no active queue (e.g. reopened onto a playlist/album page), click primary Play button
            win.setTimeout(() => {
              try {
                const v2 = doc.querySelector("video");
                if (!v2 || v2.paused || v2.readyState === 0) {
                  const pagePlay =
                    doc.querySelector('ytmusic-responsive-header-renderer button[aria-label*="Play" i]') ||
                    doc.querySelector("ytmusic-detail-header-renderer #play-button button") ||
                    doc.querySelector("ytmusic-play-button-renderer#play-button button") ||
                    doc.querySelector("ytmusic-play-button-renderer#play-button");
                  if (pagePlay) {
                    pagePlay.click();
                  } else if (v2 && v2.paused) {
                    void v2.play();
                  }
                }
              } catch (_) {}
            }, 180);
          }
        } else if (command === "next") {
          doc.querySelector("ytmusic-player-bar .next-button")?.click();
        } else if (command === "prev") {
          doc.querySelector("ytmusic-player-bar .previous-button")?.click();
        } else if (command === "seek") {
          if (video && Number.isFinite(video.duration) && video.duration > 0) {
            video.currentTime = Math.max(0, Math.min(video.duration, ratio * video.duration));
          }
        }
      } else if (host.includes("open.spotify.com")) {
        if (command === "pause") {
          const btn = doc.querySelector('[data-testid="control-button-playpause"]');
          const label = (btn?.getAttribute?.("aria-label") || "").toLowerCase();
          if (btn && label.includes("pause")) btn.click();
        } else if (command === "toggle") {
          const barBtn = doc.querySelector('[data-testid="control-button-playpause"]');
          const isBarDisabled =
            !barBtn || barBtn.disabled || barBtn.getAttribute?.("aria-disabled") === "true";
          if (!isBarDisabled) {
            barBtn.click();
          } else {
            const pagePlay =
              doc.querySelector('[data-testid="action-bar-row"] [data-testid="play-button"]') ||
              doc.querySelector('[data-testid="play-button"]');
            pagePlay?.click();
          }
        } else if (command === "next") {
          doc.querySelector('[data-testid="control-button-skip-forward"]')?.click();
        } else if (command === "prev") {
          doc.querySelector('[data-testid="control-button-skip-back"]')?.click();
        } else if (command === "seek") {
          const bar =
            doc.querySelector('[data-testid="progress-bar"]') ||
            doc.querySelector('[data-testid="playback-progressbar"]');
          if (bar) {
            const rect = bar.getBoundingClientRect();
            const clientX = rect.left + rect.width * ratio;
            const clientY = rect.top + rect.height / 2;
            const opts = { bubbles: true, cancelable: true, clientX, clientY, button: 0 };
            for (const type of ["pointerdown", "mousedown", "mouseup", "pointerup", "click"]) {
              const EvCtor = type.startsWith("pointer")
                ? win.PointerEvent || win.MouseEvent
                : win.MouseEvent;
              bar.dispatchEvent(new EvCtor(type, opts));
            }
          }
        }
      }
    } catch (_) {}
  }
}
