import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { BranchTree } from './BranchTree.js';
import { ExtensionWidget } from './ExtensionWidget.js';
import { SlashAutocomplete } from './SlashAutocomplete.js';

afterEach(() => cleanup());

describe('extension parity components (06.6)', () => {
  it('drops HTML-bearing widget fields and renders safe rows', () => {
    const { container } = render(
      <ExtensionWidget
        data={{
          title: 'Status',
          text: 'all good',
          rows: [
            { label: 'Model', value: 'local-1' },
            { label: 'Bad', value: '<script>alert(1)</script>' },
          ],
        }}
      />,
    );
    expect(screen.getByText('Status')).toBeTruthy();
    expect(container.innerHTML).not.toContain('<script>');
  });

  it('suggests only reviewed commands and skills', () => {
    render(<SlashAutocomplete input="/gi" commands={['get_state']} skills={['git-helper']} />);
    expect(screen.queryByText('/get_state')).toBeNull();
    expect(screen.getByText('/git-helper')).toBeTruthy();
  });

  it('renders branch lineage with opaque refs', () => {
    render(
      <BranchTree
        nodes={[{ ref: 'ns_1', title: 'Root', children: [{ ref: 'ns_2', title: 'Fork' }] }]}
      />,
    );
    expect(screen.getByText('Root')).toBeTruthy();
    expect(screen.getByText('Fork')).toBeTruthy();
  });
});
