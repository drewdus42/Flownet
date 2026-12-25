/**
 * Localhost-only HTTP bridge for the Flownet Stream Deck plugin.
 *
 * Binds strictly to 127.0.0.1:47821 using Gecko's built-in nsIServerSocket
 * (cross-platform: Windows, Arch Linux, macOS, zero external dependencies).
 */

export const STREAM_DECK_PORT = 47821;

export interface StreamDeckStateSnapshot {
  connected: boolean;
  workspace: {
    id: string;
    name: string;
    icon: string;
    index: number;
    count: number;
    accent: string;
  };
  tab: {
    inFocusMode: boolean;
    inSplitView: boolean;
    id: string | null;
    title: string;
    host: string;
    index: number;
    count: number;
  };
  music: {
    enabled: boolean;
    service: string | null;
    playing: boolean;
    hasTrack: boolean;
    title: string;
    artist: string;
    artwork: string;
    artworkDataUrl?: string;
    volume: number;
    muted: boolean;
    currentTime: number;
    duration: number;
  };
}

export interface StreamDeckActionRequest {
  cmd: string;
  delta?: number;
}

interface StreamDeckBridgeHandlers {
  getState: () => StreamDeckStateSnapshot;
  handleAction: (req: StreamDeckActionRequest) => StreamDeckStateSnapshot;
}

interface GeckoServerSocket {
  init: (port: number, loopbackOnly: boolean, backlog: number) => void;
  asyncListen: (listener: {
    onSocketAccepted: (serv: unknown, transport: GeckoSocketTransport) => void;
    onStopListening: (serv: unknown, status: number) => void;
  }) => void;
  close: () => void;
}

interface GeckoSocketTransport {
  openInputStream: (flags: number, segmentSize: number, segmentCount: number) => GeckoInputStream;
  openOutputStream: (flags: number, segmentSize: number, segmentCount: number) => GeckoOutputStream;
}

interface GeckoInputStream {
  asyncWait: (
    callback: { onInputStreamReady: (stream: GeckoInputStream) => void },
    flags: number,
    requestedCount: number,
    eventTarget: unknown
  ) => void;
  close: () => void;
}

interface GeckoOutputStream {
  close: () => void;
}

interface GeckoScriptableInputStream {
  init: (stream: GeckoInputStream) => void;
  available: () => number;
  read: (count: number) => string;
  close: () => void;
}

interface GeckoBinaryOutputStream {
  setOutputStream: (stream: GeckoOutputStream) => void;
  writeByteArray: (bytes: Uint8Array, length?: number) => void;
  flush: () => void;
  close: () => void;
}

interface GeckoWindow {
  Cc?: Record<string, { createInstance: <T>(iid: unknown) => T; getService: <T>(iid: unknown) => T }>;
  Ci?: {
    nsIServerSocket: unknown;
    nsIScriptableInputStream: unknown;
    nsIBinaryOutputStream: unknown;
    nsIThreadManager: unknown;
    nsIOutputStream: unknown;
  };
}

const textEncoder = new TextEncoder();

// Cache resized 96x96 rounded-corner album art data URLs for Stream Deck touch strips
// (privileged chrome fetch bypasses CORS on YouTube Music / Spotify CDNs).
const artworkCache = new Map<string, string>();
const artworkPending = new Set<string>();

async function ensureArtworkDataUrl(url: string): Promise<void> {
  if (!url || artworkCache.has(url) || artworkPending.has(url)) return;
  if (!/^https?:|^data:image\//i.test(url)) return;
  artworkPending.add(url);
  try {
    const res = await fetch(url);
    if (!res.ok && !url.startsWith('data:')) return;
    const blob = await res.blob();
    const bmp = await createImageBitmap(blob);
    const size = 96;
    const canvas = document.createElement('canvas');
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext('2d');
    if (ctx) {
      const r = 16;
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.lineTo(size - r, 0);
      ctx.quadraticCurveTo(size, 0, size, r);
      ctx.lineTo(size, size - r);
      ctx.quadraticCurveTo(size, size, size - r, size);
      ctx.lineTo(r, size);
      ctx.quadraticCurveTo(0, size, 0, size - r);
      ctx.lineTo(0, r);
      ctx.quadraticCurveTo(0, 0, r, 0);
      ctx.closePath();
      ctx.clip();

      // Center-crop cover fit
      const side = Math.min(bmp.width, bmp.height);
      const sx = (bmp.width - side) / 2;
      const sy = (bmp.height - side) / 2;
      ctx.drawImage(bmp, sx, sy, side, side, 0, 0, size, size);

      const dataUrl = canvas.toDataURL('image/jpeg', 0.86);
      if (artworkCache.size >= 8) {
        const oldest = artworkCache.keys().next().value;
        if (oldest) artworkCache.delete(oldest);
      }
      artworkCache.set(url, dataUrl);
    }
    bmp.close?.();
  } catch {
    // ignore fetch/decode errors; Stream Deck falls back to Flownet logo
  } finally {
    artworkPending.delete(url);
  }
}

function attachArtwork(snapshot: StreamDeckStateSnapshot): StreamDeckStateSnapshot {
  const artUrl = snapshot.music?.artwork || '';
  if (!artUrl) return snapshot;
  const cached = artworkCache.get(artUrl);
  if (cached) {
    return {
      ...snapshot,
      music: { ...snapshot.music, artworkDataUrl: cached },
    };
  }
  void ensureArtworkDataUrl(artUrl);
  return snapshot;
}

function buildHttpResponse(status: string, bodyJson: string): Uint8Array {
  const bodyBytes = textEncoder.encode(bodyJson);
  const header =
    `HTTP/1.1 ${status}\r\n` +
    `Content-Type: application/json; charset=utf-8\r\n` +
    `Content-Length: ${bodyBytes.length}\r\n` +
    `Access-Control-Allow-Origin: *\r\n` +
    `Access-Control-Allow-Methods: GET, POST, OPTIONS\r\n` +
    `Access-Control-Allow-Headers: Content-Type\r\n` +
    `Cache-Control: no-store\r\n` +
    `Connection: close\r\n` +
    `\r\n`;
  const headerBytes = textEncoder.encode(header);
  const out = new Uint8Array(headerBytes.length + bodyBytes.length);
  out.set(headerBytes, 0);
  out.set(bodyBytes, headerBytes.length);
  return out;
}

function parseHttpRequest(raw: string): {
  method: string;
  path: string;
  query: URLSearchParams;
  body: string;
} | null {
  const headerEnd = raw.indexOf('\r\n\r\n');
  const head = headerEnd !== -1 ? raw.slice(0, headerEnd) : raw;
  const body = headerEnd !== -1 ? raw.slice(headerEnd + 4) : '';
  const firstLine = head.split('\r\n', 1)[0] || '';
  const parts = firstLine.split(' ');
  if (parts.length < 2) return null;
  const method = parts[0].toUpperCase();
  const fullTarget = parts[1];
  const qIdx = fullTarget.indexOf('?');
  const path = qIdx !== -1 ? fullTarget.slice(0, qIdx) : fullTarget;
  const query = new URLSearchParams(qIdx !== -1 ? fullTarget.slice(qIdx + 1) : '');
  return { method, path, query, body };
}

export function startStreamDeckBridge(handlers: StreamDeckBridgeHandlers): () => void {
  const gw = window as unknown as GeckoWindow;
  const Cc = gw.Cc;
  const Ci = gw.Ci;
  if (!Cc || !Ci?.nsIServerSocket || !Ci?.nsIScriptableInputStream || !Ci?.nsIBinaryOutputStream) {
    return () => {};
  }

  let server: GeckoServerSocket | null = null;
  let closed = false;

  const stop = () => {
    if (closed) return;
    closed = true;
    try {
      server?.close();
    } catch (_) {}
    server = null;
  };

  try {
    const mainThread = Cc['@mozilla.org/thread-manager;1']?.getService<{
      mainThread: unknown;
    }>(Ci.nsIThreadManager)?.mainThread;

    server = Cc['@mozilla.org/network/server-socket;1'].createInstance<GeckoServerSocket>(
      Ci.nsIServerSocket
    );
    // loopbackOnly=true binds strictly to 127.0.0.1
    server.init(STREAM_DECK_PORT, true, 16);

    server.asyncListen({
      onSocketAccepted(_serv, transport) {
        if (closed) return;
        let inStream: GeckoInputStream | null = null;
        let scriptStream: GeckoScriptableInputStream | null = null;
        try {
          inStream = transport.openInputStream(0, 0, 0);
          scriptStream = Cc['@mozilla.org/scriptableinputstream;1'].createInstance<GeckoScriptableInputStream>(
            Ci.nsIScriptableInputStream
          );
          scriptStream.init(inStream);

          let rawBuf = '';
          let responded = false;

          const sendAndClose = (status: string, payload: unknown) => {
            if (responded) return;
            responded = true;
            try {
              const outStream = transport.openOutputStream(0, 0, 0);
              const binOut = Cc['@mozilla.org/binaryoutputstream;1'].createInstance<GeckoBinaryOutputStream>(
                Ci.nsIBinaryOutputStream
              );
              binOut.setOutputStream(outStream);
              const bytes = buildHttpResponse(status, JSON.stringify(payload));
              binOut.writeByteArray(bytes, bytes.length);
              binOut.flush();
              binOut.close();
            } catch (_) {}
            try { scriptStream?.close(); } catch (_) {}
            try { inStream?.close(); } catch (_) {}
          };

          const handleRaw = () => {
            const parsed = parseHttpRequest(rawBuf);
            if (!parsed) {
              sendAndClose('400 Bad Request', { ok: false, error: 'bad-request' });
              return;
            }
            if (parsed.method === 'OPTIONS') {
              sendAndClose('200 OK', { ok: true });
              return;
            }
            if (parsed.path === '/state' || parsed.path === '/ping' || parsed.path === '/') {
              sendAndClose('200 OK', attachArtwork(handlers.getState()));
              return;
            }
            if (parsed.path === '/action') {
              let cmd = parsed.query.get('cmd') || '';
              let deltaRaw = parsed.query.get('delta');
              let delta = deltaRaw !== null ? Number(deltaRaw) : undefined;
              if (parsed.method === 'POST' && parsed.body.trim()) {
                try {
                  const data = JSON.parse(parsed.body) as { cmd?: string; delta?: number };
                  if (typeof data.cmd === 'string') cmd = data.cmd;
                  if (typeof data.delta === 'number' && Number.isFinite(data.delta)) {
                    delta = data.delta;
                  }
                } catch (_) {
                  sendAndClose('400 Bad Request', { ok: false, error: 'invalid-json' });
                  return;
                }
              }
              if (!cmd) {
                sendAndClose('400 Bad Request', { ok: false, error: 'missing-cmd' });
                return;
              }
              const nextState = handlers.handleAction({ cmd, delta });
              sendAndClose('200 OK', attachArtwork(nextState));
              return;
            }
            sendAndClose('404 Not Found', { ok: false, error: 'not-found' });
          };

          const readCallback = {
            onInputStreamReady(stream: GeckoInputStream) {
              if (responded || closed) {
                try { scriptStream?.close(); } catch (_) {}
                try { inStream?.close(); } catch (_) {}
                return;
              }
              try {
                const avail = scriptStream?.available() || 0;
                if (avail === 0) {
                  if (rawBuf.length > 0) handleRaw();
                  else sendAndClose('400 Bad Request', { ok: false, error: 'empty' });
                  return;
                }
                rawBuf += scriptStream?.read(avail) || '';
                const headerEnd = rawBuf.indexOf('\r\n\r\n');
                if (headerEnd === -1) {
                  if (rawBuf.length > 16384) {
                    sendAndClose('413 Payload Too Large', { ok: false });
                    return;
                  }
                  stream.asyncWait(readCallback, 0, 0, mainThread);
                  return;
                }
                const headersPart = rawBuf.slice(0, headerEnd);
                const lenMatch = headersPart.match(/content-length:\s*(\d+)/i);
                const expectedBodyLen = lenMatch ? Number(lenMatch[1]) : 0;
                const currentBodyLen = rawBuf.length - (headerEnd + 4);
                if (currentBodyLen < expectedBodyLen && rawBuf.length < 65536) {
                  stream.asyncWait(readCallback, 0, 0, mainThread);
                  return;
                }
                handleRaw();
              } catch (_) {
                sendAndClose('500 Internal Server Error', { ok: false });
              }
            },
          };

          inStream.asyncWait(readCallback, 0, 0, mainThread);
        } catch (_) {
          try { scriptStream?.close(); } catch (_) {}
          try { inStream?.close(); } catch (_) {}
        }
      },
      onStopListening() {
        server = null;
      },
    });
  } catch (err) {
    // Port may already be occupied by a secondary window/instance; fail softly.
    console.warn('[Flownet StreamDeck bridge] could not start:', err);
    return () => {};
  }

  window.addEventListener('beforeunload', stop, { once: true });
  return () => {
    window.removeEventListener('beforeunload', stop);
    stop();
  };
}
