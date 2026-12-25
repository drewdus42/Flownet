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
import { FlownetState, MusicServiceId } from '../types';
import {
  allowMusicContainerAutoplay,
  GeckoBrowserElement,
  MUSIC_USER_CONTEXT_ID,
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
  lastUrl?: string;
  lastService?: MusicServiceId;
  lastTitle?: string;
  lastArtist?: string;
  lastArtwork?: string;
  lastDuration?: number;
}

function isUrlForService(url: string | undefined, service: MusicServiceId | null): boolean {
  if (!url || !service) return false;
  try {
    const host = new URL(url).hostname.toLowerCase();
    return service === 'spotify'
      ? host.includes('open.spotify.com')
      : host.includes('music.youtube.com');
  } catch {
    return false;
  }
}

function isResumableMediaUrl(url: string | undefined, service: MusicServiceId | null): boolean {
  if (!isUrlForService(url, service) || !url) return false;
  try {
    const u = new URL(url);
    const path = u.pathname.toLowerCase();
    if (service === 'youtube-music') {
      return (
        (path === '/watch' && u.searchParams.has('v')) ||
        path.startsWith('/playlist') ||
        path.startsWith('/browse/')
      );
    }
    return (
      path.startsWith('/track/') ||
      path.startsWith('/playlist/') ||
      path.startsWith('/album/') ||
      path.startsWith('/episode/') ||
      path.startsWith('/show/')
    );
  } catch {
    return false;
  }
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
      lastUrl: typeof parsed.lastUrl === 'string' ? parsed.lastUrl : undefined,
      lastService:
        parsed.lastService === 'spotify' || parsed.lastService === 'youtube-music'
          ? parsed.lastService
          : undefined,
      lastTitle: typeof parsed.lastTitle === 'string' ? parsed.lastTitle : undefined,
      lastArtist: typeof parsed.lastArtist === 'string' ? parsed.lastArtist : undefined,
      lastArtwork: typeof parsed.lastArtwork === 'string' ? parsed.lastArtwork : undefined,
      lastDuration:
        typeof parsed.lastDuration === 'number' && Number.isFinite(parsed.lastDuration)
          ? parsed.lastDuration
          : undefined,
    };
  } catch {
    return {};
  }
}

function savePrefs(prefs: SavedMusicPrefs): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(prefs));
  } catch {
    // ignore storage errors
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

export interface MusicWidgetState {
  service: MusicServiceId | null;
  playing: boolean;
  hasTrack: boolean;
  title: string;
  artist: string;
  artwork: string;
  volume: number;
  muted: boolean;
  currentTime: number;
  duration: number;
}

export interface MusicWidgetHandle {
  togglePlay: () => void;
  prevTrack: () => void;
  nextTrack: () => void;
  adjustVolume: (delta: number) => void;
  toggleMute: () => void;
  toggleDrawer: () => void;
  togglePill: () => void;
  getState: () => MusicWidgetState;
}

interface MusicWidgetProps {
  hidden?: boolean;
  service: MusicServiceId | null;
  initialVolume?: number;
  initialMuted?: boolean;
  savedSession?: FlownetState['musicLastSession'];
  onSelectService: (service: MusicServiceId) => void;
  onChangeVolume?: (volume: number, muted: boolean) => void;
  onSaveSession?: (session: NonNullable<FlownetState['musicLastSession']>) => void;
}

export const MusicWidget = React.forwardRef<MusicWidgetHandle, MusicWidgetProps>(({
  hidden = false,
  service,
  initialVolume,
  initialMuted,
  savedSession,
  onSelectService,
  onChangeVolume,
  onSaveSession,
}, ref) => {
  const initialPrefs = useRef<SavedMusicPrefs>(loadPrefs());
  const effectiveInitSession: SavedMusicPrefs =
    savedSession && savedSession.url
      ? {
          ...initialPrefs.current,
          lastService: savedSession.service,
          lastUrl: savedSession.url,
          lastTitle: savedSession.title,
          lastArtist: savedSession.artist,
          lastArtwork: savedSession.artwork,
          lastDuration: savedSession.duration,
        }
      : initialPrefs.current;
  const canResumeInitial =
    Boolean(service) &&
    effectiveInitSession.lastService === service &&
    isUrlForService(effectiveInitSession.lastUrl, service);

  const [minimized, setMinimized] = useState<boolean>(
    Boolean(initialPrefs.current.minimized)
  );
  const [volume, setVolume] = useState<number>(
    typeof initialVolume === 'number' && Number.isFinite(initialVolume)
      ? Math.max(0, Math.min(1, initialVolume))
      : initialPrefs.current.volume ?? 0.8
  );
  const [muted, setMuted] = useState<boolean>(
    typeof initialMuted === 'boolean'
      ? initialMuted
      : Boolean(initialPrefs.current.muted)
  );
  const [booted, setBooted] = useState<boolean>(canResumeInitial);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [playback, setPlayback] = useState<MusicPlaybackState | null>(() => {
    if (canResumeInitial && effectiveInitSession.lastTitle) {
      return {
        url: effectiveInitSession.lastUrl,
        title: effectiveInitSession.lastTitle,
        artist: effectiveInitSession.lastArtist || '',
        album: '',
        artwork: effectiveInitSession.lastArtwork || '',
        isPlaying: false,
        currentTime: 0,
        duration: effectiveInitSession.lastDuration || 0,
        hasTrack: true,
      };
    }
    return null;
  });
  const [scrubRatio, setScrubRatio] = useState<number | null>(null);

  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const browserRef = useRef<GeckoBrowserElement | null>(null);
  const serviceRef = useRef<MusicServiceId | null>(service);
  const volumeRef = useRef<number>(volume);
  const mutedRef = useRef<boolean>(muted);
  const userChangedVolRef = useRef<boolean>(false);
  const lastAppliedMutedRef = useRef<boolean | null>(null);
  const volThrottleTimerRef = useRef<number | null>(null);
  const initialBootUrlRef = useRef<string | null>(
    canResumeInitial ? effectiveInitSession.lastUrl || null : null
  );
  const autoPausePendingRef = useRef<boolean>(canResumeInitial);
  const autoPauseStartedAtRef = useRef<number>(canResumeInitial ? Date.now() : 0);
  const lastSessionRef = useRef<SavedMusicPrefs>(effectiveInitSession);
  const didTryAutoResumeRef = useRef<boolean>(canResumeInitial);

  serviceRef.current = service;
  volumeRef.current = volume;
  mutedRef.current = muted;

  const applyVolumeToBrowser = useCallback(
    (nextVolume: number, nextMuted: boolean, commit = false) => {
      const br = browserRef.current;
      if (!br) return;
      const effectiveMuted = nextMuted || autoPausePendingRef.current;
      if (lastAppliedMutedRef.current !== effectiveMuted) {
        setMusicBrowserMuted(br, effectiveMuted);
        lastAppliedMutedRef.current = effectiveMuted;
      }
      sendMusicBrowserControl(br, 'volume', {
        volume: nextVolume,
        muted: effectiveMuted,
        commit,
      });
    },
    []
  );

  const clearAutoPause = useCallback(() => {
    if (!autoPausePendingRef.current) return;
    autoPausePendingRef.current = false;
    lastAppliedMutedRef.current = null;
    applyVolumeToBrowser(volumeRef.current, mutedRef.current, true);
  }, [applyVolumeToBrowser]);

  // Sync persisted volume & mute when state file hydrates on startup
  useEffect(() => {
    if (userChangedVolRef.current) return;
    if (typeof initialVolume === 'number' && Number.isFinite(initialVolume)) {
      const clamped = Math.max(0, Math.min(1, initialVolume));
      volumeRef.current = clamped;
      setVolume(clamped);
    }
    if (typeof initialMuted === 'boolean') {
      mutedRef.current = initialMuted;
      setMuted(initialMuted);
    }
    if (browserRef.current) {
      applyVolumeToBrowser(volumeRef.current, mutedRef.current, true);
    }
  }, [initialVolume, initialMuted, applyVolumeToBrowser]);

  // Persist collapsed state, volume, mute & last session
  useEffect(() => {
    lastSessionRef.current = {
      ...lastSessionRef.current,
      minimized,
      volume,
      muted,
    };
    savePrefs(lastSessionRef.current);
  }, [minimized, volume, muted]);

  // Handle hydration case where service or savedSession loads async after initial mount
  useEffect(() => {
    if (didTryAutoResumeRef.current || !service) return;
    const srcSession: SavedMusicPrefs =
      savedSession && savedSession.url
        ? {
            lastService: savedSession.service,
            lastUrl: savedSession.url,
            lastTitle: savedSession.title,
            lastArtist: savedSession.artist,
            lastArtwork: savedSession.artwork,
            lastDuration: savedSession.duration,
          }
        : lastSessionRef.current;
    if (
      srcSession.lastService === service &&
      isUrlForService(srcSession.lastUrl, service)
    ) {
      didTryAutoResumeRef.current = true;
      lastSessionRef.current = { ...lastSessionRef.current, ...srcSession };
      initialBootUrlRef.current = srcSession.lastUrl || null;
      autoPausePendingRef.current = true;
      autoPauseStartedAtRef.current = Date.now();
      if (srcSession.lastTitle) {
        setPlayback({
          url: srcSession.lastUrl,
          title: srcSession.lastTitle,
          artist: srcSession.lastArtist || '',
          album: '',
          artwork: srcSession.lastArtwork || '',
          isPlaying: false,
          currentTime: 0,
          duration: srcSession.lastDuration || 0,
          hasTrack: true,
        });
      }
      setBooted(true);
    }
  }, [service, savedSession]);

  // If service is reset to null in Settings ("Ask"), unload player cleanly
  useEffect(() => {
    if (!service && booted) {
      setDrawerOpen(false);
      setBooted(false);
      setPlayback(null);
      autoPausePendingRef.current = false;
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
      return;
    }

    const container = surfaceRef.current;
    if (!container) return;

    const bootUrl =
      (initialBootUrlRef.current && isUrlForService(initialBootUrlRef.current, serviceRef.current)
        ? initialBootUrlRef.current
        : null) || SERVICE_URLS[serviceRef.current];
    initialBootUrlRef.current = null;

    allowMusicContainerAutoplay();

    const XUL_NS = 'http://www.mozilla.org/keymaster/gatekeeper/there.is.only.xul';
    const browser = document.createElementNS(XUL_NS, 'browser') as unknown as GeckoBrowserElement;
    browser.setAttribute('class', 'gecko-music-browser');
    browser.setAttribute('type', 'content');
    browser.setAttribute('remote', 'true');
    browser.setAttribute('maychangeremoteness', 'true');
    browser.setAttribute('allowfullscreen', 'false');
    browser.setAttribute('disablehistory', 'false');
    // Dedicated persistent container isolated from regular canvas frames (separate Google/YouTube account)
    browser.setAttribute('usercontextid', String(MUSIC_USER_CONTEXT_ID));
    browser.setAttribute('src', bootUrl);
    const startMuted = mutedRef.current || autoPausePendingRef.current;
    try {
      browser.docShellIsActive = true;
      if (startMuted) {
        browser.mute?.();
        browser.browsingContext?.mediaController?.mute?.();
      }
    } catch {
      // ignore
    }

    container.innerHTML = '';
    container.appendChild(browser);
    browserRef.current = browser;
    lastAppliedMutedRef.current = startMuted;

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
    const current = browserRef.current.currentURI?.spec || '';
    if (!current || current === 'about:blank' || isUrlForService(current, service)) {
      return;
    }
    autoPausePendingRef.current = false;
    browserRef.current.setAttribute('src', SERVICE_URLS[service]);
    setPlayback(null);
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
        // Keep auto-resumed track strictly paused until user clicks Play
        if (autoPausePendingRef.current) {
          const elapsed = Date.now() - autoPauseStartedAtRef.current;
          if (next.isPlaying) {
            sendMusicBrowserControl(br, 'pause');
            next.isPlaying = false;
          } else if (next.hasTrack && elapsed > 2800) {
            clearAutoPause();
          } else if (elapsed > 8500) {
            clearAutoPause();
          }
        }

        // Preserve saved metadata while the cold page is still loading
        setPlayback((prev) => {
          if (!next.hasTrack && prev?.hasTrack && !next.title) {
            return prev;
          }
          return next;
        });

        // Persist last song / playlist for reopening on next app launch (never overwrite a real track URL with bare homepage)
        if (next.hasTrack && next.url && isUrlForService(next.url, service)) {
          const prevSaved = lastSessionRef.current;
          const nextResumableUrl = isResumableMediaUrl(next.url, service)
            ? next.url
            : isResumableMediaUrl(prevSaved.lastUrl, service)
            ? prevSaved.lastUrl
            : next.url;
          const changed =
            prevSaved.lastUrl !== nextResumableUrl ||
            prevSaved.lastTitle !== next.title ||
            prevSaved.lastArtist !== next.artist ||
            prevSaved.lastArtwork !== next.artwork ||
            prevSaved.lastService !== service;
          if (changed) {
            const nextSession = {
              service,
              url: nextResumableUrl!,
              title: next.title || prevSaved.lastTitle,
              artist: next.artist || '',
              artwork: next.artwork || prevSaved.lastArtwork,
              duration: next.duration > 0 ? next.duration : prevSaved.lastDuration,
            };
            lastSessionRef.current = {
              ...prevSaved,
              lastService: nextSession.service,
              lastUrl: nextSession.url,
              lastTitle: nextSession.title,
              lastArtist: nextSession.artist,
              lastArtwork: nextSession.artwork,
              lastDuration: nextSession.duration,
            };
            savePrefs(lastSessionRef.current);
            onSaveSession?.(nextSession);
          }
        }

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
  }, [booted, service, applyVolumeToBrowser, clearAutoPause]);

  const handleChooseInitialService = useCallback(
    (chosen: MusicServiceId) => {
      autoPausePendingRef.current = false;
      onSelectService(chosen);
      setBooted(true);
      setDrawerOpen(true);
    },
    [onSelectService]
  );

  const handlePlayPause = useCallback(() => {
    if (!service) return;
    if (!booted) {
      autoPausePendingRef.current = false;
      setBooted(true);
      setDrawerOpen(true);
      return;
    }
    clearAutoPause();
    const br = browserRef.current;
    if (!br) {
      setDrawerOpen(true);
      return;
    }
    try {
      br.docShellIsActive = true;
    } catch {
      // ignore
    }
    allowMusicContainerAutoplay();
    sendMusicBrowserControl(br, 'toggle');
    setPlayback((prev) =>
      prev ? { ...prev, isPlaying: !prev.isPlaying } : prev
    );
  }, [service, booted, clearAutoPause]);

  const handlePrev = useCallback(() => {
    if (!booted || !browserRef.current) return;
    clearAutoPause();
    sendMusicBrowserControl(browserRef.current, 'prev');
  }, [booted, clearAutoPause]);

  const handleNext = useCallback(() => {
    if (!booted || !browserRef.current) return;
    clearAutoPause();
    sendMusicBrowserControl(browserRef.current, 'next');
  }, [booted, clearAutoPause]);

  const handleToggleDrawer = useCallback(() => {
    if (!service) return;
    if (!booted) {
      autoPausePendingRef.current = false;
      setBooted(true);
      setDrawerOpen(true);
      return;
    }
    setDrawerOpen((v) => !v);
  }, [service, booted]);

  const handleUnload = useCallback(() => {
    autoPausePendingRef.current = false;
    setDrawerOpen(false);
    setBooted(false);
    setPlayback(null);
  }, []);

  const handleToggleMute = useCallback(() => {
    userChangedVolRef.current = true;
    const nextMuted = !mutedRef.current;
    mutedRef.current = nextMuted;
    setMuted(nextMuted);
    applyVolumeToBrowser(volumeRef.current, nextMuted, true);
    onChangeVolume?.(volumeRef.current, nextMuted);
  }, [applyVolumeToBrowser, onChangeVolume]);

  const handleAdjustVolume = useCallback(
    (delta: number) => {
      userChangedVolRef.current = true;
      const baseVol = mutedRef.current && delta > 0 ? 0 : volumeRef.current;
      const nextVol = Math.max(0, Math.min(1, Math.round((baseVol + delta) * 100) / 100));
      const nextMuted = nextVol <= 0.001;
      volumeRef.current = nextVol;
      mutedRef.current = nextMuted;
      setVolume(nextVol);
      setMuted(nextMuted);
      applyVolumeToBrowser(nextVol, nextMuted, true);
      onChangeVolume?.(nextVol, nextMuted);
    },
    [applyVolumeToBrowser, onChangeVolume]
  );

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
      adjustVolume: (delta: number) => {
        handleAdjustVolume(delta);
      },
      toggleMute: () => {
        handleToggleMute();
      },
      toggleDrawer: () => {
        setMinimized(false);
        if (!serviceRef.current) return;
        handleToggleDrawer();
      },
      togglePill: () => {
        setMinimized((m) => !m);
      },
      getState: () => ({
        service: serviceRef.current,
        playing: Boolean(playback?.isPlaying),
        hasTrack: Boolean(playback?.hasTrack || playback?.title),
        title: playback?.title || '',
        artist: playback?.artist || '',
        artwork: playback?.artwork || '',
        volume: Math.round(volumeRef.current * 100),
        muted: Boolean(mutedRef.current),
        currentTime: Number(playback?.currentTime || 0),
        duration: Number(playback?.duration || 0),
      }),
    }),
    [handlePlayPause, handlePrev, handleNext, handleAdjustVolume, handleToggleMute, handleToggleDrawer, playback]
  );

  const handleVolumePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    const trackEl = e.currentTarget;

    const computeVol = (clientX: number) => {
      const rect = trackEl.getBoundingClientRect();
      if (rect.width <= 0) return volumeRef.current;
      return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    };

    const scheduleThrottledApply = () => {
      if (volThrottleTimerRef.current !== null) return;
      volThrottleTimerRef.current = window.setTimeout(() => {
        volThrottleTimerRef.current = null;
        applyVolumeToBrowser(volumeRef.current, mutedRef.current, false);
      }, 60);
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
      scheduleThrottledApply();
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
      userChangedVolRef.current = true;
      onChangeVolume?.(finalVol, finalMuted);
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
  const displayArtwork = playback?.artwork || '';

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
          onPointerDown={() => clearAutoPause()}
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
        <div
          className={`music-widget-minimized ${isPlaying ? 'playing' : ''}`}
          role="group"
          aria-label="Music Widget"
        >
          {service && (
            <button
              type="button"
              className="music-min-play-btn"
              onClick={(e) => {
                e.stopPropagation();
                handlePlayPause();
              }}
              title={isPlaying ? 'Pause' : 'Play'}
            >
              {isPlaying ? <Pause size={13} /> : <Play size={13} />}
            </button>
          )}
          <button
            type="button"
            className="music-min-expand"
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
        </div>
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
          {/* Keep blurred album art visible even when paused */}
          {displayArtwork && (
            <div
              className="music-artwork-bg visible"
              style={{
                backgroundImage: `url("${displayArtwork.replace(/"/g, '\\"')}")`,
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
              {displayArtwork ? (
                <img src={displayArtwork} alt="" draggable={false} />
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
