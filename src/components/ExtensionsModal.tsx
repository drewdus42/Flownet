import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  Download,
  ExternalLink,
  FolderOpen,
  Globe,
  Pin,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { BrowserExtensionInfo, DetectedBrowserExtension } from '../types';
import {
  addBrowserExtension,
  detectBrowserExtensions,
  installStoreExtension,
  listBrowserExtensions,
  pickExtensionFolder,
  removeBrowserExtension,
  setBrowserExtensionEnabled,
} from '../utils/nativeBridge';

interface ExtensionsModalProps {
  isOpen: boolean;
  pinnedExtensionIds: string[];
  onTogglePinExtension: (extId: string) => void;
  onOpenStoreUrl: (url: string) => void;
  onOpenExtensionPage: (ext: BrowserExtensionInfo, url: string) => void;
  onExtensionsChanged: (list: BrowserExtensionInfo[]) => void;
  onClose: () => void;
}

export const ExtensionsModal: React.FC<ExtensionsModalProps> = ({
  isOpen,
  pinnedExtensionIds,
  onTogglePinExtension,
  onOpenStoreUrl,
  onOpenExtensionPage,
  onExtensionsChanged,
  onClose,
}) => {
  const [extensions, setExtensions] = useState<BrowserExtensionInfo[]>([]);
  const [detected, setDetected] = useState<DetectedBrowserExtension[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showPathInput, setShowPathInput] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [storeInput, setStoreInput] = useState('');
  const [activeTab, setActiveTab] = useState<'installed' | 'import'>('installed');
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [extList, detectedList] = await Promise.all([
        listBrowserExtensions(),
        detectBrowserExtensions(),
      ]);
      setExtensions(extList);
      setDetected(detectedList);
      onExtensionsChanged(extList);
    } finally {
      setLoading(false);
    }
  }, [onExtensionsChanged]);

  useEffect(() => {
    if (!isOpen) return;
    setStatus(null);
    void refresh();
  }, [isOpen, refresh]);

  const installedIds = useMemo(() => new Set(extensions.map((e) => e.id)), [extensions]);
  const installedPaths = useMemo(
    () => new Set(extensions.map((e) => e.path.toLowerCase()).filter(Boolean)),
    [extensions]
  );

  const filteredExtensions = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return extensions;
    return extensions.filter(
      (e) =>
        e.name.toLowerCase().includes(q) ||
        e.id.toLowerCase().includes(q) ||
        e.description.toLowerCase().includes(q)
    );
  }, [extensions, search]);

  const filteredDetected = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return detected;
    return detected.filter(
      (d) =>
        d.name.toLowerCase().includes(q) ||
        d.browser.toLowerCase().includes(q) ||
        d.description.toLowerCase().includes(q)
    );
  }, [detected, search]);

  if (!isOpen) return null;

  const handleInstallPath = async (folderPath: string, keyId?: string) => {
    setBusyId(keyId || '__install__');
    setStatus(null);
    try {
      const res = await addBrowserExtension(folderPath);
      if (res.ok && res.extension) {
        setStatus({
          kind: 'ok',
          text: `Loaded "${res.extension.name}". Reload open frames to apply.`,
        });
        setManualPath('');
        setShowPathInput(false);
        await refresh();
      } else {
        setStatus({
          kind: 'err',
          text: res.error || 'Could not load unpacked extension.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleBrowseFolder = async () => {
    setStatus(null);
    const folder = await pickExtensionFolder();
    if (folder) {
      await handleInstallPath(folder);
    }
  };

  const handleInstallFromStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeInput.trim()) return;
    setBusyId('__store__');
    setStatus({ kind: 'ok', text: 'Downloading & unpacking extension from Web Store...' });
    try {
      const res = await installStoreExtension(storeInput.trim());
      if (res.ok && res.extension) {
        setStatus({
          kind: 'ok',
          text: `Installed "${res.extension.name}"! Reload open frames to activate.`,
        });
        setStoreInput('');
        setActiveTab('installed');
        await refresh();
      } else {
        setStatus({
          kind: 'err',
          text: res.error || 'Could not download or unpack extension from Web Store.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleToggleEnabled = async (ext: BrowserExtensionInfo) => {
    setBusyId(ext.id);
    setStatus(null);
    try {
      const nextEnabled = !ext.enabled;
      const res = await setBrowserExtensionEnabled(ext.id, nextEnabled);
      if (res.ok) {
        setExtensions((prev) => {
          const next = prev.map((item) =>
            item.id === ext.id ? { ...item, enabled: nextEnabled } : item
          );
          onExtensionsChanged(next);
          return next;
        });
      } else {
        setStatus({
          kind: 'err',
          text: res.error || `Failed to ${nextEnabled ? 'enable' : 'disable'} ${ext.name}.`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (ext: BrowserExtensionInfo) => {
    setBusyId(ext.id);
    setStatus(null);
    try {
      const res = await removeBrowserExtension(ext.id);
      if (res.ok) {
        setExtensions((prev) => {
          const next = prev.filter((item) => item.id !== ext.id);
          onExtensionsChanged(next);
          return next;
        });
        setStatus({ kind: 'ok', text: `Removed "${ext.name}".` });
      } else {
        setStatus({
          kind: 'err',
          text: res.error || `Failed to remove ${ext.name}.`,
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="extensions-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <Puzzle size={17} />
            <h2>Extensions Manager</h2>
            <span className="pill-count">{extensions.length}</span>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              className="frame-btn"
              onClick={() => void refresh()}
              title="Refresh extensions"
              disabled={loading}
            >
              <RefreshCw size={15} />
            </button>
            <button className="frame-btn" onClick={onClose}>
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="settings-tabs">
          <button
            className={`settings-tab-btn ${activeTab === 'installed' ? 'active' : ''}`}
            onClick={() => setActiveTab('installed')}
          >
            <Puzzle size={14} />
            <span>Installed ({extensions.length})</span>
          </button>
          <button
            className={`settings-tab-btn ${activeTab === 'import' ? 'active' : ''}`}
            onClick={() => setActiveTab('import')}
          >
            <Download size={14} />
            <span>From Installed Browsers ({detected.length})</span>
          </button>
        </div>

        <div className="extensions-body">
          <form className="ext-store-bar" onSubmit={(e) => void handleInstallFromStore(e)}>
            <Globe size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              type="text"
              className="ext-store-input"
              value={storeInput}
              onChange={(e) => setStoreInput(e.target.value)}
              placeholder="Paste Chrome Web Store / Edge Add-ons URL or 32-char Extension ID..."
            />
            <button
              type="submit"
              className="btn-accent-sm"
              disabled={busyId === '__store__' || !storeInput.trim()}
            >
              <Download size={13} />
              <span>{busyId === '__store__' ? 'Installing...' : 'Install'}</span>
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              title="Open Chrome Web Store on Canvas"
              onClick={() => {
                onOpenStoreUrl('https://chromewebstore.google.com');
                onClose();
              }}
            >
              <ExternalLink size={13} />
              <span>Web Store</span>
            </button>
          </form>

          <div className="bm-toolbar">
            <div className="bm-search-box">
              <Search size={14} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  activeTab === 'installed'
                    ? 'Filter installed extensions...'
                    : 'Filter Chrome / Edge / Brave extensions...'
                }
              />
            </div>
            <button
              className="btn-ghost-sm"
              onClick={() => setShowPathInput((v) => !v)}
              title="Paste an unpacked extension folder path"
            >
              <Plus size={14} />
              <span>By Path</span>
            </button>
            <button
              className="btn-accent-sm"
              onClick={() => void handleBrowseFolder()}
              disabled={busyId === '__install__'}
            >
              <FolderOpen size={14} />
              <span>Load Unpacked...</span>
            </button>
          </div>

          {showPathInput && (
            <form
              className="bm-add-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!manualPath.trim()) return;
                void handleInstallPath(manualPath.trim());
              }}
            >
              <input
                type="text"
                className="text-input"
                value={manualPath}
                onChange={(e) => setManualPath(e.target.value)}
                placeholder="C:\path\to\unpacked-extension (folder with manifest.json)"
                autoFocus
              />
              <button
                type="submit"
                className="btn-accent-sm"
                disabled={busyId === '__install__' || !manualPath.trim()}
              >
                Load
              </button>
            </form>
          )}

          {status && (
            <div className={`ext-status-banner ${status.kind === 'err' ? 'error' : ''}`}>
              {status.text}
            </div>
          )}

          {activeTab === 'installed' ? (
            <div className="ext-list">
              {loading && extensions.length === 0 ? (
                <div className="bm-empty">Loading WebView2 extensions...</div>
              ) : filteredExtensions.length === 0 ? (
                <div className="bm-empty">
                  {extensions.length === 0
                    ? 'No extensions installed yet. Click "Load Unpacked..." to add any unpacked Chrome/Edge extension folder (with manifest.json), or switch to "From Installed Browsers" to import extensions already installed in Chrome or Edge.'
                    : 'No installed extensions match your filter.'}
                </div>
              ) : (
                filteredExtensions.map((ext) => {
                  const isBusy = busyId === ext.id;
                  const isPinned = pinnedExtensionIds.includes(ext.id);
                  const hasUi = Boolean(ext.popupUrl || ext.optionsUrl);
                  return (
                    <div
                      key={ext.id}
                      className={`ext-card ${ext.enabled ? '' : 'disabled'}`}
                    >
                      <div className="ext-card-icon">
                        {ext.iconDataUrl ? (
                          <img src={ext.iconDataUrl} alt="" className="ext-card-icon-img" />
                        ) : (
                          <Puzzle size={16} />
                        )}
                      </div>
                      <div className="ext-card-info">
                        <div className="ext-card-title-row">
                          <span className="ext-card-name">{ext.name}</span>
                          {ext.version && <span className="ext-version-pill">v{ext.version}</span>}
                          <span className={`ext-state-pill ${ext.enabled ? 'on' : 'off'}`}>
                            {ext.enabled ? 'Enabled' : 'Disabled'}
                          </span>
                        </div>
                        {ext.description && (
                          <div className="ext-card-desc">{ext.description}</div>
                        )}
                        <div className="ext-card-meta">
                          {hasUi
                            ? isPinned
                              ? 'Pinned to frame toolbar · click its icon on any frame'
                              : 'Unpinned · check Pin to show on every frame toolbar'
                            : 'Runs automatically on web pages (reload open frames)'}
                        </div>
                      </div>
                      <div className="ext-card-actions">
                        {hasUi && (
                          <label
                            className={`ext-pin-toggle ${isPinned ? 'pinned' : ''}`}
                            title="Pin button to every frame toolbar"
                          >
                            <input
                              type="checkbox"
                              checked={isPinned}
                              onChange={() => onTogglePinExtension(ext.id)}
                            />
                            <Pin size={12} />
                            <span>Pin</span>
                          </label>
                        )}
                        {ext.enabled && ext.popupUrl && (
                          <button
                            className="btn-accent-sm"
                            onClick={() => {
                              onOpenExtensionPage(ext, ext.popupUrl!);
                              onClose();
                            }}
                            title={`Open ${ext.name} popup`}
                          >
                            <ExternalLink size={13} />
                            <span>Open</span>
                          </button>
                        )}
                        {ext.enabled && ext.optionsUrl && (
                          <button
                            className="frame-btn"
                            onClick={() => {
                              onOpenExtensionPage(ext, ext.optionsUrl!);
                              onClose();
                            }}
                            title={`${ext.name} Options`}
                          >
                            <Settings size={14} />
                          </button>
                        )}
                        <button
                          type="button"
                          role="switch"
                          aria-checked={ext.enabled}
                          className={`ext-toggle ${ext.enabled ? 'on' : ''}`}
                          disabled={isBusy}
                          onClick={() => void handleToggleEnabled(ext)}
                          title={ext.enabled ? 'Disable extension' : 'Enable extension'}
                        >
                          <span className="ext-toggle-thumb" />
                        </button>
                        <button
                          className="frame-btn danger"
                          disabled={isBusy}
                          onClick={() => void handleRemove(ext)}
                          title="Remove extension"
                        >
                          <Trash2 size={14} />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          ) : (
            <div className="ext-list">
              {filteredDetected.length === 0 ? (
                <div className="bm-empty">
                  No unpacked extensions detected in Chrome, Edge, Brave, or Vivaldi profiles.
                </div>
              ) : (
                filteredDetected.map((item) => {
                  const key = `${item.browser}:${item.extId}`;
                  const alreadyLoaded =
                    installedIds.has(item.extId) ||
                    installedPaths.has(item.path.toLowerCase());
                  const isBusy = busyId === key;
                  return (
                    <div key={key} className="ext-card">
                      <div className="ext-card-icon">
                        <Puzzle size={16} />
                      </div>
                      <div className="ext-card-info">
                        <div className="ext-card-title-row">
                          <span className="ext-card-name">{item.name}</span>
                          {item.version && <span className="ext-version-pill">v{item.version}</span>}
                          <span className="ext-browser-pill">{item.browser}</span>
                        </div>
                        {item.description && (
                          <div className="ext-card-desc">{item.description}</div>
                        )}
                        <div className="ext-card-meta">{item.path}</div>
                      </div>
                      <div className="ext-card-actions">
                        {alreadyLoaded ? (
                          <span className="ext-installed-badge">
                            <Check size={13} />
                            <span>Installed</span>
                          </span>
                        ) : (
                          <button
                            className="btn-accent-sm"
                            disabled={isBusy}
                            onClick={() => void handleInstallPath(item.path, key)}
                          >
                            <Download size={13} />
                            <span>{isBusy ? 'Loading...' : 'Install'}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
