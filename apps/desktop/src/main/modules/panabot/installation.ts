import { randomUUID } from 'node:crypto';
import {
  closeSync,
  existsSync,
  fsyncSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import nodePath from 'node:path';

import type { PanabotScope } from '~common/panabot/contracts';

import { readScope } from './validation';

interface InstallationState {
  consent: boolean;
  grantTime?: number;
  pendingReset?: PanabotScope[];
  scopes: PanabotScope[];
  version: 1;
}

export class PanabotInstallation {
  private readonly directory: string;
  private readonly file: string;
  private state: InstallationState;
  private readFailure?: string;

  constructor(profileDirectory: string) {
    this.directory = nodePath.join(profileDirectory, 'panabot');
    this.file = nodePath.join(this.directory, 'installation.json');
    this.state = { consent: false, scopes: [], version: 1 };
    if (!existsSync(this.file)) return;
    try {
      const value = JSON.parse(readFileSync(this.file, 'utf8'));
      if (value.version > 1) this.readFailure = 'PANABOT_INSTALLATION_NEWER';
      if (value.version !== 1 || typeof value.consent !== 'boolean' || !Array.isArray(value.scopes))
        throw new Error('PANABOT_INSTALLATION_UNREADABLE');
      this.state = {
        consent: value.consent,
        grantTime: Number(value.grantTime) || 0,
        pendingReset: (value.pendingReset ?? []).map(readScope),
        scopes: value.scopes.map(readScope),
        version: 1,
      };
    } catch {
      // A corrupt or newer consent record must never enable background work.
      this.state.consent = false;
      this.readFailure ??= 'PANABOT_INSTALLATION_UNREADABLE';
    }
  }

  get consent(): boolean {
    return this.state.consent;
  }

  knownScopes(ownerKey: string): PanabotScope[] {
    return this.state.scopes.filter((scope) => scope.ownerKey === ownerKey);
  }

  setConsent(consent: boolean) {
    if (this.readFailure) throw new Error(this.readFailure);
    if (this.state.consent !== consent)
      this.write({
        ...this.state,
        consent,
        ...(consent ? { grantTime: Date.now() } : { pendingReset: this.state.scopes }),
      });
  }

  applyPendingReset(scope: PanabotScope, reset: (grantedAt: number) => void) {
    const pending = this.state.pendingReset ?? [];
    const remaining = pending.filter(
      (item) => item.ownerKey !== scope.ownerKey || item.organizationId !== scope.organizationId,
    );
    if (remaining.length === pending.length) return;
    reset(this.state.grantTime ?? Date.now());
    this.write({ ...this.state, pendingReset: remaining });
  }

  remember(scope: PanabotScope) {
    if (
      !this.state.scopes.some(
        (s) => s.ownerKey === scope.ownerKey && s.organizationId === scope.organizationId,
      )
    ) {
      this.write({ ...this.state, scopes: [...this.state.scopes, { ...scope }] });
    }
  }

  private write(next: InstallationState) {
    mkdirSync(this.directory, { mode: 0o700, recursive: true });
    const temp = nodePath.join(this.directory, randomUUID() + '.tmp');
    const fd = openSync(temp, 'wx', 0o600);
    try {
      try {
        writeFileSync(fd, JSON.stringify(next));
        fsyncSync(fd);
      } finally {
        closeSync(fd);
      }
      renameSync(temp, this.file);
      this.state = next;
    } finally {
      rmSync(temp, { force: true });
    }
  }
}
