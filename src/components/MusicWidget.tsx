import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronUp,
  Minus,
  Music2,
  Pause,
  Play,
  Power,
  RotateCw,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
} from 'lucide-react';
import {
  GeckoBrowserElement,
  MusicPlaybackState,
  queryMusicBrowserState,
  sendMusicBrowserControl,
  setMusicBrowserMuted,
} from '../utils/nativeBridge';

type MusicService = 'youtube-music' | 'spotify';

const SERVICE_URLS: Record<MusicService, string> = {
  'youtube-music': 'https://music.youtube.com',
  spotify: 'https://open.spotify.com',
};

const STORAGE_KEY = 'flownet-music-widget';

interface SavedMusicPrefs {
  service?: MusicService;
  minimized?: boolean;
}

function loadPrefs(): SavedMusicPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedMusicPrefs;
    return {
      service:
        parsed.service === 'spotify' || parsed.service === 'youtube-music'
          ? parsed.service
          : 'youtube-music',
      minimized: Boolean(parsed.minimized),
    };
  } catch {
    return {};
  }
}

function formatClock(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

interface MusicWidgetProps {
  hidden?: boolean;
}

export const MusicWidget: React.FC<MusicWidgetProps> = ({ hidden = false }) => {
  const initialPrefs = useRef<SavedMusicPrefs>(loadPrefs());
  const [service, setService] = useState<MusicService>(
    initialPrefs.current.service || 'youtube-music'
  );
  const [minimized, setMinimized] = useState<boolean>(
    Boolean(initialPrefs.current.minimized)
  );
  const [booted, setBooted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [muted, setMuted] = useState(false);
  const [playback, setPlayback] = useState<MusicPlaybackState | null>(null);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const browserRef = useRef<GeckoBrowserElement | null>(null);
  const serviceRef = useRef<MusicService>(service);
  const mutedRef = useRef<boolean>(muted);
  serviceRef.current = service;
  mutedRef.current = muted;

  // Persist user's preferred service & collapsed state
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ service, minimized })
      );
    } catch {
      // ignore storage errors
    }
  }, [service, minimized]);

  // Mount/unmount the dedicated <xul:browser> lazily only when booted
  useEffect(() => {
    if (!booted) {
      if (browserRef.current) {
        try {
          browserRef.current.remove();
        } catch {
          // ignore
        }
        browserRef.current = null;
      }
      setPlayback(null);
      return;
    }

    const container = surfaceRef.current;
    if (!container) return;

    const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
    const browser = document.createElementNS(XUL_NS, 'browser') as unknown as GeckoBrowserElement;
    browser.setAttribute('class', 'gecko-music-browser');
    browser.setAttribute('type', 'content');
    browser.setAttribute('remote', 'true');
    browser.setAttribute('maychangeremoteness', 'true');
    browser.setAttribute('allowfullscreen', 'false');
    browser.setAttribute('disablehistory', 'false');
    browser.setAttribute('src', SERVICE_URLS[serviceRef.current]);
    try {
      browser.docShellIsActive = true;
      if (mutedRef.current) browser.mute?.();
    } catch {
      // ignore
    }

    container.innerHTML = '';
    container.appendChild(browser);
    browserRef.current = browser;

    return () => {
      try {
        browser.remove();
      } catch {
        // ignore
      }
      if (browserRef.current === browser) {
        browserRef.current = null;
      }
    };
  }, [booted]);

  // Switch URL when service changes while booted
  useEffect(() => {
    if (!booted || !browserRef.current) return;
    const targetUrl = SERVICE_URLS[service];
    const current = browserRef.current.currentURI?.spec || '';
    if (!current.startsWith(targetUrl)) {
      browserRef.current.setAttribute('src', targetUrl);
      setPlayback(null);
    }
  }, [service, booted]);

  // Sync mute state to the live music <xul:browser>
  useEffect(() => {
    if (browserRef.current) {
      setMusicBrowserMuted(browserRef.current, muted);
    }
  }, [muted]);

  // Poll MediaSession / DOM playback state from the music actor
  useEffect(() => {
    if (!booted) return;
    let cancelled = false;

    const poll = async () => {
      const br = browserRef.current;
      if (!br) return;
      const next = await queryMusicBrowserState(br);
      if (cancelled) return;
      if (next) {
        setPlayback(next);
      }
    };

    void poll();
    const timer = window.setInterval(() => {
      void poll();
    }, 800);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [booted, service]);

  const handleSelectService = useCallback(
    (nextService: MusicService) => {
      const switching = nextService !== service;
      setService(nextService);
      if (!booted) {
        setBooted(true);
        setDrawerOpen(true);
      } else if (switching || !playback?.hasTrack) {
        setDrawerOpen(true);
      }
    },
    [service, booted, playback?.hasTrack]
  );

  const handlePlayPause = useCallback(() => {
    if (!booted) {
      setBooted(true);
      setDrawerOpen(true);
      return;
    }
    if (!playback?.hasTrack) {
      setDrawerOpen(true);
      return;
    }
    const br = browserRef.current;
    if (br) {
      sendMusicBrowserControl(br, 'toggle');
      setPlayback((prev) =>
        prev ? { ...prev, isPlaying: !prev.isPlaying } : prev
      );
    }
  }, [booted, playback?.hasTrack]);

  const handlePrev = useCallback(() => {
    if (!booted || !browserRef.current) return;
    sendMusicBrowserControl(browserRef.current, 'prev');
  }, [booted]);

  const handleNext = useCallback(() => {
    if (!booted || !browserRef.current) return;
    sendMusicBrowserControl(browserRef.current, 'next');
  }, [booted]);

  const handleToggleDrawer = useCallback(() => {
    if (!booted) {
      setBooted(true);
      setDrawerOpen(true);
      return;
    }
    setDrawerOpen((v) => !v);
  }, [booted]);

  const handleUnload = useCallback(() => {
    setDrawerOpen(false);
    setBooted(false);
    setPlayback(null);
  }, []);

  const handleProgressPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!booted || !browserRef.current || !playback || playback.duration <= 0) {
      return;
    }
    e.stopPropagation();
    const trackEl = e.currentTarget;

    const computeRatio = (clientX: number) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return 0;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const initialRatio = computeRatio(e.clientX);
    setScrubRatio(initialRatio);

    const onMove = (ev: PointerEvent) => {
      setScrubRatio(computeRatio(ev.clientX));
    };
    const onUp = (ev: PointerEvent) => {
      const finalRatio = computeRatio(ev.clientX);
      setScrubRatio(null);
      if (browserRef.current) {
        sendMusicBrowserControl(browserRef.current, 'seek', finalRatio);
      }
      setPlayback((prev) =>
        prev
          ? { ...prev, currentTime: finalRatio * prev.duration }
          : prev
      );
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

  const duration = playback?.duration || 0;
  const currentTime =
    scrubRatio !== null && duration > 0
      ? scrubRatio * duration
      : playback?.currentTime || 0;
  const progressPct =
    scrubRatio !== null
      ? scrubRatio * 100
      : duration > 0
      ? Math.max(0, Math.min(100, (currentTime / duration) * 100))
      : 0;

  const isPlaying = Boolean(playback?.isPlaying);
  const serviceLabel = service === 'spotify' ? 'Spotify' : 'YouTube Music';
  const trackTitle = playback?.title || serviceLabel;
  const trackArtist =
    playback?.artist ||
    (booted
      ? 'Open drawer to sign in & play'
      : 'Click Play or Browse to launch');

  return (
    <div
      className={`music-widget-root ${hidden ? 'music-widget-hidden' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* Keep the live drawer mounted off-screen when closed so audio never pauses */}
      {booted && (
        <div
          className={`music-drawer ${drawerOpen && !hidden ? '' : 'closed'}`}
        >
          <div className="music-drawer-header">
            <div className="music-drawer-services">
              <button
                type="button"
                className={`music-service-pill ${
                  service === 'youtube-music' ? 'active ytm' : ''
                }`}
                onClick={() => handleSelectService('youtube-music')}
              >
                YT Music
              </button>
              <button
                type="button"
                className={`music-service-pill ${
                  service === 'spotify' ? 'active spotify' : ''
                }`}
                onClick={() => handleSelectService('spotify')}
              >
                Spotify
              </button>
            </div>
            <div className="music-drawer-actions">
              <button
                type="button"
                className="music-icon-btn"
                title="Back"
                onClick={() => browserRef.current?.goBack?.()}
              >
                <ArrowLeft size={14} />
              </button>
              <button
                type="button"
                className="music-icon-btn"
                title="Reload"
                onClick={() => browserRef.current?.reload?.()}
              >
                <RotateCw size={13} />
              </button>
              <button
                type="button"
                className="music-icon-btn danger"
                title="Unload Music Player"
                onClick={handleUnload}
              >
                <Power size={13} />
              </button>
              <button
                type="button"
                className="music-icon-btn"
                title="Hide Drawer (keeps audio playing)"
                onClick={() => setDrawerOpen(false)}
              >
                <ChevronDown size={15} />
              </button>
            </div>
          </div>
          <div className="music-drawer-body" ref={surfaceRef} />
        </div>
      )}

      {minimized ? (
        <button
          type="button"
          className={`music-widget-minimized ${isPlaying ? 'playing' : ''}`}
          onClick={() => setMinimized(false)}
          title="Expand Music Widget"
        >
          <span className="music-min-icon">
            <Music2 size={15} />
          </span>
          <span className="music-min-label">
            {playback?.title ? playback.title : 'Music'}
          </span>
        </button>
      ) : (
        <div className={`music-widget ${isPlaying ? 'is-playing' : ''}`}>
          <div className="music-top-row">
            <button
              type="button"
              className={`music-artwork ${service}`}
              onClick={handleToggleDrawer}
              title={drawerOpen ? 'Hide player drawer' : `Open ${serviceLabel}`}
            >
              {playback?.artwork ? (
                <img src={playback.artwork} alt="" draggable={false} />
              ) : (
                <Music2 size={20} />
              )}
            </button>
            <div
              className="music-meta"
              onClick={handleToggleDrawer}
              title={`${trackTitle}${playback?.artist ? ` — ${playback.artist}` : ''}`}
            >
              <div className="music-title">{trackTitle}</div>
              <div className="music-artist">{trackArtist}</div>
            </div>
            <div className="music-top-actions">
              <button
                type="button"
                className="music-icon-btn"
                onClick={handleToggleDrawer}
                title={drawerOpen ? 'Hide player drawer' : 'Browse & Sign In'}
              >
                {drawerOpen ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
              </button>
              <button
                type="button"
                className="music-icon-btn"
                onClick={() => {
                  setDrawerOpen(false);
                  setMinimized(true);
                }}
                title="Minimize widget"
              >
                <Minus size={14} />
              </button>
            </div>
          </div>

          <div className="music-progress-row">
            <span className="music-time">{formatClock(currentTime)}</span>
            <div
              className={`music-progress-track ${duration > 0 ? 'seekable' : ''}`}
              onPointerDown={handleProgressPointerDown}
              title={duration > 0 ? 'Click or drag to seek' : undefined}
            >
              <div
                className={`music-progress-fill ${service}`}
                style={{ width: `${progressPct}%` }}
              />
              {duration > 0 && (
                <div
                  className="music-progress-thumb"
                  style={{ left: `${progressPct}%` }}
                />
              )}
            </div>
            <span className="music-time">{formatClock(duration)}</span>
          </div>

          <div className="music-bottom-row">
            <div className="music-service-toggle">
              <button
                type="button"
                className={`music-service-pill ${
                  service === 'youtube-music' ? 'active ytm' : ''
                }`}
                onClick={() => handleSelectService('youtube-music')}
                title="Switch to YouTube Music"
              >
                YTM
              </button>
              <button
                type="button"
                className={`music-service-pill ${
                  service === 'spotify' ? 'active spotify' : ''
                }`}
                onClick={() => handleSelectService('spotify')}
                title="Switch to Spotify"
              >
                Spotify
              </button>
            </div>

            <div className="music-controls">
              <button
                type="button"
                className="music-ctrl-btn"
                onClick={handlePrev}
                disabled={!booted}
                title="Previous Track"
              >
                <SkipBack size={14} />
              </button>
              <button
                type="button"
                className={`music-play-btn ${service}`}
                onClick={handlePlayPause}
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause size={14} /> : <Play size={14} />}
              </button>
              <button
                type="button"
                className="music-ctrl-btn"
                onClick={handleNext}
                disabled={!booted}
                title="Next Track"
              >
                <SkipForward size={14} />
              </button>
              <button
                type="button"
                className={`music-ctrl-btn ${muted ? 'muted' : ''}`}
                onClick={() => setMuted((v) => !v)}
                disabled={!booted}
                title={muted ? 'Unmute' : 'Mute'}
              >
                {muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
