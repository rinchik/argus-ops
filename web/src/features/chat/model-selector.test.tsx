import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ModelSelector } from './ModelSelector.js';

afterEach(() => cleanup());

describe('ModelSelector (05.4)', () => {
  it('only offers allowlisted models and reports selection', () => {
    const onSelect = vi.fn();
    render(
      <ModelSelector
        models={[
          { id: 'local-model-1', provider: 'local', available: true },
          { id: 'unavailable-1', provider: 'local', available: false },
        ]}
        onSelect={onSelect}
      />,
    );
    const select = screen.getByLabelText('Model') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['local-model-1']);
    fireEvent.change(screen.getByLabelText('Thinking'), { target: { value: 'high' } });
    expect(onSelect).toHaveBeenCalledWith('local-model-1', 'high');
  });
});
