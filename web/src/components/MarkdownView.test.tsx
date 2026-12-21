import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { MarkdownView } from './MarkdownView.js';

describe('MarkdownView safe rendering', () => {
  it('renders markdown and code blocks without executing raw HTML', () => {
    const { container } = render(
      <MarkdownView content={'# Title\n\n<script>alert(1)</script>\n\n```ts\nconst x = 1;\n```'} />,
    );
    expect(screen.getByText('Title')).toBeInTheDocument();
    expect(container.querySelector('script')).toBeNull();
    expect(container.innerHTML).not.toContain('<script>');
    expect(container.querySelector('pre code')).not.toBeNull();
  });

  it('does not render images as network loads', () => {
    const { container } = render(
      <MarkdownView content={'![alt text](https://example.com/x.png)'} />,
    );
    expect(container.querySelector('img')).toBeNull();
    expect(screen.getByText(/image: alt text/)).toBeInTheDocument();
  });
});
