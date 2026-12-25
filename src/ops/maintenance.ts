/**
 * Maintenance actions (task 07.5). Every maintenance
 * effect requires an exact approval for the precise
 * target + action pair; a denied or mismatched approval
 * causes zero effects. Successful effects are audited
 * exactly once.
 */
export interface MaintenanceOptions {
  readonly approve: (target: string, action: string) => boolean;
  readonly audit: (entry: { target: string; action: string }) => void;
  readonly apply: (target: string, action: string) => void;
}

export class MaintenanceService {
  constructor(private readonly options: MaintenanceOptions) {}

  perform(target: string, action: string): { ok: boolean; reason?: string } {
    if (!this.options.approve(target, action)) {
      return { ok: false, reason: 'exact approval required for target and action' };
    }
    this.options.apply(target, action);
    this.options.audit({ target, action });
    return { ok: true };
  }
}
