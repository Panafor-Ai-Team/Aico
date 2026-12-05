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

  private async workspace(organizationId: string | null) {
    if (!organizationId) return undefined;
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
        if (role === 'owner' || role === 'admin' || role === 'member') return workspace.id;
      }
    }
    throw new TRPCError({
      code: 'FORBIDDEN',
      message: 'Connector workspace access is unavailable',
    });
  }

  async search(organizationId: string | null, query: string) {
    const workspaceId = await this.workspace(organizationId);
    const model = new ConnectorModel(this.db, this.userId, workspaceId);
    const connectors = (await model.resolveAll()).filter(connectorTransport);
    const tools = await new ConnectorToolModel(
      this.db,
      this.userId,
      workspaceId,
    ).queryByConnectorIds(connectors.map(({ id }) => id));
    const byId = new Map(connectors.map((connector) => [connector.id, connector]));
    const terms = query.toLowerCase().trim().split(/\s+/u).filter(Boolean);
    return tools
      .flatMap((tool) => {
        const connector = byId.get(tool.userConnectorId);
        if (!connector) return [];
        const text = [connector.name, connector.identifier, tool.toolName, tool.description]
          .join(' ')
          .toLowerCase();
        if (!terms.every((term) => text.includes(term))) return [];
        return [
          {
            connector: connector.name,
            description: tool.description?.slice(0, 500) ?? '',
            id: tool.id,
            name: tool.toolName,
            parameters: tool.inputSchema ?? {},
            requiresApproval: tool.permission === ConnectorToolPermission.needs_approval,
          },
        ];
      })
      .slice(0, 8);
  }

  async call(input: {
    approved?: boolean;
    args: Record<string, unknown>;
    organizationId: string | null;
    toolId: string;
  }) {
    const workspaceId = await this.workspace(input.organizationId);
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
