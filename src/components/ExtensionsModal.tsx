import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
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
import { BrowserExtensionInfo } from '../types';
import {
  addBrowserExtension,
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
  onOpenExtensionOptions: (ext: BrowserExtensionInfo, url: string) => void;
  onExtensionsChanged: (list: BrowserExtensionInfo[]) => void;
  onClose: () => void;
}

export const ExtensionsModal: React.FC<ExtensionsModalProps> = ({
  isOpen,
  pinnedExtensionIds,
  onTogglePinExtension,
  onOpenStoreUrl,
  onOpenExtensionOptions,
  onExtensionsChanged,
  onClose,
}) => {
  const [extensions, setExtensions] = useState<BrowserExtensionInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [showPathInput, setShowPathInput] = useState(false);
  const [manualPath, setManualPath] = useState('');
  const [storeInput, setStoreInput] = useState('');
  const [status, setStatus] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const extList = await listBrowserExtensions();
      setExtensions(extList);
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

  if (!isOpen) return null;

  const handleInstallPath = async (filePath: string, keyId?: string) => {
    setBusyId(keyId || '__install__');
    setStatus(null);
    try {
      const res = await addBrowserExtension(filePath);
      if (res.ok) {
        setStatus({
          kind: 'ok',
          text: res.extension
            ? `Installed "${res.extension.name}". Use the 🧩 button on any frame to run it on that page.`
            : 'Extension installed. Use the 🧩 button on any frame to run it on that page.',
        });
        setManualPath('');
        setShowPathInput(false);
        await refresh();
      } else {
        setStatus({
          kind: 'err',
          text: res.error || 'Could not load extension.',
        });
      }
    } finally {
      setBusyId(null);
    }
  };

  const handleBrowseFile = async () => {
    setStatus(null);
    const chosen = await pickExtensionFolder();
    if (chosen) {
      await handleInstallPath(chosen);
    }
  };

  const handleInstallFromStore = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!storeInput.trim()) return;
    setBusyId('__store__');
    setStatus({ kind: 'ok', text: 'Downloading & installing extension from Firefox Add-ons...' });
    try {
      const res = await installStoreExtension(storeInput.trim());
      if (res.ok) {
        setStatus({
          kind: 'ok',
          text: res.extension
            ? `Installed "${res.extension.name}"! Access it from any frame's 🧩 button.`
            : 'Extension installed! Access it from any frame\'s 🧩 button.',
        });
        setStoreInput('');
        await refresh();
      } else {
        setStatus({
          kind: 'err',
          text: res.error || 'Could not install extension from Firefox Add-ons.',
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

        <div className="extensions-body">
          <form className="ext-store-bar" onSubmit={(e) => void handleInstallFromStore(e)}>
            <Globe size={14} style={{ color: 'var(--text-muted)', flexShrink: 0 }} />
            <input
              type="text"
              className="ext-store-input"
              value={storeInput}
              onChange={(e) => setStoreInput(e.target.value)}
              placeholder="Paste addons.mozilla.org URL, add-on slug (e.g. ublock-origin), or .xpi URL..."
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
              title="Browse Firefox Add-ons on Canvas"
              onClick={() => {
                onOpenStoreUrl('https://addons.mozilla.org/en-US/firefox/');
                onClose();
              }}
            >
              <ExternalLink size={13} />
              <span>Add-ons Store</span>
            </button>
          </form>

          <div className="bm-toolbar">
            <div className="bm-search-box">
              <Search size={14} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Filter installed extensions..."
              />
            </div>
            <button
              className="btn-ghost-sm"
              onClick={() => setShowPathInput((v) => !v)}
              title="Install from a local .xpi file or unpacked folder path"
            >
              <Plus size={14} />
              <span>By Path</span>
            </button>
            <button
              className="btn-accent-sm"
              onClick={() => void handleBrowseFile()}
              disabled={busyId === '__install__'}
            >
              <FolderOpen size={14} />
              <span>Install .xpi...</span>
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
                placeholder="/path/to/extension.xpi or unpacked extension folder"
                autoFocus
              />
              <button
                type="submit"
                className="btn-accent-sm"
                disabled={busyId === '__install__' || !manualPath.trim()}
              >
                Install
              </button>
            </form>
          )}

          {status && (
            <div className={`ext-status-banner ${status.kind === 'err' ? 'error' : ''}`}>
              {status.text}
            </div>
          )}

          <div className="ext-list">
            {loading && extensions.length === 0 ? (
              <div className="bm-empty">Loading Firefox extensions...</div>
            ) : filteredExtensions.length === 0 ? (
              <div className="bm-empty">
                {extensions.length === 0
                  ? 'No extensions installed yet. Paste an addons.mozilla.org URL or slug above (like "ublock-origin" or "bitwarden-password-manager"), click "Add-ons Store" to browse, or install a local .xpi file.'
                  : 'No installed extensions match your filter.'}
              </div>
            ) : (
              filteredExtensions.map((ext) => {
                const isBusy = busyId === ext.id;
                const isPinned = pinnedExtensionIds.includes(ext.id);
                const hasFrameAction = Boolean(ext.popupUrl || ext.hasAction || ext.optionsUrl);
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
                        {hasFrameAction
                          ? isPinned
                            ? 'Pinned to every frame toolbar · click its icon on any frame to run on that page'
                            : 'Available in every frame’s 🧩 menu · check Pin to show directly on frame toolbars'
                          : 'Runs automatically on web pages'}
                      </div>
                    </div>
                    <div className="ext-card-actions">
                      {hasFrameAction && (
                        <label
                          className={`ext-pin-toggle ${isPinned ? 'pinned' : ''}`}
                          title="Pin button directly to every frame toolbar"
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
                      {ext.enabled && ext.optionsUrl && (
                        <button
                          className="frame-btn"
                          onClick={() => {
                            onOpenExtensionOptions(ext, ext.optionsUrl!);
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
        </div>
      </div>
    </div>
  );
};
