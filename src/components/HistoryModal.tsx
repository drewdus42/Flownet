import React, { useMemo, useState } from 'react';
import { Clock, Globe, Search, Trash2, X } from 'lucide-react';
import { HistoryEntry } from '../types';
import { getDisplayHost, getFallbackFavicon } from '../utils/url';

interface HistoryModalProps {
  isOpen: boolean;
  entries: HistoryEntry[];
  onOpenUrl: (url: string) => void;
  onDeleteEntry: (id: string) => void;
  onClearHistory: () => void;
  onClose: () => void;
}

function getDateBucket(ts: number): string {
  const now = new Date();
  const d = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfYesterday = startOfToday - 86_400_000;
  const startOfWeek = startOfToday - 6 * 86_400_000;
  if (d.getTime() >= startOfToday) return 'Today';
  if (d.getTime() >= startOfYesterday) return 'Yesterday';
  if (d.getTime() >= startOfWeek) return 'Earlier this week';
  return 'Older';
}

function formatVisitTime(ts: number): string {
  const d = new Date(ts);
  const now = new Date();
  const sameDay =
    d.getFullYear() === now.getFullYear() &&
    d.getMonth() === now.getMonth() &&
    d.getDate() === now.getDate();
  if (sameDay) {
    return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  }
  return d.toLocaleDateString([], { month: 'short', day: 'numeric' });
}

export const HistoryModal: React.FC<HistoryModalProps> = ({
  isOpen,
  entries,
  onOpenUrl,
  onDeleteEntry,
  onClearHistory,
  onClose,
}) => {
  const [search, setSearch] = useState('');

  const grouped = useMemo(() => {
    const q = search.trim().toLowerCase();
    const sorted = [...entries].sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0));
    const filtered = q
      ? sorted.filter(
          (h) =>
            (h.title || '').toLowerCase().includes(q) ||
            (h.url || '').toLowerCase().includes(q)
        )
      : sorted;

    const order = ['Today', 'Yesterday', 'Earlier this week', 'Older'];
    const map = new Map<string, HistoryEntry[]>();
    for (const label of order) map.set(label, []);
    for (const h of filtered) {
      const bucket = getDateBucket(h.visitedAt || 0);
      map.get(bucket)?.push(h);
    }
    return order
      .map((label) => ({ label, items: map.get(label) || [] }))
      .filter((g) => g.items.length > 0);
  }, [entries, search]);

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="modal-card history-modal"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <Clock size={17} />
            <h2>History</h2>
            <span className="pill-count">{entries.length}</span>
          </div>
          <div className="history-header-actions">
            {entries.length > 0 && (
              <button
                type="button"
                className="history-clear-btn"
                onClick={onClearHistory}
                title="Clear all browsing history"
              >
                <Trash2 size={13} />
                <span>Clear History</span>
              </button>
            )}
            <button type="button" className="frame-btn" onClick={onClose} title="Close">
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="history-search-row">
          <Search size={15} />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search history..."
            autoFocus
          />
          {search && (
            <button
              type="button"
              className="history-search-clear"
              onClick={() => setSearch('')}
              title="Clear search"
            >
              <X size={13} />
            </button>
          )}
        </div>

        <div className="history-list">
          {grouped.length === 0 ? (
            <div className="history-empty">
              <Clock size={26} />
              <span>{search.trim() ? 'No matching history entries.' : 'No browsing history yet.'}</span>
            </div>
          ) : (
            grouped.map((group) => (
              <div key={group.label} className="history-group">
                <div className="history-group-label">{group.label}</div>
                {group.items.map((entry) => {
                  const fav = getFallbackFavicon(entry.url);
                  const host = getDisplayHost(entry.url);
                  return (
                    <div key={entry.id} className="history-item">
                      <button
                        type="button"
                        className="history-item-main"
                        onClick={() => {
                          onOpenUrl(entry.url);
                          onClose();
                        }}
                        title={entry.url}
                      >
                        <span className="history-item-icon">
                          {fav ? <img src={fav} alt="" /> : <Globe size={14} />}
                        </span>
                        <span className="history-item-meta">
                          <span className="history-item-title">
                            {entry.title || host}
                          </span>
                          <span className="history-item-host">{host}</span>
                        </span>
                        <span className="history-item-time">
                          {formatVisitTime(entry.visitedAt || 0)}
                        </span>
                      </button>
                      <button
                        type="button"
                        className="history-item-del"
                        onClick={() => onDeleteEntry(entry.id)}
                        title="Remove from history"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  );
                })}
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
};
