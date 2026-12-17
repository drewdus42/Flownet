import Peer, { DataConnection } from 'peerjs';
import { BookmarkItem, HistoryEntry, SavedCredential, Workspace } from '../types';

export interface PeerSyncSnapshot {
  deviceName: string;
  timestamp: number;
  workspaces: Workspace[];
  bookmarks: BookmarkItem[];
  credentials: SavedCredential[];
  history: HistoryEntry[];
}

export interface DesktopPeerStatus {
  online: boolean;
  connectedPhone: string | null;
  pairingCode: string | null;
  pairedDeviceName: string | null;
  lastSyncedAt: number | null;
  pendingPairRequest: { deviceName: string } | null;
  error: string | null;
}

interface StoredIdentity {
  desktopPeerId: string;
  deviceSecret: string;
  pairedDeviceName: string | null;
  lastSyncedAt: number | null;
}

const STORAGE_KEY = 'flownet_peer_identity_v1';

function randomHex(bytes: number): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomFourDigits(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0] % 10000).padStart(4, '0');
}

function loadIdentity(): StoredIdentity {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StoredIdentity>;
      if (parsed.desktopPeerId && parsed.deviceSecret) {
        return {
          desktopPeerId: parsed.desktopPeerId,
          deviceSecret: parsed.deviceSecret,
          pairedDeviceName: parsed.pairedDeviceName ?? null,
          lastSyncedAt: parsed.lastSyncedAt ?? null,
        };
      }
    }
  } catch {
    // ignore
  }
  const fresh: StoredIdentity = {
    desktopPeerId: `flownet-d-${randomHex(8)}`,
    deviceSecret: randomHex(32),
    pairedDeviceName: null,
    lastSyncedAt: null,
  };
  saveIdentity(fresh);
  return fresh;
}

function saveIdentity(id: StoredIdentity): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(id));
  } catch {
    // ignore
  }
}

export function mergeSyncSnapshots(
  local: PeerSyncSnapshot,
  incoming: PeerSyncSnapshot
): PeerSyncSnapshot {
  // 1. Workspaces (by id, merge nodes & edges by id)
  const wsMap = new Map<string, Workspace>();
  const wsOrder: string[] = [];
  for (const ws of local.workspaces) {
    wsOrder.push(ws.id);
    wsMap.set(ws.id, { ...ws, nodes: [...ws.nodes], edges: [...ws.edges] });
  }
  for (const iws of incoming.workspaces || []) {
    const existing = wsMap.get(iws.id);
    if (existing) {
      const nodeIds = new Set(existing.nodes.map((n) => n.id));
      for (const n of iws.nodes || []) {
        if (!nodeIds.has(n.id)) {
          nodeIds.add(n.id);
          existing.nodes.push(n);
        }
      }
      const edgeIds = new Set(existing.edges.map((e) => e.id));
      for (const e of iws.edges || []) {
        if (!edgeIds.has(e.id)) {
          edgeIds.add(e.id);
          existing.edges.push(e);
        }
      }
    } else {
      wsOrder.push(iws.id);
      wsMap.set(iws.id, iws);
    }
  }
  const workspaces = wsOrder.map((id) => wsMap.get(id)!).filter(Boolean);

  // 2. Bookmarks (dedup by url)
  const bmSeen = new Set<string>();
  const bookmarks: BookmarkItem[] = [];
  for (const bm of [...local.bookmarks, ...(incoming.bookmarks || [])]) {
    if (!bm.url) continue;
    const k = bm.url.toLowerCase();
    if (bmSeen.has(k)) continue;
    bmSeen.add(k);
    bookmarks.push({ ...bm, folder: bm.folder || 'Bookmarks' });
  }

  // 3. Credentials (dedup by host|username, keep newest updatedAt)
  const credMap = new Map<string, SavedCredential>();
  for (const c of [...local.credentials, ...(incoming.credentials || [])]) {
    if (!c.host || !c.username) continue;
    const k = `${c.host.toLowerCase()}|${c.username.toLowerCase()}`;
    const prev = credMap.get(k);
    if (!prev || (c.updatedAt || 0) >= (prev.updatedAt || 0)) {
      credMap.set(k, c);
    }
  }
  const credentials = Array.from(credMap.values());

  // 4. History (dedup by url, newest first, cap 200)
  const histMap = new Map<string, HistoryEntry>();
  for (const h of [...local.history, ...(incoming.history || [])]) {
    if (!h.url) continue;
    const k = h.url.toLowerCase();
    const prev = histMap.get(k);
    if (!prev || (h.visitedAt || 0) >= (prev.visitedAt || 0)) {
      histMap.set(k, h);
    }
  }
  const history = Array.from(histMap.values())
    .sort((a, b) => (b.visitedAt || 0) - (a.visitedAt || 0))
    .slice(0, 200);

  return {
    deviceName: 'Flownet Desktop',
    timestamp: Date.now(),
    workspaces,
    bookmarks,
    credentials,
    history,
  };
}

export interface DesktopPeerCallbacks {
  getLocalSnapshot: () => PeerSyncSnapshot;
  onApplyMergedSnapshot: (merged: PeerSyncSnapshot, peerName: string) => void;
  onTabReceived: (url: string, title: string) => void;
  onCanvasReceived: (workspace: Workspace) => void;
  onStatusChange: (status: DesktopPeerStatus) => void;
}

export class DesktopPeerSyncManager {
  private identity: StoredIdentity;
  private mainPeer: Peer | null = null;
  private pairPeer: Peer | null = null;
  private activeConn: DataConnection | null = null;
  private pendingPairConn: { conn: DataConnection; deviceName: string } | null = null;
  private outgoingTabs: Array<{ url: string; title: string }> = [];
  private outgoingCanvases: Workspace[] = [];
  private callbacks: DesktopPeerCallbacks;

  private status: DesktopPeerStatus;

  constructor(callbacks: DesktopPeerCallbacks) {
    this.callbacks = callbacks;
    this.identity = loadIdentity();
    this.status = {
      online: false,
      connectedPhone: null,
      pairingCode: null,
      pairedDeviceName: this.identity.pairedDeviceName,
      lastSyncedAt: this.identity.lastSyncedAt,
      pendingPairRequest: null,
      error: null,
    };
  }

  private emitStatus(patch: Partial<DesktopPeerStatus>) {
    this.status = { ...this.status, ...patch };
    this.callbacks.onStatusChange(this.status);
  }

  public getStatus(): DesktopPeerStatus {
    return this.status;
  }

  public start(): void {
    if (this.mainPeer && !this.mainPeer.destroyed) return;
    try {
      const peer = new Peer(this.identity.desktopPeerId);
      this.mainPeer = peer;

      peer.on('open', () => {
        this.emitStatus({ online: true, error: null });
      });

      peer.on('connection', (conn) => {
        this.attachDataConnection(conn);
      });

      peer.on('disconnected', () => {
        this.emitStatus({ online: false });
        window.setTimeout(() => {
          if (this.mainPeer && !this.mainPeer.destroyed && this.mainPeer.disconnected) {
            this.mainPeer.reconnect();
          }
        }, 3000);
      });

      peer.on('error', (err) => {
        this.emitStatus({ error: err.message || 'PeerJS connection error' });
      });
    } catch (e) {
      this.emitStatus({ error: String(e) });
    }
  }

  private attachDataConnection(conn: DataConnection) {
    conn.on('data', (raw) => {
      const msg = raw as {
        type?: string;
        secret?: string;
        deviceName?: string;
        url?: string;
        title?: string;
        workspace?: Workspace;
        snapshot?: PeerSyncSnapshot;
      };
      if (!msg || msg.secret !== this.identity.deviceSecret) {
        try {
          conn.send({ type: 'auth-error', message: 'Invalid device secret' });
          conn.close();
        } catch {
          // ignore
        }
        return;
      }

      this.activeConn = conn;
      const phoneName = msg.deviceName || this.identity.pairedDeviceName || 'Flownet Foldable';

      if (msg.type === 'hello') {
        this.identity.pairedDeviceName = phoneName;
        saveIdentity(this.identity);
        this.emitStatus({ connectedPhone: phoneName, pairedDeviceName: phoneName, error: null });
        conn.send({ type: 'hello-ack', deviceName: 'Flownet Desktop' });
        this.flushOutgoingTabs();
      } else if (msg.type === 'send-tab' && msg.url) {
        this.callbacks.onTabReceived(msg.url, msg.title || '');
        conn.send({ type: 'send-tab-ack', ok: true });
      } else if (msg.type === 'send-canvas' && msg.workspace) {
        this.callbacks.onCanvasReceived(msg.workspace);
        conn.send({ type: 'send-canvas-ack', ok: true, name: msg.workspace.name });
      } else if (msg.type === 'sync-request' && msg.snapshot) {
        const local = this.callbacks.getLocalSnapshot();
        const merged = mergeSyncSnapshots(local, msg.snapshot);
        this.identity.lastSyncedAt = Date.now();
        this.identity.pairedDeviceName = phoneName;
        saveIdentity(this.identity);
        this.callbacks.onApplyMergedSnapshot(merged, phoneName);
        this.emitStatus({
          connectedPhone: phoneName,
          pairedDeviceName: phoneName,
          lastSyncedAt: this.identity.lastSyncedAt,
          error: null,
        });
        conn.send({ type: 'sync-response', snapshot: merged });
        this.flushOutgoingTabs();
      }
    });

    conn.on('close', () => {
      if (this.activeConn === conn) {
        this.activeConn = null;
        this.emitStatus({ connectedPhone: null });
      }
    });
  }

  public startPairing(): void {
    this.stopPairing();
    const code = randomFourDigits();
    const pairId = `flownet-pair-${code}`;
    const peer = new Peer(pairId);
    this.pairPeer = peer;

    peer.on('open', () => {
      this.emitStatus({ pairingCode: code, error: null, pendingPairRequest: null });
    });

    peer.on('connection', (conn) => {
      conn.on('data', (raw) => {
        const msg = raw as { type?: string; deviceName?: string };
        if (msg?.type === 'pair-request') {
          const deviceName = msg.deviceName || 'Flownet Foldable';
          this.pendingPairConn = { conn, deviceName };
          this.emitStatus({ pendingPairRequest: { deviceName } });
        }
      });
    });

    peer.on('error', (err) => {
      if (err.type === 'unavailable-id') {
        this.startPairing();
      } else {
        this.emitStatus({ error: err.message || 'Pairing error' });
      }
    });
  }

  public acceptPendingPair(): void {
    const pending = this.pendingPairConn;
    if (!pending) return;
    this.pendingPairConn = null;
    this.identity.pairedDeviceName = pending.deviceName;
    saveIdentity(this.identity);
    try {
      pending.conn.send({
        type: 'pair-accepted',
        desktopPeerId: this.identity.desktopPeerId,
        deviceSecret: this.identity.deviceSecret,
        desktopName: 'Flownet Desktop',
      });
    } catch {
      // ignore
    }
    this.emitStatus({
      pendingPairRequest: null,
      pairedDeviceName: pending.deviceName,
      pairingCode: null,
    });
    // Close the temporary 4-digit pairing peer shortly after sending credentials
    window.setTimeout(() => this.stopPairing(), 1200);
  }

  public rejectPendingPair(): void {
    const pending = this.pendingPairConn;
    if (!pending) return;
    this.pendingPairConn = null;
    try {
      pending.conn.send({ type: 'pair-rejected' });
      pending.conn.close();
    } catch {
      // ignore
    }
    this.emitStatus({ pendingPairRequest: null });
  }

  public stopPairing(): void {
    if (this.pairPeer) {
      try {
        this.pairPeer.destroy();
      } catch {
        // ignore
      }
      this.pairPeer = null;
    }
    this.pendingPairConn = null;
    this.emitStatus({ pairingCode: null, pendingPairRequest: null });
  }

  public sendTabToPhone(url: string, title: string): boolean {
    if (this.activeConn && this.activeConn.open) {
      try {
        this.activeConn.send({ type: 'send-tab', url, title });
        return true;
      } catch {
        // fall through to queue
      }
    }
    this.outgoingTabs.push({ url, title });
    return false;
  }

  public sendCanvasToPhone(workspace: Workspace): boolean {
    if (this.activeConn && this.activeConn.open) {
      try {
        this.activeConn.send({ type: 'send-canvas', workspace });
        return true;
      } catch {
        // fall through to queue
      }
    }
    this.outgoingCanvases.push(workspace);
    return false;
  }

  private flushOutgoingTabs(): void {
    if (!this.activeConn || !this.activeConn.open) return;
    if (this.outgoingTabs.length > 0) {
      const toSend = [...this.outgoingTabs];
      this.outgoingTabs = [];
      for (const t of toSend) {
        try {
          this.activeConn.send({ type: 'send-tab', url: t.url, title: t.title });
        } catch {
          this.outgoingTabs.push(t);
        }
      }
    }
    if (this.outgoingCanvases.length > 0) {
      const toSendWs = [...this.outgoingCanvases];
      this.outgoingCanvases = [];
      for (const ws of toSendWs) {
        try {
          this.activeConn.send({ type: 'send-canvas', workspace: ws });
        } catch {
          this.outgoingCanvases.push(ws);
        }
      }
    }
  }

  public destroy(): void {
    this.stopPairing();
    if (this.mainPeer) {
      try {
        this.mainPeer.destroy();
      } catch {
        // ignore
      }
      this.mainPeer = null;
    }
  }
}
