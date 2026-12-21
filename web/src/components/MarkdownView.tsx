import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import rehypeSanitize from 'rehype-sanitize';
import rehypeHighlight from 'rehype-highlight';
import 'highlight.js/styles/github-dark.css';

/**
 * Safe rendering of untrusted (model / tool) content: react-markdown does
 * not render raw HTML by default, and rehype-sanitize strips anything that
 * slips through. Links never navigate in a new tab with referrer leakage.
 */
export function MarkdownView({ content, className }: { content: string; className?: string }) {
  return (
    <div className={`markdown ${className ?? ''}`}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        rehypePlugins={[rehypeSanitize, rehypeHighlight]}
        components={{
          a: ({ children, href }) => (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {children}
            </a>
          ),
          img: ({ alt }) => <span className="muted">[image: {alt ?? ''}]</span>,
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
}
