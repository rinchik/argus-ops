import { api } from '../api/client.js';
import { useApi } from '../hooks/useApi.js';
import { Card, StatCard } from '../components/Charts.js';
import { CopyButton, EmptyState, ErrorState, Loading } from '../components/ui.js';
import { JsonView } from '../components/JsonView.js';
import { formatDateTime, formatNumber } from '../lib/format.js';
import type { PackageInfo, ResourceItem } from '../api/types.js';

function ItemTable({ items, kind }: { items: ResourceItem[]; kind: string }) {
  if (items.length === 0) return <EmptyState title={`No ${kind} found.`} />;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Source</th>
          <th>Description</th>
          <th>Valid</th>
          <th>Path</th>
        </tr>
      </thead>
      <tbody>
        {items.map((item) => (
          <tr key={`${item.kind}-${item.path}`}>
            <td className="mono">{item.name}</td>
            <td>{item.source}</td>
            <td>
              {item.description ?? '—'}
              {item.issues.length ? (
                <span className="warning"> {item.issues.join('; ')}</span>
              ) : null}
            </td>
            <td>{item.valid ? 'yes' : 'no'}</td>
            <td className="mono path">{item.path}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PackageTable({ packages }: { packages: PackageInfo[] }) {
  if (packages.length === 0) return <EmptyState title="No packages found." />;
  return (
    <table className="table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Version</th>
          <th>Resolution</th>
          <th>Resources</th>
          <th>Valid</th>
          <th>Source</th>
        </tr>
      </thead>
      <tbody>
        {packages.map((pkg) => (
          <tr key={`${pkg.name}-${pkg.source}`}>
            <td className="mono">{pkg.name}</td>
            <td>{pkg.version ?? '—'}</td>
            <td>{pkg.resolution}</td>
            <td>
              {pkg.extensions.length} ext · {pkg.skills.length} skills · {pkg.prompts.length}{' '}
              prompts · {pkg.themes.length} themes
            </td>
            <td>{pkg.valid ? 'yes' : `no — ${pkg.issues.join('; ')}`}</td>
            <td className="mono path">{pkg.source}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Resources() {
  const { data, loading, error, refresh } = useApi(() => api.resources(), []);
  if (loading) return <Loading label="Scanning Pi resources…" />;
  if (error || !data) return <ErrorState error={error} onRetry={refresh} />;

  const liveCommands = data.live?.available
    ? (data.live.commands as { name?: string; source?: string; description?: string }[])
    : [];
  const liveModels = data.live?.available
    ? (data.live.models as { id?: string; provider?: string }[])
    : [];

  return (
    <div className="page">
      <div className="page-head">
        <h1>Resources</h1>
        <p className="muted">
          Read-only inventory of the containerized Pi instance, scanned at{' '}
          {formatDateTime(data.scannedAt)}. The host Pi configuration is never mounted or read.
          Extensions execute when Pi loads them — review unfamiliar ones before enabling them.
        </p>
      </div>

      <div className="stat-grid">
        <StatCard label="Skills" value={formatNumber(data.counts.skills)} />
        <StatCard label="Extensions" value={formatNumber(data.counts.extensions)} />
        <StatCard label="Prompt templates" value={formatNumber(data.counts.promptTemplates)} />
        <StatCard label="Packages" value={formatNumber(data.counts.packages)} />
        <StatCard label="Invalid" value={formatNumber(data.counts.invalid)} />
        <StatCard
          label="Live Pi diagnostics"
          value={data.live?.available ? 'Available' : 'Unavailable'}
          sub={data.live?.error ?? undefined}
        />
      </div>

      {data.diagnostics.length > 0 ? (
        <div className="warning-box" role="status">
          {data.diagnostics.map((diagnostic) => (
            <p key={diagnostic}>{diagnostic}</p>
          ))}
        </div>
      ) : null}

      <Card title="Effective configuration">
        <dl className="detail-table">
          <div className="field">
            <dt>Agent directory</dt>
            <dd className="mono">{data.agentDir}</dd>
          </div>
          <div className="field">
            <dt>Provider / model</dt>
            <dd>
              {data.pi.provider ?? '—'} / {data.pi.model ?? '—'}
            </dd>
          </div>
          <div className="field">
            <dt>Tool allowlist</dt>
            <dd className="mono">{data.pi.tools.join(', ') || '—'}</dd>
          </div>
          <div className="field">
            <dt>Disabled</dt>
            <dd>
              {[
                data.pi.noExtensions && 'extensions',
                data.pi.noSkills && 'skills',
                data.pi.noPromptTemplates && 'prompt templates',
              ]
                .filter(Boolean)
                .join(', ') || 'none'}
            </dd>
          </div>
          <div className="field">
            <dt>Settings</dt>
            <dd>
              {data.settings.available
                ? `default ${data.settings.defaultProvider ?? '—'} / ${data.settings.defaultModel ?? '—'}`
                : 'settings.json not found'}
            </dd>
          </div>
        </dl>
        <p className="muted">
          The <span className="mono">--tools</span> allowlist above is the effective tool boundary;
          extension-registered tools outside it are not enabled. Extension code itself still runs
          inside the container when loaded.
        </p>
      </Card>

      <Card title="Skills">
        <ItemTable items={data.skills} kind="skills" />
      </Card>
      <Card title="Extensions">
        <ItemTable items={data.extensions} kind="extensions" />
      </Card>
      <Card title="Prompt templates">
        <ItemTable items={data.promptTemplates} kind="prompt templates" />
      </Card>
      <Card title="Packages">
        <PackageTable packages={data.packages} />
        {data.settings.packages.length > 0 && data.packages.length === 0 ? (
          <PackageTable packages={data.settings.packages} />
        ) : null}
        {data.settings.packages.length > 0 ? (
          <details>
            <summary>Declared in settings.json ({data.settings.packages.length})</summary>
            <PackageTable packages={data.settings.packages} />
          </details>
        ) : null}
      </Card>

      <div className="grid-2">
        <Card title="Live commands (Pi RPC get_commands)">
          {data.live?.available ? (
            liveCommands.length === 0 ? (
              <p className="muted">No discoverable commands reported.</p>
            ) : (
              <ul className="simple-list">
                {liveCommands.map((command, index) => (
                  <li key={`${command.name ?? 'cmd'}-${index}`}>
                    <span className="mono">/{command.name ?? '?'}</span>{' '}
                    <span className="muted">{command.source ?? ''}</span>{' '}
                    {command.description ? `— ${command.description}` : ''}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="muted">
              Unavailable — {data.live?.error ?? 'live diagnostics disabled'}.
            </p>
          )}
        </Card>
        <Card title="Live models (Pi RPC get_available_models)">
          {data.live?.available ? (
            liveModels.length === 0 ? (
              <p className="muted">No models reported.</p>
            ) : (
              <ul className="simple-list">
                {liveModels.map((model, index) => (
                  <li key={`${model.id ?? 'model'}-${index}`} className="mono">
                    {model.provider ? `${model.provider}/` : ''}
                    {model.id ?? '?'}
                  </li>
                ))}
              </ul>
            )
          ) : (
            <p className="muted">
              Unavailable — {data.live?.error ?? 'live diagnostics disabled'}.
            </p>
          )}
        </Card>
      </div>

      <Card title="Registered tools">
        <p className="muted">
          Tool registration itself is not exposed by the Pi RPC surface used here; the authoritative
          list is the <span className="mono">--tools</span> allowlist above. Tools that have
          actually executed appear by name in the Audit and Execution views when used.
        </p>
        <CopyButton text={JSON.stringify(data, null, 2)} label="Copy full inventory JSON" />
        <details>
          <summary>Full inventory JSON</summary>
          <JsonView value={data} maxHeight={480} />
        </details>
      </Card>
    </div>
  );
}
