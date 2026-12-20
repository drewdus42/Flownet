import React, { useState } from 'react';
import {
  ArrowRight,
  Check,
  Copy,
  Download,
  ExternalLink,
  Sparkles,
  X,
} from 'lucide-react';
import { formatBytes, UpdateCheckResult } from '../utils/updater';

interface UpdateModalProps {
  isOpen: boolean;
  update: UpdateCheckResult | null;
  downloading?: boolean;
  downloadProgress?: {
    percent: number;
    currentBytes: number;
    totalBytes: number;
    status: string;
  } | null;
  onDownloadUpdate: (update: UpdateCheckResult) => void;
  onOpenReleasePage: (url: string) => void;
  onSkipVersion: (version: string) => void;
  onClose: () => void;
}

function renderInlineMarkdown(text: string): React.ReactNode[] {
  const parts: React.ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = regex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      parts.push(<strong key={key++}>{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('`') && token.endsWith('`')) {
      parts.push(
        <code key={key++} className="update-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const m = token.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (m) {
        parts.push(
          <span key={key++} className="update-md-link" title={m[2]}>
            {m[1]}
          </span>
        );
      } else {
        parts.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }
  if (lastIndex < text.length) {
    parts.push(text.slice(lastIndex));
  }
  return parts;
}

export const ChangelogView: React.FC<{ markdown: string }> = ({ markdown }) => {
  const lines = (markdown || '').replace(/\r\n/g, '\n').split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: React.ReactNode[] = [];
  let key = 0;

  const flushList = () => {
    if (listItems.length > 0) {
      elements.push(
        <ul key={`ul-${key++}`} className="update-changelog-list">
          {listItems}
        </ul>
      );
      listItems = [];
    }
  };

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) {
      flushList();
      continue;
    }
    if (line.startsWith('### ')) {
      flushList();
      elements.push(
        <h4 key={`h4-${key++}`} className="update-changelog-h4">
          {renderInlineMarkdown(line.slice(4))}
        </h4>
      );
    } else if (line.startsWith('## ')) {
      flushList();
      elements.push(
        <h3 key={`h3-${key++}`} className="update-changelog-h3">
          {renderInlineMarkdown(line.slice(3))}
        </h3>
      );
    } else if (line.startsWith('# ')) {
      flushList();
      elements.push(
        <h3 key={`h2-${key++}`} className="update-changelog-h3">
          {renderInlineMarkdown(line.slice(2))}
        </h3>
      );
    } else if (/^[-*+]\s+/.test(line)) {
      listItems.push(
        <li key={`li-${key++}`}>{renderInlineMarkdown(line.replace(/^[-*+]\s+/, ''))}</li>
      );
    } else {
      flushList();
      elements.push(
        <p key={`p-${key++}`} className="update-changelog-p">
          {renderInlineMarkdown(line)}
        </p>
      );
    }
  }
  flushList();

  if (elements.length === 0) {
    return (
      <p className="update-changelog-empty">
        No changelog notes were included with this release.
      </p>
    );
  }

  return <div className="update-changelog">{elements}</div>;
};

export const UpdateModal: React.FC<UpdateModalProps> = ({
  isOpen,
  update,
  downloading = false,
  downloadProgress = null,
  onDownloadUpdate,
  onOpenReleasePage,
  onSkipVersion,
  onClose,
}) => {
  const [copiedCmd, setCopiedCmd] = useState(false);

  if (!isOpen || !update) return null;

  const dateLabel = update.publishedAt
    ? new Date(update.publishedAt).toLocaleDateString(undefined, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : '';
  const sizeLabel = formatBytes(update.downloadSizeBytes);
  const archCmd =
    update.platform === 'linux' && update.downloadFileName
      ? `sudo pacman -U ~/Downloads/${update.downloadFileName}`
      : '';

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div className="update-modal" onPointerDown={(e) => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-title-row">
            <Sparkles size={17} className="update-sparkle-icon" />
            <h2>Update Available</h2>
          </div>
          <button className="frame-btn" onClick={onClose} title="Close">
            <X size={17} />
          </button>
        </div>

        <div className="update-modal-body">
          <div className="update-version-banner">
            <div className="update-version-pills">
              <span className="update-ver-pill current">v{update.currentVersion}</span>
              <ArrowRight size={14} className="update-ver-arrow" />
              <span className="update-ver-pill latest">v{update.latestVersion}</span>
            </div>
            <div className="update-release-meta">
              <span className="update-release-title">{update.releaseName}</span>
              {dateLabel && <span className="update-release-date">Released {dateLabel}</span>}
            </div>
          </div>

          <div className="update-changelog-box">
            <div className="update-changelog-label">What&apos;s New</div>
            <ChangelogView markdown={update.changelog} />
          </div>

          {downloading && downloadProgress && (
            <div className="update-progress-wrap">
              <div className="update-progress-meta">
                <span>
                  {downloadProgress.status === 'installing'
                    ? 'Launching installer and restarting Flownet...'
                    : `Downloading ${update.downloadFileName || `v${update.latestVersion}`}...`}
                </span>
                <span>
                  {downloadProgress.totalBytes > 0
                    ? `${downloadProgress.percent}% · ${formatBytes(downloadProgress.currentBytes)} / ${formatBytes(downloadProgress.totalBytes)}`
                    : downloadProgress.percent > 0
                    ? `${downloadProgress.percent}%`
                    : 'Connecting...'}
                </span>
              </div>
              <div className="update-progress-bar">
                <div
                  className={`update-progress-fill ${
                    downloadProgress.percent === 0 && downloadProgress.status === 'downloading'
                      ? 'indeterminate'
                      : ''
                  }`}
                  style={{ width: `${Math.max(4, downloadProgress.percent)}%` }}
                />
              </div>
            </div>
          )}

          {archCmd && (
            <div className="update-linux-cmd">
              <div className="update-linux-cmd-label">Install on Arch Linux after downloading:</div>
              <div className="update-linux-cmd-row">
                <code>{archCmd}</code>
                <button
                  type="button"
                  className="btn-ghost-sm"
                  onClick={() => {
                    void navigator.clipboard?.writeText(archCmd);
                    setCopiedCmd(true);
                    window.setTimeout(() => setCopiedCmd(false), 1800);
                  }}
                >
                  {copiedCmd ? <Check size={13} /> : <Copy size={13} />}
                  <span>{copiedCmd ? 'Copied' : 'Copy'}</span>
                </button>
              </div>
            </div>
          )}
        </div>

        <div className="update-modal-footer">
          <div className="update-footer-left">
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => onSkipVersion(update.latestVersion)}
            >
              Skip v{update.latestVersion}
            </button>
            <button
              type="button"
              className="btn-ghost-sm"
              onClick={() => onOpenReleasePage(update.releaseUrl)}
            >
              <ExternalLink size={13} />
              <span>View on GitHub</span>
            </button>
          </div>
          <div className="update-footer-right">
            <button type="button" className="btn-ghost" onClick={onClose}>
              Later
            </button>
            <button
              type="button"
              className="btn-accent"
              disabled={downloading}
              onClick={() => onDownloadUpdate(update)}
            >
              <Download size={14} />
              <span>
                {downloading
                  ? downloadProgress?.status === 'installing'
                    ? 'Restarting...'
                    : downloadProgress && downloadProgress.percent > 0
                    ? `Downloading ${downloadProgress.percent}%`
                    : 'Downloading...'
                  : update.downloadUrl
                  ? `Download Update${sizeLabel ? ` (${sizeLabel})` : ''}`
                  : 'Open Download Page'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
