import { TRPCError } from '@trpc/server';

import type { DecryptedConnector } from '@/database/models/connector';
import { ConnectorModel } from '@/database/models/connector';
import { ConnectorToolModel } from '@/database/models/connectorTool';
import { OrganizationModel } from '@/database/models/organization';
import { getActiveWorkspaceMembershipRole, WorkspaceModel } from '@/database/models/workspace';
import {
  ConnectorMcpConnectionType,
  ConnectorStatus,
  ConnectorToolPermission,
} from '@/database/schemas';
import type { LobeChatDatabase } from '@/database/type';
import { buildConnectorManifests } from '@/libs/mcp/buildConnectorManifests';
import { KeyVaultsGateKeeper } from '@/server/modules/KeyVaultsEncrypt';
import { mcpService } from '@/server/services/mcp';
import { ToolExecutionService } from '@/server/services/toolExecution';
import { BuiltinToolsExecutor } from '@/server/services/toolExecution/builtin';

import { ensureFreshConnectorToken } from './tokens';

function connectorTransport(connector: DecryptedConnector) {
  if (
    !connector.isEnabled ||
    connector.status !== ConnectorStatus.connected ||
    connector.agentId ||
    connector.metadata?.mountedByAgentId
  )
    return;
  if (connector.mcpServerUrl || connector.mcpConnectionType === ConnectorMcpConnectionType.stdio)
    return 'mcp';
  if (connector.metadata?.composio?.connectedAccountId) return 'composio';
}

export class PanabotConnectors {
  constructor(
    private readonly db: LobeChatDatabase,
    private readonly userId: string,
  ) {}

  private async access(organizationId: string | null) {
    if (!organizationId) return { role: undefined, workspaceId: undefined };
    const organizations = new OrganizationModel(this.db);
    const [org, membership] = await Promise.all([
      organizations.getById(organizationId),
      organizations.getMemberRole(this.userId, organizationId),
    ]);
    if (org?.status === 'active' && membership) {
      const workspaces = new WorkspaceModel(this.db, this.userId);
      const workspace =
        (await workspaces.findById(org.id)) ?? (await workspaces.findBySlug(org.slug));
      if (workspace) {
        const role = await getActiveWorkspaceMembershipRole(this.db, {
          userId: this.userId,
          workspaceId: workspace.id,
        });
        if (role === 'owner' || role === 'admin' || role === 'member') {
          return { role, workspaceId: workspace.id };
        }
      }
    }
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Connector workspace access is unavailable',
    });
  }

  async workspace(organizationId: string | null) {
    return (await this.access(organizationId)).workspaceId;
  }

  /**
   * QA A04: in a workspace, a plain member may execute write tools on another
   * member's shared connector only when the workspace policy allows member
   * co-maintenance (`all_members`). Under `admins_only`, writes need an
   * owner/admin; reads stay available to members. Own connectors and
   * personal scope are never gated here.
   */
  private async isMemberWriteDenied(
    access: Awaited<ReturnType<PanabotConnectors['access']>>,
    connector: DecryptedConnector,
    crudType: string,
  ): Promise<boolean> {
    if (!access.workspaceId || crudType === 'read') return false;
    if (connector.userId === this.userId) return false;
    if (access.role === 'owner' || access.role === 'admin') return false;
    const policy = await new WorkspaceModel(this.db, this.userId).getConnectorMemberManage(
      access.workspaceId,
    );
    return policy === 'admins_only';
  }

  async listConnected(organizationId: string | null) {
    const access = await this.access(organizationId);
    const workspaceId = access.workspaceId;
    const model = new ConnectorModel(this.db, this.userId, workspaceId);
    const connectors = (await model.resolveAll()).filter(connectorTransport);
    if (!connectors.length) return [];
    const tools = await new ConnectorToolModel(
      this.db,
      this.userId,
      workspaceId,
    ).queryByConnectorIds(connectors.map(({ id }) => id));
    // QA A04 follow-up: keep write tools out of the listing too under
    // `admins_only`, matching search() (execution itself is gated in call()).
    const memberWriteRestricted =
      workspaceId &&
      access.role === 'member' &&
      (await new WorkspaceModel(this.db, this.userId).getConnectorMemberManage(workspaceId)) ===
        'admins_only';
    const ownerByConnectorId = new Map(connectors.map((c) => [c.id, c.userId]));
    const grouped = new Map<string, string[]>();
    for (const tool of tools) {
      if (tool.permission === ConnectorToolPermission.disabled) continue;
      if (
        memberWriteRestricted &&
        tool.crudType !== 'read' &&
        ownerByConnectorId.get(tool.userConnectorId) !== this.userId
      )
        continue;
      const list = grouped.get(tool.userConnectorId) ?? [];
      list.push(tool.toolName);
      grouped.set(tool.userConnectorId, list);
    }
    return connectors
      .flatMap((connector) => {
        const names = grouped.get(connector.id) ?? [];
        if (!names.length) return [];
        return [
          {
            identifier: connector.identifier,
            name: connector.name,
            sampleTools: names.slice(0, 6),
            toolCount: names.length,
          },
        ];
      })
      .slice(0, 40);
  }

  async search(organizationId: string | null, query: string) {
    const access = await this.access(organizationId);
    const workspaceId = access.workspaceId;
    const model = new ConnectorModel(this.db, this.userId, workspaceId);
    const connectors = (await model.resolveAll()).filter(connectorTransport);
    if (!connectors.length) return [];
    const tools = await new ConnectorToolModel(
      this.db,
      this.userId,
      workspaceId,
    ).queryByConnectorIds(connectors.map(({ id }) => id));
    const byId = new Map(connectors.map((connector) => [connector.id, connector]));
    // QA A04: don't even offer write tools a plain member may not execute
    // under an `admins_only` workspace policy (own connectors excluded).
    const memberWriteRestricted =
      workspaceId &&
      access.role === 'member' &&
      (await new WorkspaceModel(this.db, this.userId).getConnectorMemberManage(workspaceId)) ===
        'admins_only';
    const normalizedQuery = query.toLowerCase().trim();
    const terms = normalizedQuery.split(/[\s_,/-]+/u).filter(Boolean);
    const scored = tools.flatMap((tool) => {
      if (tool.permission === ConnectorToolPermission.disabled) return [];
      const connector = byId.get(tool.userConnectorId);
      if (!connector) return [];
      if (memberWriteRestricted && tool.crudType !== 'read' && connector.userId !== this.userId)
        return [];
      const nameText = `${connector.name} ${connector.identifier} ${tool.toolName}`
        .toLowerCase()
        .replaceAll('_', ' ');
      const fullText = `${nameText} ${tool.description ?? ''}`.toLowerCase();
      let score = 1;
      if (terms.length > 0) {
        let matched = 0;
        let nameHits = 0;
        for (const term of terms) {
          if (nameText.includes(term)) {
            matched++;
            nameHits++;
          } else if (fullText.includes(term)) {
            matched++;
          }
        }
        if (matched === 0) return [];
        const allMatch = matched === terms.length;
        if (!allMatch && terms.length <= 2) return [];
        score = (allMatch ? 100 : 10 * matched) + nameHits * 15;
        if (tool.toolName.toLowerCase() === normalizedQuery) score += 200;
      }
      return [
        {
          item: {
            connector: connector.name,
            description: tool.description?.slice(0, 500) ?? '',
            id: tool.id,
            name: tool.toolName,
            parameters: tool.inputSchema ?? {},
            requiresApproval: tool.permission === ConnectorToolPermission.needs_approval,
          },
          score,
        },
      ];
    });
    return scored
      .toSorted((a, b) => b.score - a.score || a.item.name.localeCompare(b.item.name))
      .slice(0, 25)
      .map(({ item }) => item);
  }

  async call(input: {
    approved?: boolean;
    args: Record<string, unknown>;
    organizationId: string | null;
    toolId: string;
  }) {
    const access = await this.access(input.organizationId);
    const workspaceId = access.workspaceId;
    const tool = await new ConnectorToolModel(this.db, this.userId, workspaceId).findById(
      input.toolId,
    );
    if (!tool || tool.permission === ConnectorToolPermission.disabled)
      return { status: 'unavailable' } as const;
    const model = new ConnectorModel(
      this.db,
      this.userId,
      workspaceId,
      await KeyVaultsGateKeeper.initWithEnvKey(),
    );
    const connector = await model.findById(tool.userConnectorId);
    const transport = connector && connectorTransport(connector);
    if (!connector || !transport) return { status: 'unavailable' } as const;
    // QA A04: members under an `admins_only` policy cannot execute writes on
    // other members' shared connectors (reads and own connectors unaffected).
    if (await this.isMemberWriteDenied(access, connector, tool.crudType)) {
      return {
        connector: connector.name,
        name: tool.toolName,
        status: 'forbidden',
      } as const;
    }
    if (tool.permission === ConnectorToolPermission.needs_approval && input.approved !== true)
      return {
        connector: connector.name,
        name: tool.toolName,
        status: 'approval_required',
      } as const;

    const manifest =
      transport === 'mcp'
        ? buildConnectorManifests([await ensureFreshConnectorToken(connector, model)], [tool])[0]
        : undefined;
    const execution = new ToolExecutionService({
      builtinToolsExecutor: new BuiltinToolsExecutor(this.db, this.userId),
      mcpService,
    });
    const result = await execution.executeTool(
      {
        apiName: tool.toolName,
        arguments: JSON.stringify(input.args),
        id: input.toolId,
        identifier: connector.identifier,
        source: transport,
        type: transport === 'mcp' ? 'mcp' : 'builtin',
      },
      {
        serverDB: this.db,
        toolManifestMap: manifest ? { [connector.identifier]: manifest } : {},
        toolResultMaxLength: 8_000,
        userId: this.userId,
        workspaceId,
      },
    );
    if (!result.success) return { status: 'failed' } as const;
    return { content: result.content, status: 'completed' } as const;
  }
}
