import { useEffect, useState } from 'react';
import type { NativeModel, NativeResource, NativeTool } from '../../api/native-types.js';
import { createMockChatPort, type ChatPort } from '../chat/chat-port.js';

/**
 * Resource browser (task 01.4, mock only). Skills, extensions,
 * packages, prompts and commands come from an injected ChatPort
 * fixture — no host filesystem or profile access. Unavailable
 * resources show the fixture's safe reason, never a host path.
 */
export function ResourceBrowser({ port = createMockChatPort() }: { port?: ChatPort }) {
  const [resources, setResources] = useState<NativeResource[]>([]);
  const [models, setModels] = useState<NativeModel[]>([]);
  const [tools, setTools] = useState<NativeTool[]>([]);
  const [filter, setFilter] = useState<string>('all');

  useEffect(() => {
    let cancelled = false;
    void Promise.all([port.listResources(), port.listModels(), port.listTools()])
      .then(([found, foundModels, foundTools]) => {
        if (cancelled) return;
        setResources(found);
        setModels(foundModels);
        setTools(foundTools);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [port]);

  const kinds = ['all', ...Array.from(new Set(resources.map((r) => r.kind)))];
  const visible = filter === 'all' ? resources : resources.filter((r) => r.kind === filter);

  return (
    <section className="resource-browser">
      <h2>Resources (mock)</h2>
      <label>
        Kind{' '}
        <select value={filter} onChange={(event) => setFilter(event.target.value)}>
          {kinds.map((kind) => (
            <option key={kind} value={kind}>
              {kind}
            </option>
          ))}
        </select>
      </label>
      {visible.length === 0 ? (
        <p className="muted">No resources in mock data for this filter.</p>
      ) : (
        <ul className="resource-list">
          {visible.map((resource) => (
            <li key={resource.id} className="resource-item">
              <span className="resource-name">
                {resource.name} <span className="muted">({resource.kind})</span>
              </span>
              <span className="resource-description">{resource.description}</span>
              {resource.fingerprint ? (
                <span className="resource-fingerprint muted">{resource.fingerprint}</span>
              ) : null}
              {resource.status ? <span className="resource-status">{resource.status}</span> : null}
              {resource.available ? (
                <span className="resource-available">Available</span>
              ) : (
                <span className="resource-unavailable">
                  Unavailable: {resource.unavailableReason ?? 'unknown reason'}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      <h3>Models</h3>
      <ul className="resource-list">
        {models.map((model) => (
          <li key={model.id} className="resource-item">
            <span className="resource-name">{model.id}</span>
            <span className="muted">
              {model.available ? 'Available' : `Unavailable in mock mode (${model.provider})`}
            </span>
          </li>
        ))}
      </ul>
      <h3>Tools</h3>
      <ul className="resource-list">
        {tools.map((tool) => (
          <li key={tool.id} className="resource-item">
            <span className="resource-name">{tool.name}</span>
            <span className="muted">
              {tool.description} — {tool.enabled ? 'enabled' : 'disabled'}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
