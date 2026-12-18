/**
 * RitemarkToolsInjector — gives each agent runtime Ritemark's own tools, from
 * the one registry in `ritemarkTools.ts` (Sprint 130, W5). Was
 * BrowserToolsInjector, which knew the browser tools alone.
 *
 *   - Claude: an in-process SDK MCP server per group, and the tools' names for
 *     `allowedTools` (`mcp__<server>__<tool>`), so they run without a prompt.
 *     The servers are new for every session: an MCP server object serves one
 *     connection at a time ("Already connected to a transport"), and Claude
 *     conversations stay connected between turns, so a shared object left every
 *     conversation but the first without the tools (seen live, 2026-10-12; the
 *     browser server was cached the same way before Sprint 130).
 *   - Codex: dynamic tools (`<codexPrefix><tool>`), fixed when a thread starts;
 *     a call comes back as `item/tool/call` and is routed here by name.
 *   - OpenCode: one stdio MCP adapter process per group (the same adapter
 *     file), which asks the host over IPC for the group's tools and calls.
 *
 * The browser tools act on a tab the user shared, and the board tools change
 * only the board, each change a history line the user sees: they never ask.
 * Sprint 162 PR 5: `set_deck_theme` writes documents (a theme and decks' theme
 * lines), so in Ask mode it asks on the unified approval card first, through the
 * turn holder (`BrowserTurnPage.fileWriteApproval`).
 */

import * as path from 'path';
import type { DocumentReadReason } from '../documents/documentRead';
import type { AgentId } from '../agent/types';
import type { BrowserTurnPage } from '../browser/BrowserActionTools';
import type { DynamicToolDefinition } from '../codex/codexProtocol';
import type { RitemarkIpcRequest, RitemarkIpcResult } from './RitemarkIpcServer';
import {
  claudeAllowName,
  codexDynamicTools,
  findCodexTool,
  mcpToolDefinition,
  runTool,
  toolGroupById,
  type RitemarkToolGroup,
  type ToolResult,
} from './ritemarkTools';

type McpContent = { content: Array<{ type: 'text'; text: string }>; isError?: boolean; _meta?: { documentReadReason: DocumentReadReason } };

function mcpContent(result: ToolResult): McpContent {
  return {
    content: [{ type: 'text', text: result.text }],
    ...(result.isError ? { isError: true } : {}),
    ...(result.reason ? { _meta: { documentReadReason: result.reason } } : {}),
  };
}

/** The groups a woken step may use (Sprint 194). */
const STEP_RUN_GROUPS = new Set<string>(['board', 'roles']);

export class RitemarkToolsInjector {
  /**
   * New in-process SDK MCP servers, one per group, keyed by server name.
   * `browserPage` (#658) is the conversation's page holder: the session keeps
   * the servers of its first turn, so the tools read the holder at call time.
   */
  async claudeMcpServers(groups: RitemarkToolGroup[], browserPage?: BrowserTurnPage): Promise<Record<string, unknown> | undefined> {
    if (!groups.length) return undefined;
    const entries = await Promise.all(groups.map(async (group) => [group.server, await createClaudeServer(group, browserPage)] as const));
    return Object.fromEntries(entries);
  }

  /** The tool names Claude may call without asking (`allowedTools`). */
  claudeAllowedTools(groups: RitemarkToolGroup[]): string[] {
    return groups.flatMap((group) => group.tools.map((tool) => claudeAllowName(group, tool)));
  }

  /** Codex dynamic tools for a new thread; undefined without groups. */
  codexDynamicTools(groups: RitemarkToolGroup[]): DynamicToolDefinition[] | undefined {
    return groups.length ? codexDynamicTools(groups) : undefined;
  }

  /** A Codex `item/tool/call`, routed by the tool's name. */
  async codexToolCall(
    groups: RitemarkToolGroup[],
    name: string,
    args: Record<string, unknown>,
    browserPage?: BrowserTurnPage,
  ): Promise<{ text: string; success: boolean; reason?: DocumentReadReason }> {
    const found = findCodexTool(groups, name);
    if (!found) return { text: `Unknown tool: ${name}`, success: false };
    const result = await runTool(found.tool, args, { runtimeId: 'codex', ...(browserPage ? { browserPage } : {}) });
    return { text: result.text, success: !result.isError, ...(result.reason ? { reason: result.reason } : {}) };
  }

  /**
   * OpenCode MCP server descriptors: the adapter once per group, with the
   * host's socket and the group's id in its environment.
   */
  acpMcpServers(groups: RitemarkToolGroup[], ipcPath: string): unknown[] {
    if (!groups.length || !ipcPath) return [];
    // Sprint 92 R3: after esbuild bundling this file is inlined into `out/extension.js`,
    // so `__dirname` is `out/`. The adapter is its own esbuild entry point,
    // emitted at `out/browser/browserMcpAdapter.js`.
    const adapterPath = path.join(__dirname, 'browser', 'browserMcpAdapter.js');
    return groups.map((group) => ({
      name: group.server,
      command: process.execPath, // Node.js executable
      args: [adapterPath],
      env: [
        { name: 'RITEMARK_IPC', value: ipcPath },
        { name: 'RITEMARK_TOOL_GROUP', value: group.id },
      ],
    }));
  }

  /**
   * An OpenCode adapter's request: a group's tools, or a call. OpenCode's
   * sessions share one socket and its requests name no conversation, so the
   * runtime passes the page holder of the conversation it prompted last (#658).
   */
  async handleIpc(request: RitemarkIpcRequest, runtimeId: AgentId = 'opencode', browserPage?: BrowserTurnPage): Promise<RitemarkIpcResult> {
    const group = toolGroupById(request.group);
    if (!group) return { text: `Unknown tool group: ${String(request.group)}`, isError: true };
    // A woken step gets only the board and roles tools; OpenCode's process has every group (review of #1340, finding 2).
    if (browserPage?.stepRun && !STEP_RUN_GROUPS.has(group.id)) {
      return request.op === 'list' ? { tools: [] } : { text: 'A booked step can only read the board and write its draft.', isError: true };
    }
    if (browserPage?.phoneRun && group.id !== 'board') {
      return request.op === 'list' ? { tools: [] } : { text: 'A phone turn can only read the board and write its draft.', isError: true };
    }
    if (request.op === 'list') return { tools: group.tools.map(mcpToolDefinition) };
    if (browserPage?.phoneRun?.spend && !browserPage.phoneRun.spend()) {
      return { text: 'This phone turn has used its tool turns. Stop now.', isError: true };
    }
    // Sprint 194 PR 4b: a woken step's OpenCode calls count against its tool turns too (review of #1369).
    if (browserPage?.stepRun?.spend && !browserPage.stepRun.spend()) {
      return { text: 'This step has used its tool turns. Stop now.', isError: true };
    }
    const tool = group.tools.find((item) => item.name === request.tool);
    if (!tool) return { text: `Unknown tool: ${String(request.tool)}`, isError: true };
    const result = await runTool(tool, request.params, { runtimeId, ...(browserPage ? { browserPage } : {}) });
    return { text: result.text, ...(result.reason ? { reason: result.reason } : {}), ...(result.isError ? { isError: true } : {}) };
  }
}

/** The SDK is imported lazily, so the cost is paid only when Claude runs. */
async function createClaudeServer(group: RitemarkToolGroup, browserPage?: BrowserTurnPage): Promise<unknown> {
  const dynamicImport = new Function('specifier', 'return import(specifier)') as (
    specifier: string,
  ) => Promise<typeof import('@anthropic-ai/claude-agent-sdk')>;
  const sdk = await dynamicImport('@anthropic-ai/claude-agent-sdk');
  return sdk.createSdkMcpServer({
    name: group.server,
    version: '0.2.0',
    tools: group.tools.map((tool) =>
      sdk.tool(tool.name, tool.description, tool.input, async (args: unknown) =>
        mcpContent(await runTool(tool, args, { runtimeId: 'claude-code', ...(browserPage ? { browserPage } : {}) })),
      ),
    ),
  });
}
