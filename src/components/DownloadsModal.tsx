import React from 'react';
import {
  Download,
  ExternalLink,
  FolderOpen,
  RotateCw,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import {
  cancelDownload,
  clearCompletedDownloads,
  DownloadItemInfo,
  openDownloadFile,
  removeDownloadItem,
  retryDownload,
  showDownloadInFolder,
} from '../utils/nativeBridge';

interface DownloadsModalProps {
  isOpen: boolean;
  downloads: DownloadItemInfo[];
  onClose: () => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let val = bytes;
  let i = 0;
  while (val >= 1024 && i < units.length - 1) {
    val /= 1024;
    i += 1;
  }
  return `${val >= 10 || i === 0 ? Math.round(val) : val.toFixed(1)} ${units[i]}`;
}

export const DownloadsModal: React.FC<DownloadsModalProps> = ({
  isOpen,
  downloads,
  onClose,
}) => {
  if (!isOpen) return null;

  const hasFinished = downloads.some((d) => d.state !== 'downloading');

  return (
    <div className="modal-backdrop" onPointerDown={onClose}>
      <div
        className="downloads-modal"
        onPointerDown={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div className="modal-title-row">
            <Download size={17} />
            <h2>Downloads</h2>
            {downloads.length > 0 && (
              <span className="pill-count">{downloads.length}</span>
            )}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {hasFinished && (
              <button
                type="button"
                className="btn-ghost-sm"
                onClick={() => void clearCompletedDownloads()}
              >
                Clear Completed
              </button>
            )}
            <button type="button" className="frame-btn" onClick={onClose}>
              <X size={17} />
            </button>
          </div>
        </div>

        <div className="downloads-list">
          {downloads.length === 0 ? (
            <div className="downloads-empty">
              <Download size={28} />
              <div className="downloads-empty-title">No downloads yet</div>
              <div className="downloads-empty-sub">
                Files you download from any frame will appear here.
              </div>
            </div>
          ) : (
            downloads.map((item) => {
              const isDownloading = item.state === 'downloading';
              const isCompleted = item.state === 'completed';
              const canRetry =
                item.state === 'failed' ||
                item.state === 'canceled' ||
                item.state === 'paused';

              let statusText = '';
              if (isDownloading) {
                statusText =
                  item.totalBytes > 0
                    ? `${formatBytes(item.currentBytes)} of ${formatBytes(item.totalBytes)} · ${item.progress}%`
                    : `${formatBytes(item.currentBytes)} downloaded…`;
              } else if (isCompleted) {
                statusText =
                  item.totalBytes > 0
                    ? `Completed · ${formatBytes(item.totalBytes)}`
                    : item.currentBytes > 0
                    ? `Completed · ${formatBytes(item.currentBytes)}`
                    : 'Completed';
              } else if (item.state === 'paused') {
                statusText = `Paused · ${item.progress}%`;
              } else if (item.state === 'canceled') {
                statusText = 'Cancelled';
              } else {
                statusText = 'Failed';
              }

              return (
                <div key={item.id} className={`dl-item state-${item.state}`}>
                  <div className="dl-item-main">
                    <div className="dl-item-name" title={item.targetPath || item.filename}>
                      {item.filename}
                    </div>
                    <div className="dl-item-meta">{statusText}</div>
                    {isDownloading && (
                      <div className="dl-progress-track">
                        <div
                          className="dl-progress-fill"
                          style={{ width: `${Math.max(4, item.progress)}%` }}
                        />
                      </div>
                    )}
                  </div>
                  <div className="dl-item-actions">
                    {isCompleted && (
                      <>
                        <button
                          type="button"
                          className="frame-btn"
                          onClick={() => void openDownloadFile(item.id)}
                          title="Open file"
                        >
                          <ExternalLink size={15} />
                        </button>
                        <button
                          type="button"
                          className="frame-btn"
                          onClick={() => void showDownloadInFolder(item.id)}
                          title="Show in folder"
                        >
                          <FolderOpen size={15} />
                        </button>
                      </>
                    )}
                    {isDownloading && (
                      <button
                        type="button"
                        className="frame-btn danger"
                        onClick={() => void cancelDownload(item.id)}
                        title="Cancel download"
                      >
                        <XCircle size={15} />
                      </button>
                    )}
                    {canRetry && (
                      <button
                        type="button"
                        className="frame-btn"
                        onClick={() => void retryDownload(item.id)}
                        title="Retry download"
                      >
                        <RotateCw size={15} />
                      </button>
                    )}
                    <button
                      type="button"
                      className="frame-btn danger"
                      onClick={() => void removeDownloadItem(item.id)}
                      title="Remove from list"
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
  );
};
