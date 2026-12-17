import React, { useEffect, useState } from 'react';
import { Bookmark, Folder, FolderPlus, Trash2, X } from 'lucide-react';
import { BookmarkItem, CanvasFrameNode } from '../types';
import { getDisplayHost } from '../utils/url';

interface BookmarkPromptModalProps {
  node: CanvasFrameNode | null;
  existingBookmark: BookmarkItem | null;
  folders: string[];
  onClose: () => void;
  onSave: (payload: { title: string; url: string; folder: string; favicon?: string }) => void;
  onRemove: (bookmarkId: string) => void;
}

export const BookmarkPromptModal: React.FC<BookmarkPromptModalProps> = ({
  node,
  existingBookmark,
  folders,
  onClose,
  onSave,
  onRemove,
}) => {
  const [title, setTitle] = useState('');
  const [selectedFolder, setSelectedFolder] = useState('Bookmarks');
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState('');

  useEffect(() => {
    if (!node) return;
    setTitle(existingBookmark?.title || node.title || getDisplayHost(node.url));
    setSelectedFolder(existingBookmark?.folder || folders[0] || 'Bookmarks');
    setCreatingFolder(false);
    setNewFolderName('');
  }, [node, existingBookmark, folders]);

  if (!node) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const folder = creatingFolder
      ? newFolderName.trim() || 'Bookmarks'
      : selectedFolder || 'Bookmarks';
    onSave({
      title: title.trim() || getDisplayHost(node.url),
      url: node.url,
      folder,
      favicon: node.favicon,
    });
    onClose();
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <form
        className="bm-prompt-modal"
        onPointerDown={(e) => e.stopPropagation()}
        onSubmit={handleSubmit}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <Bookmark size={16} />
            <h2>{existingBookmark ? 'Edit Bookmark' : 'Save Bookmark'}</h2>
          </div>
          <button type="button" className="frame-btn" onClick={onClose}>
            <X size={16} />
          </button>
        </div>

        <div className="bm-prompt-body">
          <label className="setting-label">Name</label>
          <input
            type="text"
            className="text-input"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            autoFocus
          />

          <div className="bm-prompt-folder-hdr">
            <label className="setting-label">Folder</label>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => setCreatingFolder((v) => !v)}
            >
              <FolderPlus size={13} />
              <span>{creatingFolder ? 'Choose Existing' : 'New Folder'}</span>
            </button>
          </div>

          {creatingFolder ? (
            <input
              type="text"
              className="text-input"
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder name..."
              autoFocus
            />
          ) : (
            <div className="bm-folder-pills">
              {folders.map((folder) => (
                <button
                  key={folder}
                  type="button"
                  className={`folder-chip ${selectedFolder === folder ? 'active' : ''}`}
                  onClick={() => setSelectedFolder(folder)}
                >
                  <Folder size={12} />
                  <span>{folder}</span>
                </button>
              ))}
            </div>
          )}

          <div className="bm-prompt-url">{node.url}</div>
        </div>

        <div className="bm-prompt-footer">
          {existingBookmark ? (
            <button
              type="button"
              className="btn-ghost-sm danger-text"
              onClick={() => {
                onRemove(existingBookmark.id);
                onClose();
              }}
            >
              <Trash2 size={13} />
              <span>Remove</span>
            </button>
          ) : (
            <span />
          )}
          <div className="ws-form-actions">
            <button type="button" className="btn-ghost-sm" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="btn-accent-sm">
              {existingBookmark ? 'Update' : 'Save'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
};
