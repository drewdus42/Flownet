import React, { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { SavedCredential } from '../types';
import { getDisplayHost, getFallbackFavicon, normalizeUserInputToUrl } from '../utils/url';

interface PasswordsModalProps {
  isOpen: boolean;
  credentials: SavedCredential[];
  passkeyNotice?: string | null;
  onAddCredential: (cred: { url: string; username: string; password: string }) => void;
  onBulkImportCredentials: (
    creds: Array<{ name?: string; url: string; username: string; password: string }>
  ) => void;
  onDeleteCredential: (id: string) => void;
  onClose: () => void;
}

function parseCsvLines(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field.trim());
      field = '';
    } else if (ch === '\r' || ch === '\n') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field.trim());
      if (row.some((cell) => cell.length > 0)) rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field.trim());
    if (row.some((cell) => cell.length > 0)) rows.push(row);
  }
  return rows;
}

export const PasswordsModal: React.FC<PasswordsModalProps> = ({
  isOpen,
  credentials,
  passkeyNotice,
  onAddCredential,
  onBulkImportCredentials,
  onDeleteCredential,
  onClose,
}) => {
  const [search, setSearch] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [url, setUrl] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [revealed, setRevealed] = useState<Record<string, boolean>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [importStatus, setImportStatus] = useState<string | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return credentials.filter(
      (c) =>
        !q ||
        c.host.toLowerCase().includes(q) ||
        c.username.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q)
    );
  }, [credentials, search]);

  if (!isOpen) return null;

  const handleImportCsv = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const rows = parseCsvLines(text);
      if (rows.length < 2) {
        setImportStatus('No logins found in CSV file.');
        return;
      }
      const headers = rows[0].map((h) => h.toLowerCase());
      const urlIdx = headers.findIndex((h) =>
        ['url', 'origin_url', 'login_uri', 'website', 'hostname'].includes(h)
      );
      const userIdx = headers.findIndex((h) =>
        ['username', 'login_username', 'user', 'email'].includes(h)
      );
      const passIdx = headers.findIndex((h) =>
        ['password', 'login_password', 'pass'].includes(h)
      );
      const nameIdx = headers.findIndex((h) => ['name', 'title'].includes(h));

      if (urlIdx === -1 || passIdx === -1) {
        setImportStatus('CSV must include url and password columns (Chrome/Edge/Firefox/Bitwarden format).');
        return;
      }

      const imported: Array<{ name?: string; url: string; username: string; password: string }> = [];
      for (let i = 1; i < rows.length; i++) {
        const r = rows[i];
        const rawUrl = r[urlIdx] || '';
        const rawPass = r[passIdx] || '';
        if (!rawUrl || !rawPass) continue;
        imported.push({
          name: nameIdx !== -1 ? r[nameIdx] : undefined,
          url: normalizeUserInputToUrl(rawUrl),
          username: userIdx !== -1 ? r[userIdx] || '' : '',
          password: rawPass,
        });
      }

      if (imported.length > 0) {
        onBulkImportCredentials(imported);
        setImportStatus(`Imported ${imported.length} logins from ${file.name}.`);
      } else {
        setImportStatus('No valid logins found in CSV.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="passwords-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <KeyRound size={17} />
            <h2>Passwords Vault</h2>
            <span className="pill-count">{credentials.length}</span>
          </div>
          <button className="frame-btn" onClick={onClose} title="Close & Lock">
            <X size={17} />
          </button>
        </div>

        <div className="passwords-body">
          <div className="vault-banner">
            <ShieldCheck size={15} />
            <span>
              {passkeyNotice ||
                'Unlocked via Windows Hello. Automatically re-locks when you close this modal.'}
            </span>
          </div>

          <div className="bm-toolbar">
            <div className="bm-search-box">
              <Search size={14} />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search sites or usernames..."
              />
            </div>
            <label className="btn-ghost-sm" style={{ cursor: 'pointer' }} title="Import passwords CSV from Chrome, Firefox, Edge, Brave, or Bitwarden">
              <Upload size={14} />
              <span>Import CSV</span>
              <input type="file" accept=".csv" hidden onChange={handleImportCsv} />
            </label>
            <button className="btn-accent-sm" onClick={() => setShowAdd((v) => !v)}>
              <Plus size={14} />
              <span>Add Login</span>
            </button>
          </div>

          {importStatus && <div className="status-banner">{importStatus}</div>}

          {showAdd && (
            <form
              className="bm-add-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (!url.trim() || !password) return;
                onAddCredential({
                  url: normalizeUserInputToUrl(url),
                  username: username.trim(),
                  password,
                });
                setUrl('');
                setUsername('');
                setPassword('');
                setShowAdd(false);
              }}
            >
              <input
                type="text"
                className="text-input"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="Site URL (e.g. github.com)"
                required
              />
              <input
                type="text"
                className="text-input"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Username / Email"
              />
              <input
                type="password"
                className="text-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Password"
                required
              />
              <button type="submit" className="btn-accent-sm">
                Save
              </button>
            </form>
          )}

          <div className="bm-items-list">
            {filtered.length === 0 ? (
              <div className="bm-empty">No saved logins yet.</div>
            ) : (
              filtered.map((c) => {
                const fav = getFallbackFavicon(c.url);
                const isShown = Boolean(revealed[c.id]);
                return (
                  <div key={c.id} className="bm-item-row">
                    <div className="bm-item-fav">
                      {fav ? <img src={fav} alt="" /> : <KeyRound size={15} />}
                    </div>
                    <div className="bm-item-info">
                      <div className="bm-item-title">{c.name || getDisplayHost(c.url)}</div>
                      <div className="bm-item-url">
                        {c.username || '(no username)'} ·{' '}
                        <code>{isShown ? c.password : '••••••••••'}</code>
                      </div>
                    </div>
                    <button
                      className="frame-btn"
                      onClick={() =>
                        setRevealed((prev) => ({ ...prev, [c.id]: !prev[c.id] }))
                      }
                      title={isShown ? 'Hide' : 'Reveal'}
                    >
                      {isShown ? <EyeOff size={14} /> : <Eye size={14} />}
                    </button>
                    <button
                      className="frame-btn"
                      onClick={() => {
                        void navigator.clipboard?.writeText(c.password);
                        setCopiedId(c.id);
                        setTimeout(() => setCopiedId(null), 1500);
                      }}
                      title="Copy password"
                    >
                      {copiedId === c.id ? <Check size={14} /> : <Copy size={14} />}
                    </button>
                    <button
                      className="frame-btn danger"
                      onClick={() => onDeleteCredential(c.id)}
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
  );
};
