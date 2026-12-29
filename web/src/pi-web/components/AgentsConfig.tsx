'use client';

import { useEffect, useState } from 'react';
import { useI18n } from '@/hooks/useI18n';
import { listNativeInventory, listNativeModels } from '@/argus-api';
import { sendAgentCommand } from '@/lib/agent-client';
import { ConfigEmptyState, ConfigPanelShell } from './SettingsUi';

/** Real Pi capabilities for this profile (P.2b). The previous
 *  panel fabricated a built-in sub-agents feature and an
 *  always-empty profile editor; this one shows only what the
 *  installed Pi actually reports: extensions and packages from
 *  the worker inventory, slash commands and tools from the
 *  selected session, and the profile model defaults. There is
 *  no sub-agent extension in this profile, so none is shown.
 *  Configuration edits stay with the Pi CLI. */

interface ResourceRow {
  kind: string;
  name: string;
  scope?: string;
  status?: string;
  provenance?: string;
  description?: string;
}

interface ToolRow {
  name: string;
  description: string;
  active: boolean;
}

interface CommandRow {
  name: string;
  description?: string;
  source?: string;
}

export function AgentsConfig({
  cwd,
  sessionId = null,
  onClose,
  embedded = false,
}: {
  cwd: string;
  sessionId?: string | null;
  onClose: () => void;
  onReloaded?: () => void;
  embedded?: boolean;
}) {
  const { t } = useI18n();
  const [resources, setResources] = useState<ResourceRow[]>([]);
  const [commands, setCommands] = useState<CommandRow[] | null>(null);
  const [tools, setTools] = useState<ToolRow[] | null>(null);
  const [defaults, setDefaults] = useState<{
    provider?: string;
    model?: string;
    thinking?: string;
  }>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    void (async () => {
      try {
        const [inventory, models] = await Promise.all([
          listNativeInventory(),
          listNativeModels().catch(() => null),
        ]);
        if (cancelled) return;
        setResources(
          inventory
            .filter((r) => r['kind'] === 'extension' || r['kind'] === 'package')
            .map((r) => ({
              kind: String(r['kind'] ?? ''),
              name: String(r['name'] ?? ''),
              ...(typeof r['scope'] === 'string' ? { scope: r['scope'] } : {}),
              ...(typeof r['status'] === 'string' ? { status: r['status'] } : {}),
              ...(typeof r['provenance'] === 'string' ? { provenance: r['provenance'] } : {}),
              ...(typeof r['description'] === 'string' ? { description: r['description'] } : {}),
            }))
            .filter((r) => r.name),
        );
        if (models) {
          setDefaults({
            ...(models.defaultProvider ? { provider: models.defaultProvider } : {}),
            ...(models.defaultModel ? { model: models.defaultModel } : {}),
            ...(models.defaultThinkingLevel ? { thinking: models.defaultThinkingLevel } : {}),
          });
        }
        if (sessionId) {
          const [commandData, toolData] = await Promise.allSettled([
            sendAgentCommand<{ commands: CommandRow[] }>(sessionId, { type: 'get_commands' }),
            sendAgentCommand<{ tools: ToolRow[] }>(sessionId, { type: 'get_tools' }),
          ]);
          if (cancelled) return;
          if (commandData.status === 'fulfilled') {
            setCommands(
              (commandData.value.commands ?? []).map((c) => ({
                name: String(c.name ?? ''),
                ...(typeof c.description === 'string' ? { description: c.description } : {}),
                ...(typeof c.source === 'string' ? { source: c.source } : {}),
              })),
            );
          }
          if (toolData.status === 'fulfilled') setTools(toolData.value.tools ?? []);
        }
      } catch (cause) {
        if (!cancelled) setError(cause instanceof Error ? cause.message : String(cause));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [cwd, sessionId]);

  const sectionTitle = {
    fontSize: 11,
    fontWeight: 600,
    letterSpacing: '0.06em',
    textTransform: 'uppercase' as const,
    color: 'var(--text-muted)',
    margin: '16px 0 6px',
  };
  const rowStyle = {
    display: 'flex',
    gap: 8,
    alignItems: 'baseline',
    padding: '6px 8px',
    borderBottom: '1px solid var(--border)',
    fontSize: 12,
  };

  return (
    <ConfigPanelShell
      embedded={embedded}
      title={t('common.agents')}
      subtitle={cwd}
      closeLabel={t('agents.close')}
      onClose={onClose}
    >
      <div style={{ padding: '0 4px 16px' }}>
        {error && <p style={{ color: 'var(--error, #ef4444)', fontSize: 12 }}>{error}</p>}
        {loading ? (
          <p style={{ color: 'var(--text-dim)', fontSize: 12 }}>{t('agents.loading')}</p>
        ) : (
          <>
            <div style={sectionTitle}>Profile defaults</div>
            <div style={rowStyle}>
              <span style={{ minWidth: 120, color: 'var(--text-muted)' }}>Default model</span>
              <span>
                {defaults.provider ? `${defaults.provider} / ` : ''}
                {defaults.model ?? '—'}
                {defaults.thinking ? ` (${defaults.thinking})` : ''}
              </span>
            </div>

            <div style={sectionTitle}>Extensions &amp; packages</div>
            {resources.length === 0 ? (
              <ConfigEmptyState>No extensions or packages in this profile.</ConfigEmptyState>
            ) : (
              resources.map((resource) => (
                <div key={`${resource.kind}:${resource.name}`} style={rowStyle}>
                  <span style={{ minWidth: 120, color: 'var(--text-muted)' }}>
                    {resource.kind}
                    {resource.scope ? ` (${resource.scope})` : ''}
                  </span>
                  <span style={{ fontWeight: 500 }}>{resource.name}</span>
                  {resource.status && (
                    <span style={{ color: 'var(--text-dim)' }}>{resource.status}</span>
                  )}
                  {resource.provenance && (
                    <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>
                      {resource.provenance}
                    </span>
                  )}
                </div>
              ))
            )}

            <div style={sectionTitle}>Slash commands</div>
            {!sessionId ? (
              <ConfigEmptyState>Open a session to list its slash commands.</ConfigEmptyState>
            ) : commands === null ? (
              <ConfigEmptyState>Commands could not be loaded for this session.</ConfigEmptyState>
            ) : commands.length === 0 ? (
              <ConfigEmptyState>No slash commands registered.</ConfigEmptyState>
            ) : (
              commands.map((command) => (
                <div key={command.name} style={rowStyle}>
                  <span style={{ minWidth: 120, fontFamily: 'var(--font-mono)' }}>
                    /{command.name}
                  </span>
                  <span>{command.description ?? ''}</span>
                  {command.source && (
                    <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>{command.source}</span>
                  )}
                </div>
              ))
            )}

            <div style={sectionTitle}>Tools</div>
            {!sessionId ? (
              <ConfigEmptyState>Open a session to list its tools.</ConfigEmptyState>
            ) : tools === null ? (
              <ConfigEmptyState>Tools could not be loaded for this session.</ConfigEmptyState>
            ) : tools.length === 0 ? (
              <ConfigEmptyState>No tools reported.</ConfigEmptyState>
            ) : (
              tools.map((tool) => (
                <div key={tool.name} style={rowStyle}>
                  <span style={{ minWidth: 120, fontFamily: 'var(--font-mono)' }}>{tool.name}</span>
                  <span>{tool.description}</span>
                  <span style={{ color: tool.active ? 'var(--accent)' : 'var(--text-dim)' }}>
                    {tool.active ? 'active' : 'inactive'}
                  </span>
                </div>
              ))
            )}

            <p style={{ color: 'var(--text-dim)', fontSize: 11, marginTop: 16 }}>
              Sub-agent profiles and Pi configuration are managed with the Pi CLI; this panel
              reports the installed profile only.
            </p>
          </>
        )}
      </div>
    </ConfigPanelShell>
  );
}
