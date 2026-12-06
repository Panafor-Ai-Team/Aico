import { realpathSync } from 'node:fs';
import path from 'node:path';

export type SessionPermissionLevel = 'none' | 'read_and_workspace' | 'full_control';

export type ActionRiskTier =
  'safe_read' | 'workspace_write' | 'sensitive_write' | 'shell_exec' | 'gui_control';

export interface SystemApprovalRequest {
  detail: string;
  summary: string;
  tier: ActionRiskTier;
  tool: string;
}

export type ApproveSystemAction = (
  request: SystemApprovalRequest,
  signal: AbortSignal,
) => Promise<boolean>;

export function resolveRealAncestor(targetPath: string): string {
  const absolute = path.resolve(targetPath);
  const trailing: string[] = [];
  let cursor = absolute;

  while (true) {
    try {
      const real = realpathSync(cursor);
      return trailing.length ? path.join(real, ...trailing.reverse()) : real;
    } catch {
      const parent = path.dirname(cursor);
      if (parent === cursor) return absolute;
      trailing.push(path.basename(cursor));
      cursor = parent;
    }
  }
}

export function isPathInside(targetPath: string, rootDir: string): boolean {
  const realRoot = resolveRealAncestor(rootDir);
  const realTarget = resolveRealAncestor(targetPath);
  const relative = path.relative(realRoot, realTarget);
  return (
    relative === '' ||
    (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
  );
}

export class SystemPermissionGate {
  private readonly approvedOnceKeys = new Set<string>();

  constructor(
    private getLevel: () => SessionPermissionLevel,
    private readonly approve: ApproveSystemAction,
  ) {}

  get level(): SessionPermissionLevel {
    return this.getLevel();
  }

  /**
   * Decide whether an action may proceed automatically under the active session
   * tier or must request explicit interactive user approval.
   */
  async authorize(
    request: SystemApprovalRequest,
    signal: AbortSignal,
    options?: { allowRememberKey?: string },
  ): Promise<boolean> {
    signal.throwIfAborted();
    const level = this.getLevel();
    if (level === 'none') return false;
    if (level === 'full_control') return true;

    // Tier 1: safe read-only operations and writes inside the bot's own workspace.
    if (request.tier === 'safe_read' || request.tier === 'workspace_write') {
      return true;
    }

    // Tier 2: external writes, deletes, shell execution, and GUI input require approval.
    if (options?.allowRememberKey && this.approvedOnceKeys.has(options.allowRememberKey)) {
      return true;
    }
    const granted = await this.approve(request, signal);
    signal.throwIfAborted();
    if (granted && options?.allowRememberKey) {
      this.approvedOnceKeys.add(options.allowRememberKey);
    }
    return granted;
  }

  clearApprovals() {
    this.approvedOnceKeys.clear();
  }
}
