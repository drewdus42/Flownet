import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Image,
  Keyboard,
  Palette,
  RefreshCw,
  RotateCcw,
  Search,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react';
import {
  CanvasBackgroundSettings,
  HotkeyMap,
  MusicServiceId,
  RemappableAction,
  SearchEngineId,
} from '../types';
import { computeNewFrameDimensions } from '../utils/geometry';
import {
  DEFAULT_HOTKEYS,
  formatKeyboardEventToCombo,
  formatMouseEventToCombo,
  HOTKEY_METADATA,
} from '../utils/hotkeys';
import {
  APP_VERSION,
  detectPlatform,
  GITHUB_REPO,
  RELEASES_PAGE_URL,
  UpdateCheckResult,
} from '../utils/updater';
import {
  getStreamDeckPluginStatus,
  installStreamDeckPlugin,
  StreamDeckPluginStatus,
} from '../utils/nativeBridge';
import { SEARCH_ENGINES } from '../utils/url';
import { ChangelogView } from './UpdateModal';

interface SettingsModalProps {
  isOpen: boolean;
  background: CanvasBackgroundSettings;
  searchEngine: SearchEngineId;
  customSearchUrl: string;
  forceDarkSites: boolean;
  defaultFrameWidth: number;
  defaultFrameHeight: number;
  matchWindowAspectRatio: boolean;
  hideMinimap: boolean;
  hideMusicWidget: boolean;
  musicService: MusicServiceId | null;
  defaultSwitcherView: 'carousel' | 'grid';
  hotkeys: HotkeyMap;
  updateResult: UpdateCheckResult | null;
  checkingUpdates: boolean;
  onCheckForUpdates: () => void;
  onOpenUpdateModal: () => void;
  onDownloadUpdate: (update: UpdateCheckResult) => void;
  onOpenExternalUrl: (url: string) => void;
  onUpdateBackground: (patch: Partial<CanvasBackgroundSettings>) => void;
  onUpdateSearchEngine: (engine: SearchEngineId, customUrl?: string) => void;
  onUpdateDefaultFrameSize: (width: number, height: number) => void;
  onToggleMatchWindowAspectRatio: (enabled: boolean) => void;
  onToggleHideMinimap: (hidden: boolean) => void;
  onToggleHideMusicWidget: (hidden: boolean) => void;
  onUpdateMusicService: (service: MusicServiceId | null) => void;
  onStartWalkthrough: () => void;
  onUpdateDefaultSwitcherView: (view: 'carousel' | 'grid') => void;
  onToggleForceDarkSites: (enabled: boolean) => void;
  onUpdateHotkey: (action: RemappableAction, combo: string) => void;
  onResetHotkeys: () => void;
  onClose: () => void;
}

type SettingsTab = 'theme' | 'general' | 'hotkeys' | 'updates';

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  background,
  searchEngine,
  customSearchUrl,
  forceDarkSites,
  defaultFrameWidth,
  defaultFrameHeight,
  matchWindowAspectRatio,
  hideMinimap,
  hideMusicWidget,
  musicService,
  defaultSwitcherView,
  hotkeys,
  updateResult,
  checkingUpdates,
  onCheckForUpdates,
  onOpenUpdateModal,
  onDownloadUpdate,
  onOpenExternalUrl,
  onUpdateBackground,
  onUpdateSearchEngine,
  onUpdateDefaultFrameSize,
  onToggleMatchWindowAspectRatio,
  onToggleHideMinimap,
  onToggleHideMusicWidget,
  onUpdateMusicService,
  onStartWalkthrough,
  onUpdateDefaultSwitcherView,
  onToggleForceDarkSites,
  onUpdateHotkey,
  onResetHotkeys,
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsTab>('theme');
  const [recordingAction, setRecordingAction] = useState<RemappableAction | null>(null);
  const [sdStatus, setSdStatus] = useState<StreamDeckPluginStatus | null>(null);
  const [sdInstalling, setSdInstalling] = useState(false);
  const [sdMessage, setSdMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!isOpen || activeTab !== 'hotkeys') return;
    let cancelled = false;
    void getStreamDeckPluginStatus().then((st) => {
      if (!cancelled) setSdStatus(st);
    });
    return () => {
      cancelled = true;
    };
  }, [isOpen, activeTab]);
  const [widthDraft, setWidthDraft] = useState<string>(String(defaultFrameWidth));
  const [heightDraft, setHeightDraft] = useState<string>(String(defaultFrameHeight));

  useEffect(() => {
    setWidthDraft(String(defaultFrameWidth));
  }, [defaultFrameWidth]);

  useEffect(() => {
    setHeightDraft(String(defaultFrameHeight));
  }, [defaultFrameHeight]);

  const commitFrameSize = (rawW: string, rawH: string) => {
    const parsedW = parseInt(rawW, 10);
    const parsedH = parseInt(rawH, 10);
    const nextW = Number.isFinite(parsedW)
      ? Math.min(3840, Math.max(360, parsedW))
      : defaultFrameWidth;
    const nextH = Number.isFinite(parsedH)
      ? Math.min(2160, Math.max(280, parsedH))
      : defaultFrameHeight;
    setWidthDraft(String(nextW));
    setHeightDraft(String(nextH));
    onUpdateDefaultFrameSize(nextW, nextH);
  };

  useEffect(() => {
    if (!recordingAction) return;
    let backtickHeld = false;
    const onKeyDown = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.key === 'Escape') {
        setRecordingAction(null);
        return;
      }
      if ((e.key === '`' || e.code === 'Backquote') && !e.ctrlKey && !e.altKey && !e.metaKey && !e.shiftKey) {
        backtickHeld = true;
        return;
      }
      const combo = formatKeyboardEventToCombo(e, backtickHeld);
      if (combo) {
        onUpdateHotkey(recordingAction, combo);
        setRecordingAction(null);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === '`' || e.code === 'Backquote') {
        backtickHeld = false;
      }
    };
    const onMouseDown = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4 || e.button === 1) {
        e.preventDefault();
        e.stopPropagation();
        const combo = formatMouseEventToCombo(e);
        if (combo) {
          onUpdateHotkey(recordingAction, combo);
          setRecordingAction(null);
        }
      }
    };
    const onAuxClick = (e: MouseEvent) => {
      if (e.button === 3 || e.button === 4) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    window.addEventListener('mousedown', onMouseDown, true);
    window.addEventListener('auxclick', onAuxClick, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
      window.removeEventListener('mousedown', onMouseDown, true);
      window.removeEventListener('auxclick', onAuxClick, true);
    };
  }, [recordingAction, onUpdateHotkey]);

  if (!isOpen) return null;

  const handleImageUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        onUpdateBackground({ mode: 'image', imageUrl: reader.result });
      }
    };
    reader.readAsDataURL(file);
  };

  return (
    <div
      className="modal-backdrop"
      onPointerDown={() => {
        setRecordingAction(null);
        onClose();
      }}
    >
      <div className="settings-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <Sliders size={17} />
            <h2>Flownet Settings</h2>
          </div>
          <button
            className="frame-btn"
            onClick={() => {
              setRecordingAction(null);
              onClose();
            }}
          >
            <X size={17} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            className={`settings-tab-btn ${activeTab === 'theme' ? 'active' : ''}`}
            onClick={() => setActiveTab('theme')}
          >
            <Palette size={14} />
            <span>Theme</span>
          </button>
          <button
            className={`settings-tab-btn ${activeTab === 'general' ? 'active' : ''}`}
            onClick={() => setActiveTab('general')}
          >
            <Search size={14} />
            <span>General</span>
          </button>
          <button
            className={`settings-tab-btn ${activeTab === 'hotkeys' ? 'active' : ''}`}
            onClick={() => setActiveTab('hotkeys')}
          >
            <Keyboard size={14} />
            <span>Hotkeys</span>
          </button>
          <button
            className={`settings-tab-btn ${activeTab === 'updates' ? 'active' : ''}`}
            onClick={() => setActiveTab('updates')}
          >
            <Download size={14} />
            <span>Updates</span>
            {updateResult?.status === 'update-available' && (
              <span className="settings-update-dot" aria-label="Update available" />
            )}
          </button>
        </div>

        <div className="settings-body">
          {activeTab === 'theme' && (
            <div className="settings-section">
              <div className="setting-group">
                <label className="setting-label">Canvas Background</label>
                <div className="segmented-control three-col">
                  <button
                    className={background.mode === 'default' ? 'active' : ''}
                    onClick={() => onUpdateBackground({ mode: 'default' })}
                  >
                    Default Dark
                  </button>
                  <button
                    className={background.mode === 'image' ? 'active' : ''}
                    onClick={() => onUpdateBackground({ mode: 'image' })}
                  >
                    <Image size={14} />
                    <span>Image</span>
                  </button>
                  <button
                    className={background.mode === 'mica' ? 'active' : ''}
                    onClick={() =>
                      onUpdateBackground(
                        background.mode === 'mica'
                          ? { mode: 'mica', micaStyle: 'acrylic' }
                          : {
                              mode: 'mica',
                              micaStyle: 'acrylic',
                              blurPx: 6,
                              overlayHue: 250,
                              overlaySaturation: 60,
                              overlayLightness: 0,
                              overlayAlpha: 0.79,
                            }
                      )
                    }
                  >
                    <Sparkles size={14} />
                    <span>Glass / Acrylic</span>
                  </button>
                </div>
              </div>

              {background.mode === 'image' && (
                <div className="setting-group">
                  <label className="setting-label">Image URL or Upload</label>
                  <div className="image-input-row">
                    <input
                      type="text"
                      className="text-input"
                      value={background.imageUrl}
                      onChange={(e) => onUpdateBackground({ imageUrl: e.target.value })}
                      placeholder="https://... or upload local image"
                    />
                    <label className="btn-ghost-sm" style={{ cursor: 'pointer' }}>
                      Upload
                      <input type="file" accept="image/*" hidden onChange={handleImageUpload} />
                    </label>
                  </div>
                </div>
              )}

              <div className="setting-group">
                <div className="slider-hdr">
                  <label className="setting-label">Background Blur</label>
                  <span>{background.blurPx}px</span>
                </div>
                <input
                  type="range"
                  min={0}
                  max={24}
                  value={background.blurPx}
                  onChange={(e) => onUpdateBackground({ blurPx: Number(e.target.value) })}
                />
              </div>

              <div className="setting-group">
                <div className="slider-hdr">
                  <label className="setting-label">HSL Color Overlay</label>
                  <span
                    className="hsl-chip"
                    style={{
                      background: `hsla(${background.overlayHue}, ${background.overlaySaturation}%, ${background.overlayLightness}%, ${background.overlayAlpha})`,
                    }}
                  />
                </div>
                <div className="hsl-sliders">
                  <div className="hsl-row">
                    <span>Hue ({background.overlayHue}°)</span>
                    <input
                      type="range"
                      min={0}
                      max={360}
                      value={background.overlayHue}
                      onChange={(e) =>
                        onUpdateBackground({ overlayHue: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="hsl-row">
                    <span>Saturation ({background.overlaySaturation}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={background.overlaySaturation}
                      onChange={(e) =>
                        onUpdateBackground({ overlaySaturation: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="hsl-row">
                    <span>Lightness ({background.overlayLightness}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={background.overlayLightness}
                      onChange={(e) =>
                        onUpdateBackground({ overlayLightness: Number(e.target.value) })
                      }
                    />
                  </div>
                  <div className="hsl-row">
                    <span>Opacity ({Math.round(background.overlayAlpha * 100)}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={95}
                      value={Math.round(background.overlayAlpha * 100)}
                      onChange={(e) =>
                        onUpdateBackground({ overlayAlpha: Number(e.target.value) / 100 })
                      }
                    />
                  </div>
                </div>
              </div>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={background.showDotGrid}
                  onChange={(e) => onUpdateBackground({ showDotGrid: e.target.checked })}
                />
                <span>Show Dot Grid overlay on top</span>
              </label>

              <label className="checkbox-row">
                <input
                  type="checkbox"
                  checked={forceDarkSites}
                  onChange={(e) => onToggleForceDarkSites(e.target.checked)}
                />
                <span>Force vector-sharp Dark Mode on light websites</span>
              </label>
            </div>
          )}

          {activeTab === 'general' && (
            <div className="settings-section">
              <div className="setting-group">
                <label className="setting-label">Default Search Engine</label>
                <div className="engine-grid">
                  {(Object.keys(SEARCH_ENGINES) as SearchEngineId[]).map((id) => (
                    <button
                      key={id}
                      className={`engine-btn ${searchEngine === id ? 'active' : ''}`}
                      onClick={() => onUpdateSearchEngine(id, customSearchUrl)}
                    >
                      {SEARCH_ENGINES[id].label}
                    </button>
                  ))}
                </div>
              </div>

              {searchEngine === 'custom' && (
                <div className="setting-group">
                  <label className="setting-label">Custom Search URL (%s for query)</label>
                  <input
                    type="text"
                    className="text-input"
                    value={customSearchUrl}
                    onChange={(e) => onUpdateSearchEngine('custom', e.target.value)}
                    placeholder="https://example.com/search?q=%s"
                  />
                </div>
              )}

              <div className="setting-group">
                <label className="setting-label">Default New Frame Size (px)</label>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div style={{ flex: 1 }}>
                    <span className="setting-help" style={{ display: 'block', marginBottom: 4 }}>
                      Width (px)
                    </span>
                    <input
                      type="number"
                      min={360}
                      max={3840}
                      step={10}
                      className="text-input"
                      value={widthDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setWidthDraft(raw);
                        const v = parseInt(raw, 10);
                        if (Number.isFinite(v) && v >= 360 && v <= 3840) {
                          onUpdateDefaultFrameSize(v, defaultFrameHeight);
                        }
                      }}
                      onBlur={() => commitFrameSize(widthDraft, heightDraft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitFrameSize(widthDraft, heightDraft);
                        }
                      }}
                    />
                  </div>
                  <span style={{ color: '#7b8194', paddingTop: 18 }}>×</span>
                  <div style={{ flex: 1 }}>
                    <span className="setting-help" style={{ display: 'block', marginBottom: 4 }}>
                      Height (px)
                    </span>
                    <input
                      type="number"
                      min={280}
                      max={2160}
                      step={10}
                      className="text-input"
                      value={heightDraft}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setHeightDraft(raw);
                        const v = parseInt(raw, 10);
                        if (Number.isFinite(v) && v >= 280 && v <= 2160) {
                          onUpdateDefaultFrameSize(defaultFrameWidth, v);
                        }
                      }}
                      onBlur={() => commitFrameSize(widthDraft, heightDraft)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          commitFrameSize(widthDraft, heightDraft);
                        }
                      }}
                    />
                  </div>
                </div>
                <div className="engine-grid" style={{ marginTop: 10 }}>
                  {[
                    [1280, 720],
                    [1600, 900],
                    [1920, 1080],
                    [2560, 1440],
                  ].map(([w, h]) => (
                    <button
                      key={`${w}x${h}`}
                      type="button"
                      className={`engine-btn ${
                        defaultFrameWidth === w && defaultFrameHeight === h ? 'active' : ''
                      }`}
                      onClick={() => onUpdateDefaultFrameSize(w, h)}
                    >
                      {w} × {h}
                    </button>
                  ))}
                </div>
                <label className="checkbox-row" style={{ marginTop: 12 }}>
                  <input
                    type="checkbox"
                    checked={matchWindowAspectRatio}
                    onChange={(e) => onToggleMatchWindowAspectRatio(e.target.checked)}
                  />
                  <span>Open new frames in the aspect ratio of the main app window</span>
                </label>
                {matchWindowAspectRatio && (() => {
                  const winW = Math.round(window.innerWidth || 1440);
                  const winH = Math.round(window.innerHeight || 900);
                  const preview = computeNewFrameDimensions(
                    defaultFrameWidth,
                    defaultFrameHeight,
                    true,
                    winW,
                    winH
                  );
                  return (
                    <span className="setting-help" style={{ display: 'block', marginTop: 6 }}>
                      Current window: {winW} × {winH} → new frames open at {preview.width} × {preview.height}px
                    </span>
                  );
                })()}
              </div>

              <div className="setting-group">
                <label className="setting-label">Canvas HUD</label>
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={hideMinimap}
                    onChange={(e) => onToggleHideMinimap(e.target.checked)}
                  />
                  <span>Hide minimap</span>
                </label>
                <label className="checkbox-row" style={{ marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={hideMusicWidget}
                    onChange={(e) => onToggleHideMusicWidget(e.target.checked)}
                  />
                  <span>Disable music widget (YouTube Music / Spotify)</span>
                </label>
                {!hideMusicWidget && (
                  <div style={{ marginTop: 10 }}>
                    <span className="setting-help" style={{ display: 'block', marginBottom: 6 }}>
                      Music Widget Service
                    </span>
                    <div className="segmented-control">
                      <button
                        type="button"
                        className={musicService === null ? 'active' : ''}
                        onClick={() => onUpdateMusicService(null)}
                      >
                        Ask
                      </button>
                      <button
                        type="button"
                        className={musicService === 'youtube-music' ? 'active' : ''}
                        onClick={() => onUpdateMusicService('youtube-music')}
                      >
                        YouTube Music
                      </button>
                      <button
                        type="button"
                        className={musicService === 'spotify' ? 'active' : ''}
                        onClick={() => onUpdateMusicService('spotify')}
                      >
                        Spotify
                      </button>
                    </div>
                  </div>
                )}
              </div>

              <div className="setting-block">
                <label className="setting-label">Default Frame Switcher View (Ctrl+Tab)</label>
                <div className="segmented-control">
                  <button
                    type="button"
                    className={defaultSwitcherView === 'carousel' ? 'active' : ''}
                    onClick={() => onUpdateDefaultSwitcherView('carousel')}
                  >
                    Carousel
                  </button>
                  <button
                    type="button"
                    className={defaultSwitcherView === 'grid' ? 'active' : ''}
                    onClick={() => onUpdateDefaultSwitcherView('grid')}
                  >
                    Grid
                  </button>
                </div>
                <span className="setting-help">
                  Press Tab while the frame switcher is open to flip between Carousel and Grid.
                </span>
              </div>

              <div className="setting-group" style={{ marginTop: 14 }}>
                <label className="setting-label">Getting Started</label>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={onStartWalkthrough}
                >
                  <Sparkles size={13} />
                  <span>Launch Interactive Walkthrough</span>
                </button>
              </div>
            </div>
          )}

          {activeTab === 'hotkeys' && (
            <div className="settings-section">
              <div className="sd-install-card">
                <div className="sd-install-info">
                  <div className="sd-install-title-row">
                    <span className="sd-install-title">Elgato Stream Deck Plugin</span>
                    {sdStatus?.supported && (
                      <span
                        className={`sd-status-pill ${sdStatus.installed ? 'installed' : ''}`}
                      >
                        {sdStatus.installed ? 'Installed' : 'Not installed'}
                      </span>
                    )}
                  </div>
                  <span className="setting-help">
                    4 dials (Canvas, Tabs, Volume, Transport) &amp; 17 icon buttons over localhost.
                  </span>
                  {sdMessage && (
                    <span className={`sd-install-msg ${sdMessage.ok ? 'ok' : 'err'}`}>
                      {sdMessage.text}
                    </span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn-primary-sm"
                  disabled={sdInstalling || sdStatus?.supported === false}
                  onClick={() => {
                    setSdInstalling(true);
                    setSdMessage(null);
                    void installStreamDeckPlugin().then((res) => {
                      setSdInstalling(false);
                      setSdMessage({ ok: res.ok, text: res.message });
                      void getStreamDeckPluginStatus().then(setSdStatus);
                    });
                  }}
                >
                  <Download size={13} />
                  <span>
                    {sdInstalling
                      ? 'Installing…'
                      : sdStatus?.installed
                      ? 'Reinstall / Update Plugin'
                      : 'Install Stream Deck Plugin'}
                  </span>
                </button>
              </div>
              <div className="hotkeys-hdr">
                <span className="setting-help">
                  Click any binding and press a new key combo or mouse button (e.g. MB4 / MB5). Press Esc to cancel.
                </span>
                <button className="btn-ghost-sm" onClick={onResetHotkeys}>
                  <RotateCcw size={13} />
                  <span>Reset Defaults</span>
                </button>
              </div>
              <div className="hotkeys-list">
                {HOTKEY_METADATA.map((meta) => {
                  const isRec = recordingAction === meta.action;
                  return (
                    <div key={meta.action} className="hotkey-row">
                      <div>
                        <div className="hotkey-label">{meta.label}</div>
                        <div className="hotkey-desc">{meta.description}</div>
                      </div>
                      <button
                        className={`hotkey-bind-btn ${isRec ? 'recording' : ''}`}
                        onClick={() => setRecordingAction(isRec ? null : meta.action)}
                      >
                        {isRec
                          ? 'Press key or mouse button...'
                          : hotkeys[meta.action] || DEFAULT_HOTKEYS[meta.action]}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'updates' && (
            <div className="settings-section">
              <div className="update-settings-card">
                <div className="update-settings-top">
                  <div>
                    <div className="update-settings-app">Flownet Spatial Canvas Browser</div>
                    <div className="update-settings-meta">
                      Installed version <strong>v{APP_VERSION}</strong> ·{' '}
                      {detectPlatform() === 'windows'
                        ? 'Windows'
                        : detectPlatform() === 'macos'
                        ? 'macOS'
                        : 'Linux'}{' '}
                      · <code>{GITHUB_REPO}</code>
                    </div>
                  </div>
                  <button
                    type="button"
                    className="btn-accent-sm"
                    disabled={checkingUpdates}
                    onClick={onCheckForUpdates}
                  >
                    <RefreshCw
                      size={13}
                      className={checkingUpdates ? 'spin-icon' : ''}
                    />
                    <span>{checkingUpdates ? 'Checking...' : 'Check for Updates'}</span>
                  </button>
                </div>

                {!updateResult && !checkingUpdates && (
                  <div className="update-status-row neutral">
                    <span>Click &ldquo;Check for Updates&rdquo; to check GitHub Releases for a newer version.</span>
                  </div>
                )}

                {updateResult?.status === 'up-to-date' && (
                  <div className="update-status-row ok">
                    <CheckCircle2 size={16} />
                    <div>
                      <strong>You&apos;re up to date!</strong>
                      <div className="update-status-sub">
                        Latest release is v{updateResult.latestVersion} · Checked{' '}
                        {new Date(updateResult.checkedAt).toLocaleTimeString()}
                      </div>
                    </div>
                  </div>
                )}

                {updateResult?.status === 'error' && (
                  <div className="update-status-row err">
                    <AlertCircle size={16} />
                    <div style={{ flex: 1 }}>
                      <strong>Couldn&apos;t check for updates</strong>
                      <div className="update-status-sub">{updateResult.error}</div>
                    </div>
                    <button
                      type="button"
                      className="btn-ghost-sm"
                      onClick={() => onOpenExternalUrl(RELEASES_PAGE_URL)}
                    >
                      <ExternalLink size={13} />
                      <span>Releases</span>
                    </button>
                  </div>
                )}

                {updateResult?.status === 'update-available' && (
                  <div className="update-available-panel">
                    <div className="update-available-hdr">
                      <div className="update-available-title">
                        <Sparkles size={15} className="update-sparkle-icon" />
                        <span>
                          New version available: <strong>v{updateResult.latestVersion}</strong>
                        </span>
                      </div>
                      <div className="update-available-actions">
                        <button
                          type="button"
                          className="btn-ghost-sm"
                          onClick={onOpenUpdateModal}
                        >
                          <span>Full Prompt</span>
                        </button>
                        <button
                          type="button"
                          className="btn-accent-sm"
                          onClick={() => onDownloadUpdate(updateResult)}
                        >
                          <Download size={13} />
                          <span>Download Update</span>
                        </button>
                      </div>
                    </div>
                    <div className="update-settings-changelog">
                      <ChangelogView markdown={updateResult.changelog} />
                    </div>
                  </div>
                )}
              </div>

              <div className="update-settings-links">
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => onOpenExternalUrl(RELEASES_PAGE_URL)}
                >
                  <ExternalLink size={13} />
                  <span>Open GitHub Releases Page</span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
