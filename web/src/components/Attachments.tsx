export interface AttachmentView {
  readonly id: string;
  readonly taskId: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
  readonly sha256: string;
}

/**
 * Attachment list (task 06.2). Downloads use the
 * authenticated attachment endpoint; only raster images
 * are ever previewed inline, and never as raw HTML/SVG.
 */
export function Attachments({ attachments }: { attachments: readonly AttachmentView[] }) {
  if (attachments.length === 0) return <p className="muted">No attachments.</p>;
  return (
    <ul className="attachment-list">
      {attachments.map((attachment) => (
        <li key={attachment.id} className="attachment-item">
          {attachment.mimeType} ({attachment.sizeBytes} bytes){' '}
          <a href={`/v1/native-media/${attachment.taskId}/${attachment.id}`} download>
            Download
          </a>
        </li>
      ))}
    </ul>
  );
}
