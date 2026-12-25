import { useEffect, useState } from 'react';
import type { Attachment } from '../api/types.js';
import { apiToken } from '../api/client.js';

/** One stored attachment, fetched as an authenticated blob (never an
 *  external URL). Images render inline; other files become a download
 *  link. Phase 10/11 display. */
function AttachmentItem({ attachment }: { attachment: Attachment }) {
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;
    const headers: Record<string, string> = {};
    const token = apiToken();
    if (token) headers['Authorization'] = `Bearer ${token}`;
    fetch(`/v1/attachments/${encodeURIComponent(attachment.id)}`, { headers })
      .then((res) => (res.ok ? res.blob() : null))
      .then((blob) => {
        if (blob && !cancelled) {
          objectUrl = URL.createObjectURL(blob);
          setBlobUrl(objectUrl);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [attachment.id]);

  // Only raster images render inline; SVG/HTML are download-only (06.2).
  const isImage = attachment.mime_type === 'image/png' || attachment.mime_type === 'image/jpeg';
  return (
    <figure className="attachment">
      {isImage && blobUrl ? <img src={blobUrl} alt={attachment.filename} /> : null}
      {blobUrl ? (
        <a href={blobUrl} download={attachment.filename}>
          {attachment.filename} ({attachment.mime_type}, {attachment.size_bytes} bytes)
        </a>
      ) : (
        <span className="muted">
          {attachment.filename} ({attachment.mime_type}, {attachment.size_bytes} bytes) — loading…
        </span>
      )}
    </figure>
  );
}

export function Attachments({ attachments }: { attachments: Attachment[] }) {
  if (attachments.length === 0) return null;
  return (
    <div className="attachments">
      {attachments.map((attachment) => (
        <AttachmentItem key={attachment.id} attachment={attachment} />
      ))}
    </div>
  );
}
