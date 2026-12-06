import { randomUUID } from 'node:crypto';

import { z } from 'zod';

export type WorkflowNodeKind = 'agent' | 'branch' | 'deliver' | 'human_approval' | 'parallel';

export interface WorkflowGraphNode {
  botId?: string;
  branch?: {
    falseNext?: string[];
    operator: 'equals' | 'includes' | 'not_includes';
    sourceNodeId: string;
    trueNext?: string[];
    value: string;
  };
  deliver?: {
    destination: 'artifact' | 'dashboard' | 'email' | 'slack' | 'telegram' | 'webhook';
    target?: string;
  };
  id: string;
  instruction?: string;
  kind: WorkflowNodeKind;
  label: string;
  next?: string[];
}

export interface WorkflowGraph {
  entryNodeId: string;
  id: string;
  name: string;
  nodes: WorkflowGraphNode[];
}

export interface GraphExecutionContext {
  approveHumanGate: (input: {
    draft: string;
    label: string;
    nodeId: string;
  }) => Promise<{ approved: boolean; editedDraft?: string }>;
  deliverOutput: (input: {
    content: string;
    destination: NonNullable<WorkflowGraphNode['deliver']>['destination'];
    target?: string;
  }) => Promise<string>;
  runAgentNode: (input: { botId: string; nodeId: string; prompt: string }) => Promise<string>;
}

export interface GraphExecutionResult {
  completedNodes: string[];
  outputs: Record<string, string>;
  skippedNodes: string[];
  status: 'cancelled' | 'failed' | 'succeeded';
}

const nodeSchema = z.object({
  botId: z.string().min(1).optional(),
  branch: z
    .object({
      falseNext: z.array(z.string()).optional(),
      operator: z.enum(['equals', 'includes', 'not_includes']),
      sourceNodeId: z.string().min(1),
      trueNext: z.array(z.string()).optional(),
      value: z.string(),
    })
    .optional(),
  deliver: z
    .object({
      destination: z.enum(['artifact', 'dashboard', 'email', 'slack', 'telegram', 'webhook']),
      target: z.string().optional(),
    })
    .optional(),
  id: z.string().min(1).max(80),
  instruction: z.string().max(16_000).optional(),
  kind: z.enum(['agent', 'branch', 'deliver', 'human_approval', 'parallel']),
  label: z.string().min(1).max(160),
  next: z.array(z.string()).max(16).optional(),
});

export const workflowGraphSchema = z.object({
  entryNodeId: z.string().min(1),
  id: z.string().min(1),
  name: z.string().min(1).max(180),
  nodes: z.array(nodeSchema).min(1).max(40),
});

export function validateWorkflowGraph(graph: WorkflowGraph): void {
  workflowGraphSchema.parse(graph);
  const byId = new Map<string, WorkflowGraphNode>();
  for (const node of graph.nodes) {
    if (byId.has(node.id)) throw new Error('PANABOT_WORKFLOW_DUPLICATE_NODE');
    byId.set(node.id, node);
  }
  if (!byId.has(graph.entryNodeId)) throw new Error('PANABOT_WORKFLOW_INVALID_ENTRY');

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const dfs = (id: string) => {
    if (visiting.has(id)) throw new Error('PANABOT_WORKFLOW_CYCLE');
    if (visited.has(id)) return;
    visiting.add(id);
    const node = byId.get(id);
    if (!node) throw new Error('PANABOT_WORKFLOW_MISSING_NODE');
    const targets = [
      ...(node.next ?? []),
      ...(node.branch?.trueNext ?? []),
      ...(node.branch?.falseNext ?? []),
    ];
    for (const target of targets) {
      if (!byId.has(target)) throw new Error('PANABOT_WORKFLOW_MISSING_NODE');
      dfs(target);
    }
    visiting.delete(id);
    visited.add(id);
  };
  dfs(graph.entryNodeId);
}

export function linearToWorkflowGraph(linear: {
  id: string;
  name: string;
  steps: { botId: string; ifPreviousIncludes?: string; instruction: string }[];
}): WorkflowGraph {
  const nodes: WorkflowGraphNode[] = [];
  for (const [index, step] of linear.steps.entries()) {
    const stepId = `step_${index + 1}`;
    const nextStepId = index + 1 < linear.steps.length ? `step_${index + 2}` : undefined;
    if (step.ifPreviousIncludes && index > 0) {
      const gateId = `branch_${index + 1}`;
      nodes.push({
        branch: {
          operator: 'includes',
          sourceNodeId: `step_${index}`,
          trueNext: [stepId],
          value: step.ifPreviousIncludes,
        },
        id: gateId,
        kind: 'branch',
        label: `If previous includes "${step.ifPreviousIncludes}"`,
      });
      const prev = nodes.find((n) => n.id === `step_${index}`);
      if (prev) prev.next = [gateId];
    }
    nodes.push({
      botId: step.botId,
      id: stepId,
      instruction: step.instruction,
      kind: 'agent',
      label: `Step ${index + 1}`,
      ...(nextStepId && !linear.steps[index + 1]?.ifPreviousIncludes && { next: [nextStepId] }),
    });
  }
  return {
    entryNodeId: nodes[0]?.id ?? randomUUID(),
    id: linear.id,
    name: linear.name,
    nodes,
  };
}

function renderTemplate(template: string, input: string, outputs: Record<string, string>): string {
  return template.replaceAll(/\{\{\s*([\w.-]+)\s*\}\}/gu, (_m, key: string) => {
    if (key === 'input') return input;
    if (key.startsWith('node.')) {
      const nodeId = key.slice(5).replace(/\.output$/u, '');
      return outputs[nodeId] ?? '';
    }
    return outputs[key] ?? '';
  });
}

export async function executeWorkflowGraph(
  graph: WorkflowGraph,
  initialPrompt: string,
  ctx: GraphExecutionContext,
  signal: AbortSignal,
): Promise<GraphExecutionResult> {
  validateWorkflowGraph(graph);
  const byId = new Map(graph.nodes.map((n) => [n.id, n]));
  const outputs: Record<string, string> = {};
  const completedNodes: string[] = [];
  const startedNodes = new Set<string>();
  const skippedNodes: string[] = [];
  let cancelled = false;

  const runNode = async (nodeId: string, previousOutput: string): Promise<void> => {
    signal.throwIfAborted();
    if (cancelled || completedNodes.includes(nodeId) || startedNodes.has(nodeId)) return;
    startedNodes.add(nodeId);
    const node = byId.get(nodeId);
    if (!node) return;

    switch (node.kind) {
      case 'agent': {
        if (!node.botId) throw new Error('PANABOT_WORKFLOW_INVALID_NODE');
        const rendered = node.instruction
          ? renderTemplate(node.instruction, initialPrompt, outputs)
          : initialPrompt;
        const prompt =
          previousOutput && !node.instruction?.includes('{{')
            ? `${rendered}\n\nPrevious step output:\n${previousOutput}`
            : rendered;
        const out = await ctx.runAgentNode({ botId: node.botId, nodeId: node.id, prompt });
        outputs[node.id] = out;
        completedNodes.push(node.id);
        for (const nextId of node.next ?? []) await runNode(nextId, out);
        return;
      }

      case 'branch': {
        const spec = node.branch;
        if (!spec) throw new Error('PANABOT_WORKFLOW_INVALID_NODE');
        const source = (outputs[spec.sourceNodeId] ?? previousOutput).toLowerCase();
        const target = spec.value.toLowerCase();
        const matched =
          spec.operator === 'equals'
            ? source.trim() === target.trim()
            : spec.operator === 'includes'
              ? source.includes(target)
              : !source.includes(target);
        outputs[node.id] = matched ? 'true' : 'false';
        completedNodes.push(node.id);
        const chosen = matched ? (spec.trueNext ?? []) : (spec.falseNext ?? []);
        const rejected = matched ? (spec.falseNext ?? []) : (spec.trueNext ?? []);
        for (const r of rejected) skippedNodes.push(r);
        for (const nextId of chosen) await runNode(nextId, previousOutput);
        return;
      }

      case 'parallel': {
        completedNodes.push(node.id);
        const branchIds = node.next ?? [];
        await Promise.all(branchIds.map((id) => runNode(id, previousOutput)));
        outputs[node.id] = branchIds.map((id) => `[${id}]\n${outputs[id] ?? ''}`).join('\n\n');
        return;
      }

      case 'human_approval': {
        const decision = await ctx.approveHumanGate({
          draft: previousOutput,
          label: node.label,
          nodeId: node.id,
        });
        if (!decision.approved) {
          cancelled = true;
          skippedNodes.push(...(node.next ?? []));
          return;
        }
        const finalText = decision.editedDraft ?? previousOutput;
        outputs[node.id] = finalText;
        completedNodes.push(node.id);
        for (const nextId of node.next ?? []) await runNode(nextId, finalText);
        return;
      }

      case 'deliver': {
        if (!node.deliver) throw new Error('PANABOT_WORKFLOW_INVALID_NODE');
        const content = node.instruction
          ? renderTemplate(node.instruction, initialPrompt, outputs)
          : previousOutput;
        const receipt = await ctx.deliverOutput({
          content,
          destination: node.deliver.destination,
          target: node.deliver.target,
        });
        outputs[node.id] = receipt;
        completedNodes.push(node.id);
        for (const nextId of node.next ?? []) await runNode(nextId, receipt);
        return;
      }
    }
  };

  await runNode(graph.entryNodeId, initialPrompt);
  return {
    completedNodes,
    outputs,
    skippedNodes,
    status: cancelled ? 'cancelled' : 'succeeded',
  };
}
