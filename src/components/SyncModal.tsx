import React, { useState } from 'react';
import {
  Check,
  Clock,
  ExternalLink,
  Globe,
  RefreshCw,
  Send,
  ShieldCheck,
  Smartphone,
  Wifi,
  X,
} from 'lucide-react';
import { CanvasFrameNode, HistoryEntry } from '../types';
import { DesktopPeerStatus } from '../utils/peerSync';
import { getDisplayHost } from '../utils/url';

interface SyncModalProps {
  isOpen: boolean;
  peerStatus: DesktopPeerStatus;
  workspaceCount: number;
  bookmarkCount: number;
  credentialCount: number;
  history: HistoryEntry[];
  activeNode: CanvasFrameNode | null;
  onStartPairing: () => void;
  onStopPairing: () => void;
  onAcceptPair: () => void;
  onRejectPair: () => void;
  onSendToPhone: (node: CanvasFrameNode) => void;
  onOpenUrl: (url: string) => void;
  onClose: () => void;
}

export const SyncModal: React.FC<SyncModalProps> = ({
  isOpen,
  peerStatus,
  workspaceCount,
  bookmarkCount,
  credentialCount,
  history,
  activeNode,
  onStartPairing,
  onStopPairing,
  onAcceptPair,
  onRejectPair,
  onSendToPhone,
  onOpenUrl,
  onClose,
}) => {
  const [tab, setTab] = useState<'pair' | 'history'>('pair');

  if (!isOpen) return null;

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="extensions-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <Smartphone size={17} />
            <h2>PeerJS 4-Digit Sync & History</h2>
          </div>
          <button className="frame-btn" onClick={onClose}>
            <X size={17} />
          </button>
        </div>

        <div className="settings-tabs">
          <button
            className={`settings-tab-btn ${tab === 'pair' ? 'active' : ''}`}
            onClick={() => setTab('pair')}
          >
            <Wifi size={14} />
            <span>PeerJS Sync</span>
          </button>
          <button
            className={`settings-tab-btn ${tab === 'history' ? 'active' : ''}`}
            onClick={() => setTab('history')}
          >
            <Clock size={14} />
            <span>Shared History ({history.length})</span>
          </button>
        </div>

        <div className="extensions-body">
          {tab === 'pair' ? (
            <div className="settings-section">
              <div className="vault-banner">
                <ShieldCheck size={16} />
                <span>
                  Direct PeerJS WebRTC P2P sync (works on Wi-Fi or 5G — no IP addresses or
                  firewall setup). Pair once with a 4-digit code; after you accept, a 256-bit
                  device key is saved for automatic reconnection.
                </span>
              </div>

              {peerStatus.pendingPairRequest && (
                <div className="sync-card" style={{ borderColor: 'var(--flownet-accent)' }}>
                  <div className="sync-code-row">
                    <div>
                      <div className="setting-label">
                        Pairing Request from {peerStatus.pendingPairRequest.deviceName}
                      </div>
                      <div className="setting-help">
                        Accept to exchange a 256-bit device key and allow sync.
                      </div>
                    </div>
                    <div style={{ display: 'flex', gap: 8 }}>
                      <button className="btn-ghost-sm" onClick={onRejectPair}>
                        Reject
                      </button>
                      <button className="btn-accent-sm" onClick={onAcceptPair}>
                        <Check size={13} />
                        <span>Accept</span>
                      </button>
                    </div>
                  </div>
                </div>
              )}

              <div className="sync-card">
                <div className="sync-code-row">
                  <div>
                    <div className="setting-help">4-Digit Pairing Code</div>
                    {peerStatus.pairingCode ? (
                      <div className="sync-code-val accent" style={{ fontSize: 28, letterSpacing: '0.22em' }}>
                        {peerStatus.pairingCode}
                      </div>
                    ) : (
                      <div className="setting-label">
                        {peerStatus.connectedPhone
                          ? `Connected live to ${peerStatus.connectedPhone}`
                          : peerStatus.pairedDeviceName
                            ? `Paired with ${peerStatus.pairedDeviceName} (${peerStatus.online ? 'Ready' : 'Connecting...'})`
                            : 'Click Pair New Device to generate a 4-digit code'}
                      </div>
                    )}
                  </div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    {peerStatus.pairingCode ? (
                      <>
                        <button className="btn-ghost-sm" onClick={onStartPairing} title="New code">
                          <RefreshCw size={13} />
                        </button>
                        <button className="btn-ghost-sm" onClick={onStopPairing}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button className="btn-accent-sm" onClick={onStartPairing}>
                        <Smartphone size={13} />
                        <span>Pair New Device (4-Digit Code)</span>
                      </button>
                    )}
                  </div>
                </div>
                {peerStatus.error && (
                  <div className="ext-status-banner error">{peerStatus.error}</div>
                )}
              </div>

              <div className="sync-stats-row">
                <div className="sync-stat">
                  <strong>{workspaceCount}</strong>
                  <span>Canvases</span>
                </div>
                <div className="sync-stat">
                  <strong>{bookmarkCount}</strong>
                  <span>Bookmarks</span>
                </div>
                <div className="sync-stat">
                  <strong>{credentialCount}</strong>
                  <span>Passwords</span>
                </div>
                <div className="sync-stat">
                  <strong>{history.length}</strong>
                  <span>History</span>
                </div>
              </div>

              <div className="sync-card">
                <div className="sync-code-row">
                  <div>
                    <div className="setting-label">
                      {peerStatus.connectedPhone
                        ? `Live WebRTC channel active (${peerStatus.connectedPhone})`
                        : peerStatus.online
                          ? 'Desktop PeerJS online'
                          : 'Connecting to PeerJS signaling...'}
                    </div>
                    <div className="setting-help">
                      {peerStatus.lastSyncedAt
                        ? `Last synced: ${new Date(peerStatus.lastSyncedAt).toLocaleTimeString()}`
                        : 'Pair your foldable with the 4-digit code to sync.'}
                    </div>
                  </div>
                  {activeNode && (
                    <button
                      className="btn-accent-sm"
                      onClick={() => onSendToPhone(activeNode)}
                    >
                      <Send size={13} />
                      <span>Send Active Frame to Phone</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          ) : (
            <div className="ext-list">
              {history.length === 0 ? (
                <div className="bm-empty">
                  No shared history recorded yet. Pages you visit on Desktop or Android will appear
                  here.
                </div>
              ) : (
                history.map((item) => (
                  <div key={item.id} className="bm-item-row">
                    <div className="bm-item-fav">
                      <Globe size={15} />
                    </div>
                    <div
                      className="bm-item-info"
                      onClick={() => {
                        onOpenUrl(item.url);
                        onClose();
                      }}
                    >
                      <div className="bm-item-title">{item.title || getDisplayHost(item.url)}</div>
                      <div className="bm-item-url">
                        {getDisplayHost(item.url)} · {item.device} ·{' '}
                        {new Date(item.visitedAt).toLocaleTimeString()}
                      </div>
                    </div>
                    <button
                      className="frame-btn"
                      onClick={() => {
                        onOpenUrl(item.url);
                        onClose();
                      }}
                      title="Open in new frame"
                    >
                      <ExternalLink size={14} />
                    </button>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
