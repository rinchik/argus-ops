import { useState } from 'react';

export interface ModelOption {
  readonly id: string;
  readonly provider: string;
  readonly available: boolean;
}

export const THINKING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;

/**
 * Model/thinking selector (task 05.4). Only options supplied
 * by the authenticated API (local allowlist) can be chosen;
 * no free-text cloud model entry is possible.
 */
export function ModelSelector({
  models,
  onSelect,
}: {
  models: readonly ModelOption[];
  onSelect: (model: string, thinking: string) => void;
}) {
  const [model, setModel] = useState(models[0]?.id ?? '');
  const [thinking, setThinking] = useState<string>('medium');
  return (
    <div className="model-selector">
      <label>
        Model
        <select
          aria-label="Model"
          value={model}
          onChange={(event) => {
            setModel(event.target.value);
            onSelect(event.target.value, thinking);
          }}
        >
          {models
            .filter((option) => option.available)
            .map((option) => (
              <option key={option.id} value={option.id}>
                {option.id}
              </option>
            ))}
        </select>
      </label>
      <label>
        Thinking
        <select
          aria-label="Thinking"
          value={thinking}
          onChange={(event) => {
            setThinking(event.target.value);
            onSelect(model, event.target.value);
          }}
        >
          {THINKING_LEVELS.map((level) => (
            <option key={level} value={level}>
              {level}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
