/* Flownet Spatial Canvas Browser — Stream Deck+ Controller (SDK v2) */
(function () {
  'use strict';

  const FLOWNET_BASE = 'http://127.0.0.1:47821';
  const POLL_INTERVAL_MS = 650;
  const TRACK_DEBOUNCE_MS = 140;

  let ws = null;
  let lastState = null;
  let pollTimer = null;
  let pollInFlight = false;
  let lastTrackSkipAt = 0;
  let stateEpoch = 0;
  let lastActionAt = 0;

  /** Map of context -> { action, context } for all currently visible dials */
  const visibleActions = new Map();
  /** Cache last icon sent per context so album art data URLs are only sent when changed */
  const lastIconByContext = new Map();

  function truncate(str, maxLen) {
    const s = String(str || '').trim();
    if (s.length <= maxLen) return s;
    return s.slice(0, maxLen - 1).trimEnd() + '…';
  }

  function formatClock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
    const total = Math.floor(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  }

  function sendSD(msg) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(msg));
    }
  }

  function setFeedback(context, payload) {
    sendSD({
      event: 'setFeedback',
      context,
      payload,
    });
  }

  function setTitle(context, title) {
    sendSD({
      event: 'setTitle',
      context,
      payload: { title, target: 0 },
    });
  }

  function setImage(context, image) {
    sendSD({
      event: 'setImage',
      context,
      payload: { image, target: 0 },
    });
  }

  function renderKeypadContext(entry) {
    const { action, context } = entry;
    const st = lastState;
    const online = Boolean(st && st.connected);

    // Keep all Keypad buttons icon-only (no text overlay)
    setTitle(context, '');

    if (action === 'com.flownet.controller.btn-music-play-pause') {
      const playing = online && Boolean(st.music && st.music.playing);
      const key = playing ? 'pause' : 'play';
      if (lastIconByContext.get(context) !== key) {
        setImage(context, playing ? 'assets/pause.svg' : 'assets/play.svg');
        lastIconByContext.set(context, key);
      }
      return;
    }

    if (action === 'com.flownet.controller.btn-music-mute') {
      const muted = online && Boolean(st.music && st.music.muted);
      const key = muted ? 'muted' : 'volume';
      if (lastIconByContext.get(context) !== key) {
        setImage(context, muted ? 'assets/muted.svg' : 'assets/volume.svg');
        lastIconByContext.set(context, key);
      }
      return;
    }

    if (action === 'com.flownet.controller.btn-music-artwork') {
      const m = online && st.music;
      const art = (m && m.artworkDataUrl) || '';
      const targetImg = art || 'assets/flownet-logo.png';
      if (lastIconByContext.get(context) !== targetImg) {
        setImage(context, targetImg);
        lastIconByContext.set(context, targetImg);
      }
    }
  }

  function renderContext(entry) {
    const { action, context } = entry;
    if (action && action.startsWith('com.flownet.controller.btn-')) {
      renderKeypadContext(entry);
      return;
    }
    const st = lastState;
    const online = Boolean(st && st.connected);

    if (action === 'com.flownet.controller.canvas') {
      if (!online) {
        setFeedback(context, {
          title: 'Canvas',
          counter: '- / -',
          icon: 'assets/flownet-logo.png',
          value: 'Flownet offline',
          indicator: 0,
        });
        return;
      }
      const w = st.workspace || {};
      const count = Math.max(0, w.count || 0);
      const idx = count > 0 ? (w.index || 0) + 1 : 0;
      const progress = count > 1 ? Math.round(((idx - 1) / (count - 1)) * 100) : count === 1 ? 100 : 0;
      const label = `${w.icon ? w.icon + ' ' : ''}${w.name || 'Canvas'}`;
      setFeedback(context, {
        title: 'Canvas',
        counter: `${idx} / ${count}`,
        icon: 'assets/flownet-logo.png',
        value: truncate(label, 15),
        indicator: progress,
      });
      return;
    }

    if (action === 'com.flownet.controller.tabs') {
      if (!online) {
        setFeedback(context, {
          mode: 'TAB',
          counter: '- / -',
          icon: 'assets/flownet-logo.png',
          title: 'Flownet offline',
          subtitle: '',
        });
        return;
      }
      const t = st.tab || {};
      const count = Math.max(0, t.count || 0);
      const idx = count > 0 ? (t.index || 0) + 1 : 0;
      const modeLabel = t.inSplitView ? 'SPLIT VIEW' : t.inFocusMode ? 'FULLSCREEN' : 'CANVAS';
      setFeedback(context, {
        mode: modeLabel,
        counter: count > 0 ? `${idx} / ${count}` : '0 / 0',
        icon: 'assets/flownet-logo.png',
        title: truncate(t.title || 'No tabs', 15),
        subtitle: truncate(t.host || '', 19),
      });
      return;
    }

    if (action === 'com.flownet.controller.music-volume') {
      if (!online) {
        const offlineIcon = 'assets/flownet-logo.png';
        const fb = {
          title: 'Volume',
          value: '--%',
          indicator: 0,
        };
        if (lastIconByContext.get(context) !== offlineIcon) {
          fb.icon = offlineIcon;
          lastIconByContext.set(context, offlineIcon);
        }
        setFeedback(context, fb);
        return;
      }
      const m = st.music || {};
      const vol = Math.max(0, Math.min(100, Math.round(m.volume ?? 0)));
      const muted = Boolean(m.muted);
      const artIcon = m.artworkDataUrl || 'assets/flownet-logo.png';
      const fb = {
        title: m.enabled === false ? 'Music Off' : muted ? 'Muted' : 'Volume',
        value: muted ? 'MUTE' : `${vol}%`,
        indicator: muted ? 0 : vol,
      };
      if (lastIconByContext.get(context) !== artIcon) {
        fb.icon = artIcon;
        lastIconByContext.set(context, artIcon);
      }
      setFeedback(context, fb);
      return;
    }

    if (action === 'com.flownet.controller.music-transport') {
      if (!online) {
        const offlineIcon = 'assets/flownet-logo.png';
        const fb = {
          status: 'MUSIC',
          time: '',
          title: 'Flownet offline',
          artist: '',
          timeline: 0,
        };
        if (lastIconByContext.get(context) !== offlineIcon) {
          fb.icon = offlineIcon;
          lastIconByContext.set(context, offlineIcon);
        }
        setFeedback(context, fb);
        return;
      }
      const m = st.music || {};
      const playing = Boolean(m.playing);
      const svc =
        m.service === 'spotify'
          ? 'SPOTIFY'
          : m.service === 'youtube-music'
          ? 'YT MUSIC'
          : 'MUSIC';
      const cur = Number(m.currentTime || 0);
      const dur = Number(m.duration || 0);
      const pct = dur > 0 ? Math.max(0, Math.min(100, Math.round((cur / dur) * 100))) : 0;
      const timeLabel = dur > 0 ? `${formatClock(cur)}/${formatClock(dur)}` : '';
      const artIcon = m.artworkDataUrl || 'assets/flownet-logo.png';
      const fb = {
        status: playing ? `PLAY · ${svc}` : m.hasTrack ? `PAUSE · ${svc}` : svc,
        time: timeLabel,
        title: truncate(m.title || (m.service ? 'Ready to play' : 'Pick a service'), 15),
        artist: truncate(m.artist || '', 19),
        timeline: pct,
      };
      if (lastIconByContext.get(context) !== artIcon) {
        fb.icon = artIcon;
        lastIconByContext.set(context, artIcon);
      }
      setFeedback(context, fb);
    }
  }

  function renderAll() {
    for (const entry of visibleActions.values()) {
      renderContext(entry);
    }
  }

  async function fetchWithTimeout(url, options, timeoutMs) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...options, signal: ctrl.signal });
      if (!res.ok) return null;
      return await res.json();
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }

  async function pollState() {
    if (pollInFlight || visibleActions.size === 0) return;
    if (Date.now() - lastActionAt < 250) return;
    pollInFlight = true;
    const reqEpoch = stateEpoch;
    try {
      const data = await fetchWithTimeout(`${FLOWNET_BASE}/state`, { method: 'GET' }, 500);
      // Drop stale poll responses superseded by a dial action
      if (reqEpoch !== stateEpoch) return;
      lastState = data && data.connected ? data : null;
      renderAll();
    } finally {
      pollInFlight = false;
    }
  }

  async function sendFlownetAction(cmd, delta) {
    stateEpoch += 1;
    lastActionAt = Date.now();
    const body = delta !== undefined ? JSON.stringify({ cmd, delta }) : JSON.stringify({ cmd });
    const data = await fetchWithTimeout(
      `${FLOWNET_BASE}/action`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
      },
      900
    );
    if (data && data.connected) {
      lastState = data;
      renderAll();
    } else {
      lastState = null;
      renderAll();
    }
  }

  function startPolling() {
    if (pollTimer !== null) return;
    void pollState();
    pollTimer = setInterval(() => {
      void pollState();
    }, POLL_INTERVAL_MS);
  }

  function handleDialRotate(action, ticks) {
    const step = Number(ticks) || 0;
    if (step === 0) return;

    if (action === 'com.flownet.controller.canvas') {
      void sendFlownetAction('canvas-step', step > 0 ? 1 : -1);
      return;
    }
    if (action === 'com.flownet.controller.tabs') {
      void sendFlownetAction('tab-step', step > 0 ? 1 : -1);
      return;
    }
    if (action === 'com.flownet.controller.music-volume') {
      const delta = step * 5;
      void sendFlownetAction('music-volume', delta);
      return;
    }
    if (action === 'com.flownet.controller.music-transport') {
      const now = Date.now();
      if (now - lastTrackSkipAt < TRACK_DEBOUNCE_MS) return;
      lastTrackSkipAt = now;
      void sendFlownetAction(step > 0 ? 'music-next' : 'music-prev');
    }
  }

  function handleDialDown(action) {
    if (action === 'com.flownet.controller.canvas') {
      void sendFlownetAction('canvas-confirm');
      return;
    }
    if (action === 'com.flownet.controller.tabs') {
      void sendFlownetAction('tab-confirm');
      return;
    }
    if (action === 'com.flownet.controller.music-volume') {
      void sendFlownetAction('music-mute-toggle');
      return;
    }
    if (action === 'com.flownet.controller.music-transport') {
      void sendFlownetAction('music-play-pause');
    }
  }

  function handleTouchTap(action) {
    if (action === 'com.flownet.controller.canvas') {
      void sendFlownetAction('canvas-confirm');
      return;
    }
    if (action === 'com.flownet.controller.tabs') {
      void sendFlownetAction('tab-confirm');
      return;
    }
    if (action === 'com.flownet.controller.music-volume') {
      void sendFlownetAction('music-mute-toggle');
      return;
    }
    if (action === 'com.flownet.controller.music-transport') {
      void sendFlownetAction('music-drawer-toggle');
    }
  }

  function handleKeyDown(action) {
    switch (action) {
      case 'com.flownet.controller.btn-canvas-prev':
        void sendFlownetAction('canvas-switch-prev');
        break;
      case 'com.flownet.controller.btn-canvas-next':
        void sendFlownetAction('canvas-switch-next');
        break;
      case 'com.flownet.controller.btn-canvas-switcher':
        void sendFlownetAction('canvas-toggle-switcher');
        break;
      case 'com.flownet.controller.btn-fit-view':
        void sendFlownetAction('canvas-fit-view');
        break;
      case 'com.flownet.controller.btn-tab-prev':
        void sendFlownetAction('tab-switch-prev');
        break;
      case 'com.flownet.controller.btn-tab-next':
        void sendFlownetAction('tab-switch-next');
        break;
      case 'com.flownet.controller.btn-tab-switcher':
        void sendFlownetAction('tab-toggle-switcher');
        break;
      case 'com.flownet.controller.btn-fullscreen':
        void sendFlownetAction('tab-toggle-fullscreen');
        break;
      case 'com.flownet.controller.btn-music-play-pause':
        void sendFlownetAction('music-play-pause');
        break;
      case 'com.flownet.controller.btn-music-prev':
        void sendFlownetAction('music-prev');
        break;
      case 'com.flownet.controller.btn-music-next':
        void sendFlownetAction('music-next');
        break;
      case 'com.flownet.controller.btn-music-vol-up':
        void sendFlownetAction('music-volume', 5);
        break;
      case 'com.flownet.controller.btn-music-vol-down':
        void sendFlownetAction('music-volume', -5);
        break;
      case 'com.flownet.controller.btn-music-mute':
        void sendFlownetAction('music-mute-toggle');
        break;
      case 'com.flownet.controller.btn-music-drawer':
      case 'com.flownet.controller.btn-music-artwork':
        void sendFlownetAction('music-drawer-toggle');
        break;
      case 'com.flownet.controller.btn-music-pill':
        void sendFlownetAction('music-pill-toggle');
        break;
    }
  }

  // Required Stream Deck SDK v2 entry point
  window.connectElgatoStreamDeckSocket = function connectElgatoStreamDeckSocket(
    inPort,
    inPluginUUID,
    inRegisterEvent
  ) {
    ws = new WebSocket(`ws://127.0.0.1:${inPort}`);

    ws.onopen = function () {
      sendSD({
        event: inRegisterEvent,
        uuid: inPluginUUID,
      });
      startPolling();
    };

    ws.onmessage = function (evt) {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      const { event, action, context, payload } = msg;

      if (event === 'willAppear') {
        const entry = { action, context };
        visibleActions.set(context, entry);
        if (!action || !action.startsWith('com.flownet.controller.btn-')) {
          setTitle(context, '');
        }
        renderContext(entry);
        startPolling();
        void pollState();
      } else if (event === 'willDisappear') {
        visibleActions.delete(context);
        lastIconByContext.delete(context);
      } else if (event === 'keyDown') {
        handleKeyDown(action);
      } else if (event === 'dialRotate') {
        handleDialRotate(action, payload && payload.ticks);
      } else if (event === 'dialDown') {
        handleDialDown(action);
      } else if (event === 'touchTap') {
        handleTouchTap(action);
      } else if (event === 'deviceDidConnect') {
        void pollState();
      }
    };

    ws.onclose = function () {
      if (pollTimer !== null) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
    };
  };
})();
