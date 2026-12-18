import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, EyeOff, Plus, Search, Smartphone, Trash2 } from 'lucide-react';
import { EMOJI_CATALOG, EMOJI_CATEGORIES } from '../data/emojis';
import { resolveWorkspaceTheme, WORKSPACE_THEMES } from '../data/defaultState';
import { Workspace, WorkspaceThemeId } from '../types';

interface WorkspacePillProps {
  workspaces: Workspace[];
  activeWorkspace: Workspace;
  open: boolean;
  draggingFrame?: boolean;
  hoverDropWorkspaceId?: string | null;
  onToggleOpen: (open: boolean) => void;
  onSelectWorkspace: (id: string) => void;
  onCreateWorkspace: (
    name: string,
    icon: string,
    theme: WorkspaceThemeId,
    isPrivate?: boolean
  ) => void;
  onUpdateWorkspace: (
    id: string,
    patch: Partial<Pick<Workspace, 'name' | 'icon' | 'theme' | 'customAccentColor'>>
  ) => void;
  onSendWorkspaceToPhone?: (workspace: Workspace) => void;
  onDeleteWorkspace: (id: string) => void;
}

const THEME_KEYS = Object.keys(WORKSPACE_THEMES) as WorkspaceThemeId[];

export const WorkspacePill: React.FC<WorkspacePillProps> = ({
  workspaces,
  activeWorkspace,
  open,
  draggingFrame = false,
  hoverDropWorkspaceId = null,
  onToggleOpen,
  onSelectWorkspace,
  onCreateWorkspace,
  onUpdateWorkspace,
  onSendWorkspaceToPhone,
  onDeleteWorkspace,
}) => {
  const [popoverMode, setPopoverMode] = useState<'edit' | 'create'>('edit');
  const [editingWorkspaceId, setEditingWorkspaceId] = useState<string>(activeWorkspace.id);

  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState('🌌');
  const [newTheme, setNewTheme] = useState<WorkspaceThemeId>('midnight');
  const [newIsPrivate, setNewIsPrivate] = useState(false);

  const [emojiPickerOpen, setEmojiPickerOpen] = useState(false);
  const [emojiSearch, setEmojiSearch] = useState('');
  const [emojiCategory, setEmojiCategory] = useState<string>('All');
  const [customEmoji, setCustomEmoji] = useState('');
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDownOutside = (ev: PointerEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(ev.target as Node)) {
        setEmojiPickerOpen(false);
        onToggleOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDownOutside, true);
    return () => window.removeEventListener('pointerdown', onPointerDownOutside, true);
  }, [open, onToggleOpen]);

  const editingWorkspace =
    workspaces.find((w) => w.id === editingWorkspaceId) || activeWorkspace;

  const filteredEmojis = useMemo(() => {
    const q = emojiSearch.trim().toLowerCase();
    return EMOJI_CATALOG.filter((entry) => {
      const catOk = emojiCategory === 'All' || entry.category === emojiCategory;
      if (!catOk) return false;
      if (!q) return true;
      return entry.name.toLowerCase().includes(q) || entry.emoji.includes(q);
    });
  }, [emojiSearch, emojiCategory]);

  const handlePickEmoji = (emoji: string) => {
    if (popoverMode === 'edit') {
      onUpdateWorkspace(editingWorkspace.id, { icon: emoji });
    } else {
      setNewIcon(emoji);
    }
    setEmojiPickerOpen(false);
    setEmojiSearch('');
    setCustomEmoji('');
  };

  const handleOpenEdit = (wsId: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setEditingWorkspaceId(wsId);
    setPopoverMode('edit');
    setEmojiPickerOpen(false);
    onToggleOpen(true);
  };

  const handleOpenCreate = () => {
    setPopoverMode('create');
    setNewName('');
    setNewIsPrivate(false);
    setEmojiPickerOpen(false);
    onToggleOpen(!open || popoverMode !== 'create');
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    onCreateWorkspace(
      newName.trim() || (newIsPrivate ? 'Private Canvas' : `Canvas ${workspaces.length + 1}`),
      newIcon,
      newTheme,
      newIsPrivate
    );
    setNewName('');
    setNewIsPrivate(false);
    setEmojiPickerOpen(false);
    onToggleOpen(false);
  };

  return (
    <div ref={wrapRef} className="workspace-pill-wrap" onPointerDown={(e) => e.stopPropagation()}>
      <div
        className={`ws-strip ${draggingFrame ? 'drop-ready' : ''}`}
        data-ws-pill="true"
      >
        {workspaces.map((ws) => {
          const isActive = ws.id === activeWorkspace.id;
          const wsTheme = resolveWorkspaceTheme(ws);
          const isDropHover =
            draggingFrame && !isActive && hoverDropWorkspaceId === ws.id;

          if (isActive) {
            return (
              <button
                key={ws.id}
                type="button"
                className={`ws-chip-active ${ws.isPrivate ? 'ws-private' : ''}`}
                style={{
                  borderColor: ws.isPrivate ? '#c084fc' : wsTheme.accent,
                  background: ws.isPrivate ? 'rgba(168, 85, 247, 0.22)' : wsTheme.accentSoft,
                }}
                title={`${ws.name}${ws.isPrivate ? ' (Private Canvas)' : ''} (Right-click to rename, recolor, or change emoji)`}
                onContextMenu={(e) => handleOpenEdit(ws.id, e)}
                onClick={() => {
                  if (open) onToggleOpen(false);
                }}
              >
                <span className="ws-chip-emoji">{ws.icon}</span>
                <span className="ws-chip-title">{ws.name}</span>
                {ws.isPrivate && (
                  <span className="ws-private-tag" title="Private Browsing Canvas">
                    <EyeOff size={12} />
                  </span>
                )}
              </button>
            );
          }

          return (
            <button
              key={ws.id}
              type="button"
              data-ws-drop-id={ws.id}
              className={`ws-chip-circle ${ws.isPrivate ? 'ws-private' : ''} ${isDropHover ? 'drop-hover' : ''}`}
              style={
                isDropHover
                  ? { borderColor: wsTheme.accent, background: wsTheme.accentSoft }
                  : ws.isPrivate
                  ? { borderColor: 'rgba(192, 132, 252, 0.55)', background: 'rgba(168, 85, 247, 0.14)' }
                  : undefined
              }
              title={`${ws.name}${ws.isPrivate ? ' (Private Canvas)' : ''} (Click to switch · Right-click to edit)`}
              onClick={() => {
                onSelectWorkspace(ws.id);
                onToggleOpen(false);
              }}
              onContextMenu={(e) => handleOpenEdit(ws.id, e)}
            >
              <span className="ws-chip-emoji">{ws.icon}</span>
              <span
                className="ws-chip-dot"
                style={{ background: ws.isPrivate ? '#c084fc' : wsTheme.accent }}
              />
            </button>
          );
        })}

        <button
          type="button"
          className="ws-chip-add"
          title="New Canvas"
          onClick={handleOpenCreate}
        >
          <Plus size={14} />
        </button>
      </div>

      {open && (
        <div className="workspace-menu" data-ws-menu="true">
          {popoverMode === 'edit' ? (
            <>
              <div className="ws-section-label">Customize Canvas</div>
              <div className="ws-edit-row">
                <button
                  type="button"
                  className="ws-emoji-btn"
                  onClick={() => setEmojiPickerOpen((v) => !v)}
                  title="Choose emoji"
                >
                  {editingWorkspace.icon}
                </button>
                <input
                  type="text"
                  className="ws-name-input"
                  value={editingWorkspace.name}
                  onChange={(e) =>
                    onUpdateWorkspace(editingWorkspace.id, { name: e.target.value })
                  }
                  autoFocus
                />
              </div>
              <div className="ws-themes">
                {THEME_KEYS.map((tk) => {
                  const isPresetActive =
                    !editingWorkspace.customAccentColor && editingWorkspace.theme === tk;
                  return (
                    <button
                      key={tk}
                      type="button"
                      className={`swatch ${isPresetActive ? 'active' : ''}`}
                      style={{ background: WORKSPACE_THEMES[tk].accent }}
                      title={WORKSPACE_THEMES[tk].label}
                      onClick={() =>
                        onUpdateWorkspace(editingWorkspace.id, {
                          theme: tk,
                          customAccentColor: undefined,
                        })
                      }
                    >
                      {isPresetActive && <Check size={12} color="#09090d" />}
                    </button>
                  );
                })}
                <label
                  className={`swatch swatch-custom ${editingWorkspace.customAccentColor ? 'active' : ''}`}
                  style={
                    editingWorkspace.customAccentColor
                      ? { background: editingWorkspace.customAccentColor }
                      : undefined
                  }
                  title="Custom accent color"
                >
                  <input
                    type="color"
                    value={
                      editingWorkspace.customAccentColor ||
                      WORKSPACE_THEMES[editingWorkspace.theme]?.accent ||
                      '#818cf8'
                    }
                    onChange={(e) =>
                      onUpdateWorkspace(editingWorkspace.id, {
                        customAccentColor: e.target.value,
                      })
                    }
                  />
                  {editingWorkspace.customAccentColor && <Check size={12} color="#09090d" />}
                </label>
              </div>
              <div className="ws-divider" />
              <div className="ws-form-actions" style={{ justifyContent: 'space-between' }}>
                {false && onSendWorkspaceToPhone ? (
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}
                    onClick={() => {
                      onSendWorkspaceToPhone?.(editingWorkspace);
                      onToggleOpen(false);
                    }}
                  >
                    <Smartphone size={13} />
                    <span>Send to Phone</span>
                  </button>
                ) : (
                  <span />
                )}
                {workspaces.length > 1 && (
                  <button
                    type="button"
                    className="btn-ghost-sm"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: 5,
                      color: '#f87171',
                    }}
                    onClick={() => {
                      onDeleteWorkspace(editingWorkspace.id);
                      onToggleOpen(false);
                    }}
                  >
                    <Trash2 size={13} />
                    <span>Delete</span>
                  </button>
                )}
              </div>
            </>
          ) : (
            <form className="ws-create-form" onSubmit={handleCreate}>
              <div className="ws-section-label">New Canvas</div>
              <div className="ws-edit-row">
                <button
                  type="button"
                  className="ws-emoji-btn"
                  onClick={() => setEmojiPickerOpen((v) => !v)}
                  title="Choose emoji"
                >
                  {newIcon}
                </button>
                <input
                  type="text"
                  className="ws-name-input"
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="Canvas name..."
                  autoFocus
                />
              </div>
              <div className="ws-themes">
                {THEME_KEYS.map((tk) => (
                  <button
                    key={tk}
                    type="button"
                    className={`swatch ${newTheme === tk ? 'active' : ''}`}
                    style={{ background: WORKSPACE_THEMES[tk].accent }}
                    onClick={() => setNewTheme(tk)}
                  >
                    {newTheme === tk && <Check size={12} color="#09090d" />}
                  </button>
                ))}
              </div>
              <label className="ws-private-checkbox">
                <input
                  type="checkbox"
                  checked={newIsPrivate}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    setNewIsPrivate(checked);
                    if (checked) {
                      setNewTheme('amethyst');
                      if (newIcon === '🌌') setNewIcon('🕶️');
                    }
                  }}
                />
                <EyeOff size={14} style={{ color: '#c084fc', flexShrink: 0 }} />
                <span>Private Canvas (isolated cookies, no history, cleared on exit)</span>
              </label>
              <div className="ws-form-actions">
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => onToggleOpen(false)}
                >
                  Cancel
                </button>
                <button type="submit" className="btn-accent-sm">
                  Create
                </button>
              </div>
            </form>
          )}

          {emojiPickerOpen && (
            <div className="emoji-picker-panel">
              <div className="emoji-search-row">
                <Search size={13} />
                <input
                  type="text"
                  value={emojiSearch}
                  onChange={(e) => setEmojiSearch(e.target.value)}
                  placeholder="Search emojis..."
                  autoFocus
                />
              </div>
              <div className="emoji-cat-tabs">
                {EMOJI_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    className={`emoji-cat-tab ${emojiCategory === cat ? 'active' : ''}`}
                    onClick={() => setEmojiCategory(cat)}
                  >
                    {cat}
                  </button>
                ))}
              </div>
              <div className="emoji-grid">
                {filteredEmojis.map((entry) => (
                  <button
                    key={`${entry.category}-${entry.name}-${entry.emoji}`}
                    type="button"
                    className="emoji-cell"
                    title={entry.name}
                    onClick={() => handlePickEmoji(entry.emoji)}
                  >
                    {entry.emoji}
                  </button>
                ))}
              </div>
              <div className="emoji-custom-row">
                <input
                  type="text"
                  value={customEmoji}
                  onChange={(e) => setCustomEmoji(e.target.value)}
                  placeholder="Or paste any emoji..."
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && customEmoji.trim()) {
                      e.preventDefault();
                      handlePickEmoji(customEmoji.trim());
                    }
                  }}
                />
                <button
                  type="button"
                  className="btn-accent-sm"
                  disabled={!customEmoji.trim()}
                  onClick={() => {
                    if (customEmoji.trim()) handlePickEmoji(customEmoji.trim());
                  }}
                >
                  Use
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
