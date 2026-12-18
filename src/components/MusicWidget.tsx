import React, { useCallback, useEffect, useImperativeHandle, useRef, useState } from 'react';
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
  Volume1,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { MusicServiceId } from '../types';
import {
  GeckoBrowserElement,
  MusicPlaybackState,
  queryMusicBrowserState,
  sendMusicBrowserControl,
  setMusicBrowserMuted,
} from '../utils/nativeBridge';

const SERVICE_URLS: Record<MusicServiceId, string> = {
  'youtube-music': 'https://music.youtube.com',
  spotify: 'https://open.spotify.com',
};

const STORAGE_KEY = 'flownet-music-widget';

interface SavedMusicPrefs {
  minimized?: boolean;
  volume?: number;
  muted?: boolean;
}

function loadPrefs(): SavedMusicPrefs {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as SavedMusicPrefs;
    return {
      minimized: Boolean(parsed.minimized),
      volume:
        typeof parsed.volume === 'number' && Number.isFinite(parsed.volume)
          ? Math.max(0, Math.min(1, parsed.volume))
          : 0.8,
      muted: Boolean(parsed.muted),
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

export interface MusicWidgetHandle {
  togglePlay: () => void;
  prevTrack: () => void;
  nextTrack: () => void;
  toggleMute: () => void;
  toggleDrawer: () => void;
}

interface MusicWidgetProps {
  hidden?: boolean;
  service: MusicServiceId | null;
  onSelectService: (service: MusicServiceId) => void;
}

export const MusicWidget = React.forwardRef<MusicWidgetHandle, MusicWidgetProps>(({
  hidden = false,
  service,
  onSelectService,
}, ref) => {
  const initialPrefs = useRef<SavedMusicPrefs>(loadPrefs());
  const [minimized, setMinimized] = useState<boolean>(
    Boolean(initialPrefs.current.minimized)
  );
  const [volume, setVolume] = useState<number>(initialPrefs.current.volume ?? 0.8);
  const [muted, setMuted] = useState<boolean>(Boolean(initialPrefs.current.muted));
  const [booted, setBooted] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [playback, setPlayback] = useState<MusicPlaybackState | null>(null);
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const browserRef = useRef<GeckoBrowserElement | null>(null);
  const serviceRef = useRef<MusicServiceId | null>(service);
  const volumeRef = useRef<number>(volume);
  const mutedRef = useRef<boolean>(muted);
  const lastAppliedMutedRef = useRef<boolean | null>(null);
  const volThrottleTimerRef = useRef<number | null>(null);
  serviceRef.current = service;
  volumeRef.current = volume;
  mutedRef.current = muted;

  const applyVolumeToBrowser = useCallback(
    (nextVolume: number, nextMuted: boolean, commit = false) => {
      const br = browserRef.current;
      if (!br) return;
      if (lastAppliedMutedRef.current !== nextMuted) {
        setMusicBrowserMuted(br, nextMuted);
        lastAppliedMutedRef.current = nextMuted;
      }
      sendMusicBrowserControl(br, 'volume', {
        volume: nextVolume,
        muted: nextMuted,
        commit,
      });
    },
    []
  );

  // Persist collapsed state, volume & mute
  useEffect(() => {
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ minimized, volume, muted })
      );
    } catch {
      // ignore storage errors
    }
  }, [minimized, volume, muted]);

  // If service is reset to null in Settings ("Ask"), unload player cleanly
  useEffect(() => {
    if (!service && booted) {
      setDrawerOpen(false);
      setBooted(false);
      setPlayback(null);
    }
  }, [service, booted]);

  // Mount/unmount the dedicated <xul:browser> lazily only when booted with a service
  useEffect(() => {
    if (!booted || !serviceRef.current) {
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
      if (mutedRef.current) {
        browser.mute?.();
        browser.browsingContext?.mediaController?.mute?.();
      }
    } catch {
      // ignore
    }

    container.innerHTML = '';
    container.appendChild(browser);
    browserRef.current = browser;
    lastAppliedMutedRef.current = mutedRef.current;

    // Re-apply volume & mute once player JS has settled
    const t1 = window.setTimeout(() => {
      applyVolumeToBrowser(volumeRef.current, mutedRef.current, true);
    }, 1800);
    const t2 = window.setTimeout(() => {
      applyVolumeToBrowser(volumeRef.current, mutedRef.current, true);
    }, 4500);

    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
      if (volThrottleTimerRef.current !== null) {
        window.clearTimeout(volThrottleTimerRef.current);
        volThrottleTimerRef.current = null;
      }
      lastAppliedMutedRef.current = null;
      try {
        browser.remove();
      } catch {
        // ignore
      }
      if (browserRef.current === browser) {
        browserRef.current = null;
      }
    };
  }, [booted, applyVolumeToBrowser]);

  // Switch URL when service changes in Settings while booted
  useEffect(() => {
    if (!booted || !service || !browserRef.current) return;
    const targetUrl = SERVICE_URLS[service];
    const current = browserRef.current.currentURI?.spec || '';
    if (!current.startsWith(targetUrl)) {
      browserRef.current.setAttribute('src', targetUrl);
      setPlayback(null);
    }
  }, [service, booted]);

  // Poll MediaSession / DOM playback state from the music actor
  useEffect(() => {
    if (!booted || !service) return;
    let cancelled = false;
    let lastHadTrack = false;

    const poll = async () => {
      const br = browserRef.current;
      if (!br) return;
      const next = await queryMusicBrowserState(br);
      if (cancelled) return;
      if (next) {
        setPlayback(next);
        if (next.hasTrack && !lastHadTrack) {
          applyVolumeToBrowser(volumeRef.current, mutedRef.current, true);
        }
        lastHadTrack = next.hasTrack;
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
  }, [booted, service, applyVolumeToBrowser]);

  const handleChooseInitialService = useCallback(
    (chosen: MusicServiceId) => {
      onSelectService(chosen);
      setBooted(true);
      setDrawerOpen(true);
    },
    [onSelectService]
  );

  const handlePlayPause = useCallback(() => {
    if (!service) return;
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
  }, [service, booted, playback?.hasTrack]);

  const handlePrev = useCallback(() => {
    if (!booted || !browserRef.current) return;
    sendMusicBrowserControl(browserRef.current, 'prev');
  }, [booted]);

  const handleNext = useCallback(() => {
    if (!booted || !browserRef.current) return;
    sendMusicBrowserControl(browserRef.current, 'next');
  }, [booted]);

  const handleToggleDrawer = useCallback(() => {
    if (!service) return;
    if (!booted) {
      setBooted(true);
      setDrawerOpen(true);
      return;
    }
    setDrawerOpen((v) => !v);
  }, [service, booted]);

  const handleUnload = useCallback(() => {
    setDrawerOpen(false);
    setBooted(false);
    setPlayback(null);
  }, []);

  const handleToggleMute = useCallback(() => {
    setMuted((prev) => {
      const nextMuted = !prev;
      applyVolumeToBrowser(volumeRef.current, nextMuted, true);
      return nextMuted;
    });
  }, [applyVolumeToBrowser]);

  useImperativeHandle(
    ref,
    () => ({
      togglePlay: () => {
        if (!serviceRef.current) {
          setMinimized(false);
          return;
        }
        handlePlayPause();
      },
      prevTrack: () => {
        handlePrev();
      },
      nextTrack: () => {
        handleNext();
      },
      toggleMute: () => {
        handleToggleMute();
      },
      toggleDrawer: () => {
        setMinimized(false);
        if (!serviceRef.current) return;
        handleToggleDrawer();
      },
    }),
    [handlePlayPause, handlePrev, handleNext, handleToggleMute, handleToggleDrawer]
  );

  const handleVolumePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const trackEl = e.currentTarget;

    const computeVol = (clientX: number) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return volumeRef.current;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const scheduleThrottledApply = (nextVol: number, nextMuted: boolean) => {
      if (volThrottleTimerRef.current !== null) return;
      volThrottleTimerRef.current = window.setTimeout(() => {
        volThrottleTimerRef.current = null;
        applyVolumeToBrowser(volumeRef.current, mutedRef.current, false);
      }, 60);
      void nextVol;
      void nextMuted;
    };

    const initialVol = computeVol(e.clientX);
    const initialMuted = initialVol <= 0.001;
    volumeRef.current = initialVol;
    mutedRef.current = initialMuted;
    setVolume(initialVol);
    setMuted(initialMuted);
    applyVolumeToBrowser(initialVol, initialMuted, false);

    const onMove = (ev: PointerEvent) => {
      const nextVol = computeVol(ev.clientX);
      const nextMuted = nextVol <= 0.001;
      volumeRef.current = nextVol;
      mutedRef.current = nextMuted;
      setVolume(nextVol);
      setMuted(nextMuted);
      scheduleThrottledApply(nextVol, nextMuted);
    };
    const onUp = (ev: PointerEvent) => {
      if (volThrottleTimerRef.current !== null) {
        window.clearTimeout(volThrottleTimerRef.current);
        volThrottleTimerRef.current = null;
      }
      const finalVol = computeVol(ev.clientX);
      const finalMuted = finalVol <= 0.001;
      volumeRef.current = finalVol;
      mutedRef.current = finalMuted;
      setVolume(finalVol);
      setMuted(finalMuted);
      applyVolumeToBrowser(finalVol, finalMuted, true);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  };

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
  const displayVolPct = muted ? 0 : Math.round(volume * 100);

  return (
    <div
      className={`music-widget-root ${hidden ? 'music-widget-hidden' : ''}`}
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
    >
      {/* Keep the live drawer mounted off-screen when closed so audio never pauses */}
      {booted && service && (
        <div
          className={`music-drawer ${drawerOpen && !hidden ? '' : 'closed'}`}
        >
          <div className="music-drawer-header">
            <div className="music-drawer-services">
              <span
                className={`music-service-badge ${
                  service === 'spotify' ? 'spotify' : 'ytm'
                }`}
              >
                {serviceLabel}
              </span>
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
      ) : !service ? (
        <div className="music-widget music-setup-card">
          <div className="music-top-row">
            <div className="music-artwork">
              <Music2 size={18} />
            </div>
            <div className="music-meta">
              <div className="music-title">Choose Music Service</div>
              <div className="music-artist">Change anytime in Settings → General</div>
            </div>
            <button
              type="button"
              className="music-icon-btn"
              onClick={() => setMinimized(true)}
              title="Minimize widget"
            >
              <Minus size={14} />
            </button>
          </div>
          <div className="music-setup-actions">
            <button
              type="button"
              className="music-setup-btn ytm"
              onClick={() => handleChooseInitialService('youtube-music')}
            >
              YouTube Music
            </button>
            <button
              type="button"
              className="music-setup-btn spotify"
              onClick={() => handleChooseInitialService('spotify')}
            >
              Spotify
            </button>
          </div>
        </div>
      ) : (
        <div className={`music-widget ${isPlaying ? 'is-playing' : ''}`}>
          {playback?.artwork && (
            <div
              className={`music-artwork-bg ${isPlaying ? 'visible' : ''}`}
              style={{
                backgroundImage: `url("${playback.artwork.replace(/"/g, '\\"')}")`,
              }}
              aria-hidden="true"
            />
          )}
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
            <div className="music-volume-group" title={`Volume ${displayVolPct}%`}>
              <button
                type="button"
                className={`music-ctrl-btn ${muted ? 'muted' : ''}`}
                onClick={handleToggleMute}
                title={muted ? 'Unmute' : 'Mute'}
              >
                {muted || volume <= 0.001 ? (
                  <VolumeX size={14} />
                ) : volume < 0.5 ? (
                  <Volume1 size={14} />
                ) : (
                  <Volume2 size={14} />
                )}
              </button>
              <div
                className="music-volume-track"
                onPointerDown={handleVolumePointerDown}
              >
                <div
                  className={`music-volume-fill ${service}`}
                  style={{ width: `${displayVolPct}%` }}
                />
                <div
                  className="music-volume-thumb"
                  style={{ left: `${displayVolPct}%` }}
                />
              </div>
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
            </div>
          </div>
        </div>
      )}
    </div>
  );
});
