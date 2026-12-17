import React, { useEffect, useMemo, useState } from 'react';
import {
  Bookmark,
  Download,
  ExternalLink,
  Folder,
  FolderPlus,
  Globe,
  Plus,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { BookmarkItem, DetectedBrowserSource } from '../types';
import { detectBrowserBookmarks, importBrowserBookmarks } from '../utils/nativeBridge';
import { getDisplayHost, getFallbackFavicon, normalizeUserInputToUrl } from '../utils/url';

interface BookmarksModalProps {
  isOpen: boolean;
  bookmarks: BookmarkItem[];
  folders: string[];
  onOpenUrl: (url: string) => void;
  onAddBookmark: (item: { title: string; url: string; folder: string }) => void;
  onDeleteBookmark: (id: string) => void;
  onMoveBookmark: (id: string, targetFolder: string) => void;
  onCreateFolder: (name: string) => void;
  onDeleteFolder: (name: string) => void;
  onBulkImport: (items: Array<{ title: string; url: string; folder: string }>) => void;
  onClose: () => void;
}

export const BookmarksModal: React.FC<BookmarksModalProps> = ({
  isOpen,
  bookmarks,
  folders,
  onOpenUrl,
  onAddBookmark,
  onDeleteBookmark,
  onMoveBookmark,
  onCreateFolder,
  onDeleteFolder,
  onBulkImport,
  onClose,
}) => {
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [showNewFolder, setShowNewFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');
  const [showAddBm, setShowAddBm] = useState(false);
  const [bmTitle, setBmTitle] = useState('');
  const [bmUrl, setBmUrl] = useState('');
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverFolder, setDragOverFolder] = useState<string | null>(null);
  const [detectedBrowsers, setDetectedBrowsers] = useState<DetectedBrowserSource[]>([]);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    void detectBrowserBookmarks().then(setDetectedBrowsers);
  }, [isOpen]);

  const visibleItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookmarks.filter((b) => {
      if (selectedFolder !== 'ALL' && b.folder !== selectedFolder) return false;
      if (!q) return true;
      return b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q);
    });
  }, [bookmarks, selectedFolder, search]);

  if (!isOpen) return null;

  const handleImportFromBrowser = async (src: DetectedBrowserSource) => {
    const items = await importBrowserBookmarks(src.filePath);
    if (items.length > 0) {
      onBulkImport(items);
      setStatusMsg(`Imported ${items.length} bookmarks from ${src.browser}.`);
    }
  };

  const handleImportHtmlFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const html = typeof reader.result === 'string' ? reader.result : '';
      if (!html) return;
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const items: Array<{ title: string; url: string; folder: string }> = [];

      const walkDl = (dl: Element, folder: string) => {
        for (const child of Array.from(dl.children)) {
          if (child.tagName === 'DT') {
            const h3 = child.querySelector(':scope > H3');
            const nestedDl = child.querySelector(':scope > DL');
            const a = child.querySelector(':scope > A');
            if (h3 && nestedDl) {
              walkDl(nestedDl, h3.textContent?.trim() || folder);
            } else if (a) {
              const href = a.getAttribute('href') || '';
              if (/^https?:\/\//i.test(href)) {
                items.push({
                  title: a.textContent?.trim() || getDisplayHost(href),
                  url: href,
                  folder,
                });
              }
            }
          } else if (child.tagName === 'DL') {
            walkDl(child, folder);
          }
        }
      };

      const rootDl = doc.querySelector('DL');
      if (rootDl) {
        walkDl(rootDl, 'Imported');
      } else {
        // Fallback: grab all <a href="http..."> tags
        for (const a of Array.from(doc.querySelectorAll('a[href]'))) {
          const href = a.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) {
            items.push({
              title: a.textContent?.trim() || getDisplayHost(href),
              url: href,
              folder: 'Imported',
            });
          }
        }
      }

      if (items.length > 0) {
        onBulkImport(items);
        setStatusMsg(`Imported ${items.length} bookmarks from ${file.name}.`);
      } else {
        setStatusMsg(`No bookmarks found in ${file.name}.`);
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="bookmarks-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <Bookmark size={17} />
            <h2>Bookmarks & Folders</h2>
            <span className="pill-count">{bookmarks.length}</span>
          </div>
          <button className="frame-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="bookmarks-layout">
          <div className="bookmarks-sidebar">
            <button
              className={`bm-folder-row ${selectedFolder === 'ALL' ? 'active' : ''}`}
              onClick={() => setSelectedFolder('ALL')}
            >
              <Bookmark size={14} />
              <span className="bm-folder-name">All Bookmarks</span>
              <span className="pill-count">{bookmarks.length}</span>
            </button>

            <div className="ws-divider" />

            <div className="bm-folder-list">
              {folders.map((folder) => {
                const count = bookmarks.filter((b) => b.folder === folder).length;
                return (
                  <div
                    key={folder}
                    className={`bm-folder-row ${selectedFolder === folder ? 'active' : ''} ${
                      dragOverFolder === folder ? 'drag-over' : ''
                    }`}
                    onClick={() => setSelectedFolder(folder)}
                    onDragOver={(e) => {
                      e.preventDefault();
                      setDragOverFolder(folder);
                    }}
                    onDragLeave={() => setDragOverFolder(null)}
                    onDrop={(e) => {
                      e.preventDefault();
                      if (draggedId) onMoveBookmark(draggedId, folder);
                      setDraggedId(null);
                      setDragOverFolder(null);
                    }}
                  >
                    <Folder size={14} />
                    <span className="bm-folder-name">{folder}</span>
                    <span className="pill-count">{count}</span>
                    {folder !== 'Bookmarks' && (
                      <button
                        className="ws-del-btn"
                        title="Delete folder"
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteFolder(folder);
                          if (selectedFolder === folder) setSelectedFolder('ALL');
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>

            {showNewFolder ? (
              <form
                className="bm-inline-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newFolderName.trim()) return;
                  onCreateFolder(newFolderName.trim());
                  setNewFolderName('');
                  setShowNewFolder(false);
                }}
              >
                <input
                  type="text"
                  className="text-input"
                  value={newFolderName}
                  onChange={(e) => setNewFolderName(e.target.value)}
                  placeholder="Folder name..."
                  autoFocus
                />
                <div className="ws-form-actions">
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    onClick={() => setShowNewFolder(false)}
                  >
                    Cancel
                  </button>
                  <button type="submit" className="btn-accent-sm">
                    Add
                  </button>
                </div>
              </form>
            ) : (
              <button className="ws-new-btn" onClick={() => setShowNewFolder(true)}>
                <FolderPlus size={14} />
                <span>New Folder</span>
              </button>
            )}
          </div>

          <div className="bookmarks-main">
            <div className="bm-toolbar">
              <div className="bm-search-box">
                <Search size={14} />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Filter bookmarks..."
                />
              </div>
              <label className="btn-ghost-sm" style={{ cursor: 'pointer' }} title="Import bookmarks HTML file from Chrome, Firefox, Edge, or Safari">
                <Download size={14} />
                <span>Import HTML</span>
                <input type="file" accept=".html,.htm" hidden onChange={handleImportHtmlFile} />
              </label>
              <button className="btn-accent-sm" onClick={() => setShowAddBm((v) => !v)}>
                <Plus size={14} />
                <span>Add</span>
              </button>
            </div>

            {detectedBrowsers.length > 0 && (
              <div className="bm-import-strip">
                <span className="bm-import-label">Import from browser:</span>
                {detectedBrowsers.map((src) => (
                  <button
                    key={src.browser}
                    className="btn-ghost-sm"
                    onClick={() => void handleImportFromBrowser(src)}
                  >
                    <Download size={12} />
                    <span>{src.browser}</span>
                  </button>
                ))}
              </div>
            )}

            {statusMsg && <div className="status-banner">{statusMsg}</div>}

            {showAddBm && (
              <form
                className="bm-add-form"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!bmUrl.trim()) return;
                  const url = normalizeUserInputToUrl(bmUrl);
                  onAddBookmark({
                    title: bmTitle.trim() || getDisplayHost(url),
                    url,
                    folder: selectedFolder === 'ALL' ? 'Bookmarks' : selectedFolder,
                  });
                  setBmTitle('');
                  setBmUrl('');
                  setShowAddBm(false);
                }}
              >
                <input
                  type="text"
                  className="text-input"
                  value={bmTitle}
                  onChange={(e) => setBmTitle(e.target.value)}
                  placeholder="Title"
                />
                <input
                  type="text"
                  className="text-input"
                  value={bmUrl}
                  onChange={(e) => setBmUrl(e.target.value)}
                  placeholder="https://example.com"
                  autoFocus
                />
                <button type="submit" className="btn-accent-sm">
                  Save
                </button>
              </form>
            )}

            <div className="bm-items-list">
              {visibleItems.length === 0 ? (
                <div className="bm-empty">
                  No bookmarks here yet. Drag any bookmark onto a folder on the left to move it.
                </div>
              ) : (
                visibleItems.map((b) => {
                  const fav = b.favicon || getFallbackFavicon(b.url);
                  return (
                    <div
                      key={b.id}
                      className="bm-item-row"
                      draggable
                      onDragStart={() => setDraggedId(b.id)}
                      onDragEnd={() => {
                        setDraggedId(null);
                        setDragOverFolder(null);
                      }}
                    >
                      <div className="bm-item-fav">
                        {fav ? <img src={fav} alt="" /> : <Globe size={15} />}
                      </div>
                      <div
                        className="bm-item-info"
                        onClick={() => {
                          onOpenUrl(b.url);
                          onClose();
                        }}
                      >
                        <div className="bm-item-title">{b.title}</div>
                        <div className="bm-item-url">
                          {getDisplayHost(b.url)} · {b.folder}
                        </div>
                      </div>
                      <button
                        className="frame-btn"
                        onClick={() => {
                          onOpenUrl(b.url);
                          onClose();
                        }}
                        title="Open on canvas"
                      >
                        <ExternalLink size={14} />
                      </button>
                      <button
                        className="frame-btn danger"
                        onClick={() => onDeleteBookmark(b.id)}
                        title="Delete"
                      >
                        <Trash2 size={14} />
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
