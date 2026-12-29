'use client';

import { readLocalFileDataUrl } from '@/argus-api';
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ComponentProps,
  type MouseEvent,
} from 'react';
import ReactMarkdown, { type Components, type ExtraProps } from 'react-markdown';
import {
  isDirectLocalFileHref,
  parsePdfPageFragment,
  resolveLocalFileHref,
} from '@/lib/file-links';
import {
  markdownRehypePlugins,
  markdownRemarkPlugins,
  markdownUrlTransform,
  normalizeDisplayMath,
} from '@/lib/markdown';
import { ImagePreview } from './ImagePreview';
import { MermaidBlock, CodeBlock } from './MermaidBlock';

const MarkdownLinkContext = createContext(false);

interface MarkdownBodyProps {
  children: string;
  className?: string;
  isStreaming?: boolean;
  cwd?: string;
  onOpenFile?: (filePath: string, page?: number) => void;
}

function MarkdownImage({
  src,
  alt,
  cwd,
  ...props
}: ComponentProps<'img'> & ExtraProps & { cwd?: string }) {
  const insideLink = useContext(MarkdownLinkContext);
  delete props.node;
  const href = typeof src === 'string' ? src : undefined;
  const filePath = href ? resolveLocalFileHref(href, cwd) : null;
  const [resolvedLocal, setResolvedLocal] = useState<string | null>(null);
  useEffect(() => {
    if (!filePath) {
      setResolvedLocal(null);
      return;
    }
    let cancelled = false;
    void readLocalFileDataUrl(filePath).then((url) => {
      if (!cancelled) setResolvedLocal(url);
    });
    return () => {
      cancelled = true;
    };
  }, [filePath]);
  const imageSrc = filePath
    ? (resolvedLocal ?? undefined)
    : href && isDirectLocalFileHref(href)
      ? undefined
      : href;
  // Dynamic local paths are served directly by the file API.
  const image = <img src={imageSrc} alt={alt ?? ''} loading="lazy" {...props} />;
  if (!imageSrc || insideLink) return image;
  return (
    <ImagePreview src={imageSrc} alt={alt ?? ''} className="markdown-image">
      {image}
    </ImagePreview>
  );
}

export function MarkdownBody({
  children,
  className,
  isStreaming,
  cwd,
  onOpenFile,
}: MarkdownBodyProps) {
  const normalizedMarkdown = useMemo(() => normalizeDisplayMath(children), [children]);
  // Stable renderer identities keep stateful blocks mounted across message hover updates.
  const components = useMemo<Components>(
    () => ({
      code({ className, children, ...props }) {
        const lang = className?.replace('language-', '').toLowerCase() ?? '';
        const raw = String(children);
        const isBlock = className?.includes('language-') || raw.includes('\n');
        if (isBlock) {
          if (lang === 'mermaid') {
            return (
              <MermaidBlock
                code={raw.replace(/\n$/, '')}
                isStreaming={isStreaming}
                defaultPreview
              />
            );
          }
          return <CodeBlock code={raw.replace(/\n$/, '')} lang={lang} isStreaming={isStreaming} />;
        }
        return (
          <code className="markdown-inline-code" {...props}>
            {children}
          </code>
        );
      },
      pre({ children }) {
        return <>{children}</>;
      },
      a({ href, children, ...props }) {
        // `node` is react-markdown metadata, not a DOM attribute.
        delete props.node;
        const filePath = onOpenFile ? resolveLocalFileHref(href, cwd) : null;
        const openFile = onOpenFile;
        if (!filePath || !openFile) {
          // A file:// (or drive-path) link that does not resolve to
          // an approved root must never reach the browser as a
          // navigation target: render it as inert text instead.
          if (href && isDirectLocalFileHref(href)) {
            return (
              <MarkdownLinkContext.Provider value={true}>
                <span>{children}</span>
              </MarkdownLinkContext.Provider>
            );
          }
          return (
            <MarkdownLinkContext.Provider value={true}>
              <a href={href} {...props} target="_blank" rel="noopener noreferrer">
                {children}
              </a>
            </MarkdownLinkContext.Provider>
          );
        }

        // Never render the raw file:/drive href: a modifier or
        // middle click would bypass preventDefault and the browser
        // would attempt a file:/// load (Firefox security error).
        // Use a harmless placeholder and open through the scoped
        // file API for every click kind.
        const open = (event: MouseEvent<HTMLAnchorElement>) => {
          event.preventDefault();
          openFile(filePath, parsePdfPageFragment(href) ?? undefined);
        };

        return (
          <MarkdownLinkContext.Provider value={true}>
            <a href="#" {...props} onClick={open} onAuxClick={open}>
              {children}
            </a>
          </MarkdownLinkContext.Provider>
        );
      },
      img(props) {
        return <MarkdownImage cwd={cwd} {...props} />;
      },
      table({ children }) {
        return (
          <div className="markdown-table-wrap">
            <table>{children}</table>
          </div>
        );
      },
    }),
    [cwd, isStreaming, onOpenFile],
  );

  return (
    <div className={['markdown-body', className].filter(Boolean).join(' ')}>
      <ReactMarkdown
        remarkPlugins={markdownRemarkPlugins}
        rehypePlugins={markdownRehypePlugins}
        urlTransform={onOpenFile ? markdownUrlTransform : undefined}
        components={components}
      >
        {normalizedMarkdown}
      </ReactMarkdown>
    </div>
  );
}
