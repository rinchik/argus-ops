import type { NativeMessage } from '../../api/native-types.js';
import { CopyButton } from '../../components/ui.js';
import { MarkdownView } from '../../components/MarkdownView.js';

/**
 * Conversation list (task 01.3). Assistant text renders through the
 * existing sanitized MarkdownView; user/system/tool text renders as
 * plain text. Tool calls render as status cards. No raw HTML.
 */
export function MessageList({ messages }: { messages: NativeMessage[] }) {
  if (messages.length === 0) {
    return <p className="muted">No messages yet in mock data.</p>;
  }
  return (
    <ul className="message-list">
      {messages.map((message) => (
        <li key={message.id} className={`message message-${message.role}`} data-role={message.role}>
          <div className="message-header">
            <span className="message-role">{message.role}</span>
            <CopyButton text={message.text} label="Copy message" />
          </div>
          {message.role === 'assistant' ? (
            <MarkdownView content={message.text} />
          ) : (
            <p className="message-text">{message.text}</p>
          )}
          {message.toolCalls.map((toolCall) => (
            <div key={toolCall.id} className="tool-card" data-status={toolCall.status}>
              <span className="tool-name">{toolCall.name}</span>
              <span className="tool-status">{toolCall.status}</span>
            </div>
          ))}
        </li>
      ))}
    </ul>
  );
}
