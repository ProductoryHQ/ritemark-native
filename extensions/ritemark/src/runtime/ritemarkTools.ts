/**
 * ritemarkTools — Ritemark's own agent tools, defined once for all three
 * runtimes (Sprint 130, W5).
 *
 * A tool is a name, a description, a zod input shape and a `run`. Each runtime
 * gets the same definition in its own shape:
 *   - Claude: an in-process SDK MCP server per group, tools `mcp__<server>__<tool>`;
 *   - Codex: dynamic tools, named `<codexPrefix><tool>`, JSON Schema from zod;
 *   - OpenCode: the stdio MCP adapter, which asks the host for the group's
 *     tools and forwards calls over IPC; OpenCode names them `<server>_<tool>`.
 *
 * Before this the browser tools existed three times (Claude zod, Codex JSON,
 * adapter JSON) and the copies had drifted (Phase 0, P4). The browser tools
 * keep their model-visible names exactly.
 *
 * Which groups a turn gets: the browser group with the `browser-agent-control`
 * flag, the board group whenever this window has a task board (a project
 * folder and the `task-board` flag), the deck group with a deck library, and
 * the documents group with a local project folder. `RitemarkToolsInjector` turns the groups
 * into each runtime's own wiring.
 */

import { createHash, randomBytes } from 'crypto';
import { z } from 'zod';
import type { AgentId } from '../agent/types';
import {
  browserClick,
  browserFill,
  browserNavigate,
  browserScroll,
  browserSnapshot,
  browserType,
  formatActionResultForAgent,
  inBrowserQueue,
  BrowserTurnPage,
  type FileWriteApproval,
  type BrowserActionResult,
  type BrowserActionTarget,
} from '../browser/BrowserActionTools';
import type { DynamicToolDefinition } from '../codex/codexProtocol';
import { ACTOR_OF_RUNTIME, type BoardController } from '../taskBoard/BoardController';
import type { BoardAnswer } from '../taskBoard/protocol';
import { CARD_STAGES } from '../taskBoard/cardTypes';
import { deckName, type CopiedPart, type DeckLibrary } from '../decks/DeckLibrary';
import { normalizePath } from '../decks/deckLibraryFormat';
import { isDeckPath } from '../decks/deckFileName';
import { EVERY_TRAINING, MAX_OFFER, NOT_NOW_UNREADABLE, OFFER_MIN_FAMILIES, projectOffer } from '../decks/libraryOffer';
import { SENDABLE_SLIDE_ID } from '../decks/deckProtocol';
import { exerciseTagOf, isDefaultExerciseTag, isSlideKind, type SlideData } from '../decks/deckFormat';
import { legacyDataToBlocks } from '../decks/blocks/legacyToBlocks';
import { DECK_FONT_LIST } from '../decks/deckTheme';
import type { AiThemeFields } from '../decks/themeChange';
import type { DocumentKind, DocumentReadReason, DocumentReadRequest, DocumentReadResult } from '../documents/documentRead';
import { capabilitiesFor } from './capabilities';
import { StepError, bookStep, stepTimeWords } from '../roles/roleSteps';
import { askStepConsent } from '../roles/stepConsent';
import { isRoleId, listRoles, readRole, type RoleFile } from '../roles/roleFiles';
import { localDay, writeInboxMessage } from '../roles/roleInbox';
import { bookMessageWake } from '../roles/messageWake';
import { PROJECT_DAILY_MESSAGES, ROLE_DAILY_MESSAGES, THREAD_HOP_LIMIT, checkSend, sentOn } from '../roles/roleThreads';

export interface ToolResult {
  reason?: DocumentReadReason;
  text: string;
  isError?: boolean;
}

export interface ToolContext {
  /** The runtime that called the tool; the board writes it as the actor. */
  runtimeId: AgentId;
  /** #658: the conversation's browser page; the browser tools act in it. Without it they have no page. */
  browserPage?: BrowserTurnPage;
}

export interface RitemarkTool {
  name: string;
  description: string;
  input: z.ZodRawShape;
  /** The call must be attributable to a single conversation. */
  requiresConversation?: boolean;
  run(args: Record<string, unknown>, context: ToolContext): Promise<ToolResult>;
}

export type ToolGroupId = 'browser' | 'board' | 'deck' | 'documents' | 'roles';

export interface RitemarkToolGroup {
  id: ToolGroupId;
  /** MCP server name (Claude, OpenCode). */
  server: string;
  /** Codex dynamic tool name prefix (the browser keeps its pre-Sprint-130 names). */
  codexPrefix: string;
  tools: RitemarkTool[];
}

// ── JSON Schema for Codex and OpenCode ──────────────────────────────────────

/** The tool's input as JSON Schema, generated from its zod shape (Phase 0, P4:
 *  equal to the schemas the OpenCode adapter and Claude already used). */
export function toolJsonSchema(tool: RitemarkTool, options: { closed?: boolean } = {}): Record<string, unknown> {
  const schema = z.toJSONSchema(z.object(tool.input), { io: 'input' }) as Record<string, unknown>;
  delete schema.$schema;
  if (options.closed) schema.additionalProperties = false;
  return schema;
}

export function codexToolName(group: RitemarkToolGroup, tool: RitemarkTool): string {
  return `${group.codexPrefix}${tool.name}`;
}

export function claudeAllowName(group: RitemarkToolGroup, tool: RitemarkTool): string {
  return `mcp__${group.server}__${tool.name}`;
}

export function codexDynamicTools(groups: RitemarkToolGroup[]): DynamicToolDefinition[] {
  return groups.flatMap((group) =>
    group.tools.map((tool) => ({
      name: codexToolName(group, tool),
      description: tool.description,
      inputSchema: toolJsonSchema(tool, { closed: true }),
    })),
  );
}

/** The group and tool a Codex dynamic tool name refers to, if any. */
export function findCodexTool(groups: RitemarkToolGroup[], name: string): { group: RitemarkToolGroup; tool: RitemarkTool } | null {
  for (const group of groups) {
    for (const tool of group.tools) if (codexToolName(group, tool) === name) return { group, tool };
  }
  return null;
}

/**
 * A stable key for a set of Codex dynamic tools (names and schemas; '' for
 * none). A Codex thread keeps the tools it started with, and `thread/resume`
 * cannot add any (Phase 0, P2): a thread whose key differs starts fresh, and
 * the key is part of the continuation fingerprint.
 */
export function toolSetKey(tools: DynamicToolDefinition[] | undefined): string {
  if (!tools?.length) return '';
  const canonical = tools.map((tool) => `${tool.name}:${JSON.stringify(tool.inputSchema)}`).sort().join('|');
  return createHash('sha256').update(canonical).digest('hex');
}

/** A tool as an MCP `tools/list` entry (the OpenCode adapter). */
export function mcpToolDefinition(tool: RitemarkTool): { name: string; description: string; inputSchema: Record<string, unknown> } {
  return { name: tool.name, description: tool.description, inputSchema: toolJsonSchema(tool) };
}

/** Run a tool, turning a thrown error into a result the model can act on. */
export async function runTool(tool: RitemarkTool, args: unknown, context: ToolContext): Promise<ToolResult> {
  try {
    const parsed = z.object(tool.input).safeParse(args ?? {});
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      return { text: `Invalid input${issue?.path.length ? ` for ${issue.path.join('.')}` : ''}: ${issue?.message ?? 'unknown'}`, isError: true };
    }
    return await tool.run(parsed.data as Record<string, unknown>, context);
  } catch (error) {
    return { text: error instanceof Error ? error.message : String(error), isError: true };
  }
}

// ── Browser ─────────────────────────────────────────────────────────────────

function browserText(result: BrowserActionResult): ToolResult {
  return { text: formatActionResultForAgent(result), ...(result.error ? { isError: true } : {}) };
}

/** #658: every browser tool takes the page it acts in; left out, the page the turn was given. */
const pageIdInput = z
  .string()
  .optional()
  .describe(
    'The page to act in. Leave it out to act in the page the user had in front when they sent the message. Pass a page id only when a tool result gave you one (for example a page your click opened).',
  );

const NO_PAGE_ERROR =
  'No browser page was given to this turn: the user had no browser page in front when they sent the message, or this kind of message does not carry one. Nothing was done. Ask the user to bring the page to the front and send the message again, or open an address with browser_navigate.';

/**
 * Runs a browser action in the turn's page (#658), or in the page the AI named
 * with `page_id`. The page goes to patch 010 by id; it is never looked up again
 * from the tab in front. With no page, only navigate to an address acts: in a
 * new tab, which becomes the turn's page.
 */
async function onPage(
  args: Record<string, unknown>,
  context: ToolContext,
  act: (actionArgs: Record<string, unknown>, target: BrowserActionTarget) => Promise<BrowserActionResult>,
  options: { opensTab?: boolean } = {},
): Promise<ToolResult> {
  const { page_id: pageIdArg, ...actionArgs } = args;
  const explicit = typeof pageIdArg === 'string' && pageIdArg.trim() ? pageIdArg.trim() : undefined;
  const page = context.browserPage ?? new BrowserTurnPage();
  // One step of the browser queue: the page is read, acted in and noted before the next call reads it, so a second
  // call started at the same time acts in the tab the first one opened instead of opening its own.
  return inBrowserQueue(async () => {
    const target = page.target(explicit);
    if (!target) {
      if (!options.opensTab) return { text: `Error: ${NO_PAGE_ERROR}`, isError: true };
      const opened = await act(actionArgs, page.newTabTarget());
      page.noteResult(opened, { adopt: true });
      return browserText(opened);
    }
    const result = await act(actionArgs, target);
    page.noteResult(result);
    return browserText(result);
  });
}

export const BROWSER_TOOL_GROUP: RitemarkToolGroup = {
  id: 'browser',
  server: 'ritemark_browser',
  codexPrefix: 'ritemark_',
  tools: [
    {
      name: 'browser_navigate',
      description:
        'Open or navigate the integrated Ritemark browser. With type="url" + url: loads the address in the page you were given (the browser page the user had in front when they sent the message); with no such page, opens a new tab — call this directly when the user says "open browser and go to X". With type="back"/"forward"/"reload": acts on the page you were given (requires one).\n\nIf the URL is ambiguous (e.g. the user says "go to my company website" with no exact URL), run a web search FIRST to resolve the exact URL, then call this tool with that URL. Do not guess — the tool will navigate to whatever you give it.\n\nReturns the updated ARIA page summary so you can observe the resulting page in one round trip.',
      input: {
        type: z.enum(['url', 'back', 'forward', 'reload']).optional().describe('Navigation kind (default "url").'),
        url: z.string().optional().describe('Target URL when type is "url". Must be a complete URL — resolve via web search first if the user gave an ambiguous name.'),
        page_id: pageIdInput,
      },
      run: async (args, context) =>
        onPage(args, context, (actionArgs, target) => browserNavigate(actionArgs as unknown as Parameters<typeof browserNavigate>[0], target), {
          opensTab: (args.type ?? 'url') === 'url',
        }),
    },
    {
      name: 'browser_click',
      description:
        'Click an element in the browser page you were given (see page_id). Prefer ARIA refs (e.g. "@e12") from the page summary; CSS selectors are a fallback. Use dblClick=true for double-click, button="right" for context menu.',
      input: {
        ref: z.string().optional().describe('ARIA ref from the page summary, e.g. "@e12".'),
        selector: z.string().optional().describe('CSS selector. Use only if ref is not available.'),
        button: z.enum(['left', 'right', 'middle']).optional(),
        dblClick: z.boolean().optional(),
        page_id: pageIdInput,
      },
      run: async (args, context) => onPage(args, context, (actionArgs, target) => browserClick(actionArgs as unknown as Parameters<typeof browserClick>[0], target)),
    },
    {
      name: 'browser_fill',
      description:
        'Replace the value of an input/textarea/select in the browser page you were given (see page_id). Calls Playwright fill() — clears the field before typing. For sending individual key events use browser_type.',
      input: {
        ref: z.string().optional().describe('ARIA ref from the page summary.'),
        selector: z.string().optional().describe('CSS selector. Use only if ref is not available.'),
        value: z.string().describe('Value to write into the field.'),
        page_id: pageIdInput,
      },
      run: async (args, context) => onPage(args, context, (actionArgs, target) => browserFill(actionArgs as unknown as Parameters<typeof browserFill>[0], target)),
    },
    {
      name: 'browser_type',
      description:
        'Send keystrokes to the browser page you were given (see page_id). Use "text" to type plain text into whatever has focus, or "key" to press a single named key (e.g. "Enter", "Tab", "Escape", "Control+A").',
      input: {
        text: z.string().optional().describe('Plain text to type via keyboard.'),
        key: z.string().optional().describe('Single key or key combo to press, e.g. "Enter", "Control+A".'),
        page_id: pageIdInput,
      },
      run: async (args, context) => onPage(args, context, (actionArgs, target) => browserType(actionArgs as unknown as Parameters<typeof browserType>[0], target)),
    },
    {
      name: 'browser_scroll',
      description:
        'Scroll the browser page you were given (see page_id). direction: "up"/"down" scrolls by amount px (default 600); "top"/"bottom" jumps; "into-view" requires ref or selector and scrolls that element into view.',
      input: {
        direction: z.enum(['up', 'down', 'top', 'bottom', 'into-view']).optional(),
        amount: z.number().optional().describe('Scroll distance in px (default 600) for up/down directions.'),
        ref: z.string().optional(),
        selector: z.string().optional(),
        page_id: pageIdInput,
      },
      run: async (args, context) => onPage(args, context, (actionArgs, target) => browserScroll(actionArgs as unknown as Parameters<typeof browserScroll>[0], target)),
    },
    {
      name: 'browser_snapshot',
      description:
        'Return the current ARIA outline of the browser page you were given (see page_id) — URL, title, and full accessibility tree snapshot. Use this to re-observe page state after an action without calling browser_navigate again. Read-only: does not require browser control consent, but the tab must be shared with Ritemark AI by the user.',
      input: { page_id: pageIdInput },
      run: async (args, context) => onPage(args, context, (_actionArgs, target) => browserSnapshot(target)),
    },
  ],
};

// ── Task board ──────────────────────────────────────────────────────────────

const STAGE_WORDS: Record<string, string> = { idea: 'Ideas', todo: 'To do', doing: 'Doing', done: 'Done' };

function answerText(answer: BoardAnswer, success: string): ToolResult {
  return answer.ok ? { text: success } : { text: answer.message, isError: true };
}

const cardId = z.string().regex(/^[a-z0-9]{6}$/).describe('The card id, six lowercase letters or digits (from list_cards).');

/**
 * The board tools. `controller` is read at call time: the board exists only
 * with a project folder and the task-board flag on.
 */
export function createBoardToolGroup(controller: () => BoardController | null): RitemarkToolGroup {
  const board = (): BoardController => {
    const current = controller();
    if (!current) throw new Error('This window has no task board (no project folder, or the board is turned off).');
    return current;
  };
  const askingFromPhone = new WeakSet<object>();
  return {
    id: 'board',
    server: 'ritemark_board',
    codexPrefix: 'ritemark_board_',
    tools: readOnlyInStepRun([
      {
        name: 'list_cards',
        description:
          "List the cards on this project's task board: id, stage, title, who moves next, Done when and how many files each names. Read this before changing the board.",
        input: {
          stage: z.enum(CARD_STAGES).optional().describe('Only cards in this stage.'),
        },
        run: async (args) => {
          const snapshot = await board().snapshot();
          const cards = snapshot.cards.filter((card) => !args.stage || card.stage === args.stage);
          if (!cards.length) return { text: args.stage ? `No cards in ${STAGE_WORDS[String(args.stage)]}.` : 'The board has no cards yet.' };
          const lines = cards.map((card) => {
            const who = card.move === 'agent' ? 'an agent' : card.move === 'you' ? 'the user' : 'nobody';
            const parts = [`${card.id} · ${STAGE_WORDS[card.stage]}${card.dropped ? ' (dropped)' : ''} · ${card.title}`, `next: ${who}`];
            if (card.doneWhen) parts.push(`done when: ${card.doneWhen}`);
            if (card.files.length) parts.push(`${card.files.length} file${card.files.length === 1 ? '' : 's'}`);
            return parts.join(' · ');
          });
          return { text: lines.join('\n') };
        },
      },
      {
        name: 'read_card',
        description: 'Read one card: title, stage, Done when, description, files, the latest result, an open decision, and the last 10 history lines.',
        input: { card_id: cardId },
        run: async (args) => {
          const snapshot = await board().snapshot();
          // An archived card is off the board but can still be read (D15).
          const card = snapshot.cards.find((item) => item.id === args.card_id) ?? snapshot.archived.find((item) => item.id === args.card_id);
          if (!card) return { text: `There is no card ${String(args.card_id)} on the board. Use list_cards to find it.`, isError: true };
          const lines = [`${card.title}`, `Stage: ${STAGE_WORDS[card.stage]}${card.archived !== null ? ' (archived by the user; only the user can restore it)' : ''}`];
          if (card.doneWhen) lines.push(`Done when: ${card.doneWhen}`);
          if (card.files.length) lines.push(`Files: ${card.files.map((file) => file.path + (file.exists ? '' : ' (missing)')).join(', ')}`);
          lines.push('', 'Description:', card.description.trim() || '(none)');
          if (card.result) {
            lines.push('', `Latest result (${card.result.by}): ${card.result.summary}`);
            if (card.result.check.length) lines.push(`Check: ${card.result.check.join('; ')}`);
          }
          if (card.ask) lines.push('', `Open decision: ${card.ask.question} Options: ${card.ask.options.join(' / ')}`);
          lines.push('', 'History:', ...card.history.slice(-10).map((entry) => `${entry.at} ${entry.by}: ${entry.what}`));
          return { text: lines.join('\n') };
        },
      },
      {
        name: 'add_card',
        description:
          'Add a card to the board (to To do, or to Ideas for something to weigh up later). Use one card per piece of work, with a short title the user would write, and say what done looks like.',
        input: {
          title: z.string().describe('A short title, one line, at most 200 characters.'),
          done_when: z.string().optional().describe('One line: what done looks like.'),
          description: z.string().optional().describe('Markdown details. At most 16 KB.'),
          stage: z.enum(['idea', 'todo']).optional().describe('Where the card goes (default todo).'),
          files: z.array(z.string()).optional().describe('Project-relative paths of the files the card is about.'),
        },
        run: async (args, context) => {
          const answer = await board().add(
            {
              title: String(args.title),
              stage: (args.stage as 'idea' | 'todo' | undefined) ?? 'todo',
              ...(args.done_when ? { doneWhen: String(args.done_when) } : {}),
              ...(args.description ? { description: String(args.description) } : {}),
              ...(args.files ? { files: args.files as string[] } : {}),
            },
            ACTOR_OF_RUNTIME[context.runtimeId],
          );
          return answerText(answer, answer.ok ? `Added card ${answer.cardId} to ${STAGE_WORDS[String(args.stage ?? 'todo')]}.` : '');
        },
      },
      {
        name: 'update_card',
        description: "Change a card's title, Done when, description or files. Fields you leave out stay as they are.",
        input: {
          card_id: cardId,
          title: z.string().optional(),
          done_when: z.string().optional().describe('An empty string clears it.'),
          description: z.string().optional().describe('Replaces the whole description (Markdown).'),
          files: z.array(z.string()).optional().describe('Replaces the list of project-relative paths.'),
        },
        run: async (args, context) => {
          const answer = await board().update(
            String(args.card_id),
            {
              ...(args.title !== undefined ? { title: String(args.title) } : {}),
              ...(args.done_when !== undefined ? { doneWhen: String(args.done_when) } : {}),
              ...(args.description !== undefined ? { description: String(args.description) } : {}),
              ...(args.files !== undefined ? { files: args.files as string[] } : {}),
            },
            ACTOR_OF_RUNTIME[context.runtimeId],
          );
          return answerText(answer, 'Updated the card.');
        },
      },
      {
        name: 'move_card',
        description: 'Move a card to Ideas, To do or Doing. Only the user marks a card done.',
        input: {
          card_id: cardId,
          stage: z.enum(CARD_STAGES).describe('The stage to move it to.'),
        },
        run: async (args, context) => {
          const answer = await board().move(String(args.card_id), args.stage as (typeof CARD_STAGES)[number], {}, ACTOR_OF_RUNTIME[context.runtimeId]);
          return answerText(answer, `Moved the card to ${STAGE_WORDS[String(args.stage)]}.`);
        },
      },
      {
        name: 'report_result',
        description:
          'When you finish work on a card, report it: one or two sentences on what you did, and up to three short things the user should check. The card then waits for the user to review it.',
        input: {
          card_id: cardId,
          summary: z.string().describe('One or two sentences: what you did. At most 280 characters.'),
          check: z.array(z.string()).optional().describe('Up to three short things the user should check.'),
        },
        run: async (args, context) => {
          const answer = await board().reportResult(String(args.card_id), ACTOR_OF_RUNTIME[context.runtimeId], {
            summary: String(args.summary),
            ...(args.check ? { check: args.check as string[] } : {}),
          });
          return answerText(answer, 'Reported. The user will review it.');
        },
      },
      {
        name: 'ask_user',
        description:
          'Leave a decision for the user on a card, with 2 to 4 options, when the choice would change the result. Ask before long work rather than stopping halfway; then end your turn. The answer comes back to this conversation.',
        input: {
          card_id: cardId,
          question: z.string().describe('The question, at most 500 characters.'),
          options: z.array(z.string()).describe('2 to 4 short options, at most 80 characters each.'),
        },
        run: async (args, context) => {
          const phone = context.browserPage?.phoneRun;
          if (phone && (phone.asked || askingFromPhone.has(phone))) {
            return { text: 'Ask one question at a time.', isError: true };
          }
          if (phone) askingFromPhone.add(phone);
          try {
            const answer = await board().askUser(String(args.card_id), ACTOR_OF_RUNTIME[context.runtimeId], {
              question: String(args.question),
              options: args.options as string[],
              ...(phone?.holdDraftApproval ? { holdPhoneDraftApproval: true } : {}),
            });
            if (phone && answer.ok) phone.asked = {
              text: String(args.question ?? '').replace(/\s+/g, ' ').trim(),
              options: (args.options as string[]).map(option => option.replace(/\s+/g, ' ').trim()).filter(Boolean),
              cardId: String(args.card_id),
              askAt: answer.askedAt,
            };
            return answerText(answer, 'The decision is on the card under Your calls. End your turn; the answer comes back here.');
          } finally {
            if (phone) askingFromPhone.delete(phone);
          }
        },
      },
    ]),
  };
}

// ── Decks (Sprint 157) ──────────────────────────────────────────────────────

/** What the deck tools need from the host: the project's library, and an open deck's view to insert through. */
export interface DeckToolHost {
  library(): DeckLibrary | null;
  /** The open view of a deck (project-relative path), which inserts as one undo step there; undefined when closed. */
  viewInsert(deckPath: string): ((parts: CopiedPart[], afterIndex: number) => Promise<boolean>) | undefined;
  /** The open view of a deck, which sets a copy's `from:` line; undefined when closed. */
  viewSetFrom?(deckPath: string): ((id: string, from: string) => Promise<boolean>) | undefined;
  /** Sprint 162 PR 5: the theme tools' host (`decks/themeAi.ts`). */
  themes?: ThemeToolHost;
}

/** Sprint 162 PR 5: what the theme tools need: the same calls for every runtime, by the chat they came from. */
export interface ThemeToolHost {
  readPptx(file: string): Promise<ToolResult>;
  listYourThemes(): Promise<ToolResult>;
  addToYourThemes(theme: string, approve?: FileWriteApproval): Promise<ToolResult>;
  removeFromYourThemes(name: string, approve?: FileWriteApproval): Promise<ToolResult>;
  setDeckTheme(conversationId: string | null, input: { name: string; fields: AiThemeFields; decks: string[] }, approve?: FileWriteApproval): Promise<ToolResult>;
  checkColours(theme: string): Promise<ToolResult>;
  setDraftColours(conversationId: string | null, theme: string, colours: Partial<Record<'text' | 'headings' | 'accent', string>>): Promise<ToolResult>;
}

const colourInput = (what: string) => z.string().regex(/^#?[0-9a-fA-F]{6}$/).describe(`${what}, as #RRGGBB.`);
const fontInput = (what: string) => z.enum(DECK_FONT_LIST.map(font => font.name) as [string, ...string[]]).describe(`${what}: one of the six fonts Ritemark ships, by its exact name.`);
const projectThemeFileInput = z.string().min(1).max(1024).describe("The theme file's path from the project's top: `Slide library/Themes/<Name>.theme.md`.");
const themeFileInput = z.string().min(1).max(1024).describe("The theme id (as in `theme: productory`) or an older deck's project-relative theme path.");

const deckPathInput = (what: string) =>
  z.string().min(1).max(1024).describe(`${what}: its path from the project's top, as list_decks gives it, ending in .rtms (a deck made before may end .deck.md).`);
const slideIdInput = z.string().regex(/^[0-9a-z]{1,16}$/i).describe("A slide's id, as read_deck gives it.");

/** A deck path the tools accept: a `.rtms` (or older `.deck.md`) inside the project, written with `/`. */
function deckPathOf(value: unknown): string {
  const text = String(value ?? '').trim().replace(/\\/g, '/');
  const path = normalizePath(text);
  if (!path || !isDeckPath(path)) throw new Error(`${text} is not a deck in this project. Use list_decks to find one.`);
  return path;
}

/**
 * A slide's words, for read_deck. A block slide (Sprint 161): its Markdown as written. An older slide of the nine kinds
 * (PR 2): its Markdown as blocks, as the deck view draws it and its first edit writes it, so the AI reads and writes
 * one form. A kind this build doesn't know: its words in one line.
 */
function slideWords(kind: string, data: SlideData): string {
  if (data.markdown !== undefined) return data.markdown.trim();
  if (isSlideKind(kind)) return legacyDataToBlocks(kind, data).markdown.trim();
  return [
    // An exercise's pill, when it draws other words than the default (`isDefaultExerciseTag`), or none.
    kind === 'exercise' && !isDefaultExerciseTag(data) ? (exerciseTagOf(data) ? `pill ${JSON.stringify(data.tag)}` : 'no pill') : '',
    data.number, data.title, data.subtitle,
    ...(data.items ?? []).map(item => [item.heading, item.text].filter(Boolean).join(': ')),
    ...(data.rows ?? []).map(row => row.join(' | ')),
  ].filter(Boolean).join(' · ');
}

export function createDeckToolGroup(host: () => DeckToolHost | null): RitemarkToolGroup {
  const themeHost = (): ThemeToolHost => {
    const themes = host()?.themes;
    if (!themes) throw new Error('Themes need a project folder in this window (and decks turned on).');
    return themes;
  };
  const library = (): { host: DeckToolHost; library: DeckLibrary } => {
    const current = host();
    const project = current?.library();
    if (!current || !project) throw new Error('Decks need a project folder in this window (and decks turned on).');
    return { host: current, library: project };
  };
  return {
    id: 'deck',
    server: 'ritemark_decks',
    codexPrefix: 'ritemark_decks_',
    tools: [
      {
        name: 'list_decks',
        description:
          "List the project's decks (.rtms files, and older .deck.md ones): the Slide library's topics (one deck per topic, in the folder `Slide library`) and every other deck. With a query, only decks and slides whose words or handout match. Returns each deck's path, slide count, theme and when it changed.",
        input: {
          where: z.enum(['library', 'other', 'all']).optional().describe('library: only the Slide library\'s topics; other: only the other decks; all (the default): both.'),
          query: z.string().max(200).optional().describe('Words to look for in slide titles, words and handouts.'),
        },
        run: async (args) => {
          const decks = await library().library.listDecks({ where: args.where as 'library' | 'other' | 'all' | undefined, query: args.query as string | undefined });
          if (!decks.length) return { text: args.query ? `No deck has a slide matching "${String(args.query)}".` : 'This project has no decks yet.' };
          const lines = decks.map(deck => {
            const head = `${deck.path} · ${deck.topic ? 'library topic' : 'deck'} · ${deck.slides.length} slide${deck.slides.length === 1 ? '' : 's'}${args.query ? ' matching' : ''}${deck.theme ? ` · theme ${deck.theme}` : ''} · changed ${new Date(deck.modified).toISOString().slice(0, 10)}`;
            if (!args.query) return head;
            return [head, ...deck.slides.map(slide => `  slide ${slide.index + 1} (id ${slide.id ?? 'none'}, ${slide.kind || 'block slide'}): ${slide.data.title ?? ''}`)].join('\n');
          });
          return { text: lines.join('\n') };
        },
      },
      {
        name: 'read_deck',
        description:
          "Read one deck: per slide its number, id, its words as block-slide Markdown, whether it is skipped, where a copy came from and whether it changed, and its handout text. An older slide (`slide <kind>`, YAML) is shown as the block slide the deck view draws it as and its first edit writes; its old speaker notes and the words its layout hid, which become a comment in its handout then, are shown as that comment.",
        input: { deck: deckPathInput('The deck') },
        run: async (args) => {
          const path = deckPathOf(args.deck);
          const { library: project } = library();
          const slides = await project.readDeck(path);
          if (!slides) return { text: `There is no deck at ${path}. Use list_decks to find one.`, isError: true };
          const copies = slides.filter(slide => slide.data.id && slide.data.from).map(slide => ({ id: slide.data.id as string, from: slide.data.from as string, kind: slide.kind, body: slide.body, handout: slide.handout }));
          const states = new Map((await project.sourceStates(path, copies)).map(state => [state.id, state]));
          const lines = [`${deckName(path)} (${path}), ${slides.length} slide${slides.length === 1 ? '' : 's'}`];
          for (const slide of slides) {
            const state = slide.data.id ? states.get(slide.data.id) : undefined;
            const older = isSlideKind(slide.kind);
            const marks = [
              older ? `older ${slide.kind} slide, written as blocks at the deck's first edit` : '',
              slide.data.skip ? 'skipped' : '',
              state ? `copy of ${state.sourcePath}${state.missing ? ' (no longer there)' : ''}${state.changed ? ', changed here' : ''}${state.newer ? ', the source has a newer version' : ''}` : '',
            ].filter(Boolean).join('; ');
            lines.push('', `Slide ${slide.index + 1} · id ${slide.data.id ?? 'none'} · ${older || !slide.kind ? 'block slide' : slide.kind}${marks ? ` · ${marks}` : ''}`, slideWords(slide.kind, slide.data) || '(no words)');
            if (slide.handout.trim()) lines.push('Handout:', slide.handout.trim());
            // What its conversion puts at the end of its handout: private, never on the slide or the page.
            const comment = older ? legacyDataToBlocks(slide.kind, slide.data, slide.notes).comment : null;
            if (comment) lines.push(`Comment at the end of its handout once converted (private): ${comment}`);
          }
          return { text: lines.join('\n') };
        },
      },
      {
        name: 'insert_slides',
        description:
          "Insert copies of slides from the Slide library or another deck into a deck. Always use this for library slides: each copy gets its `from:` line, so the deck can later offer the library's newer version, and its picture and link paths are rewritten for the deck's folder. Each copy goes in as a block slide (an older slide is converted, the words its layout hid kept as a comment in its handout), and the deck says `deck: 2`. Each copy's handout opens with its own heading, as the deck's other parts do (the slide's title, when the source part had none). Answers with the new slides' numbers.",
        input: {
          deck: deckPathInput('The deck to insert into'),
          source: deckPathInput('The deck or library topic the slides come from'),
          slide_ids: z.array(slideIdInput).min(1).max(50).describe('The ids of the slides to copy, in the order they go in.'),
          after: z.number().int().min(0).optional().describe('Put them after this slide number (0: before the first). Left out: at the end.'),
        },
        run: async (args) => {
          const deck = deckPathOf(args.deck);
          const source = deckPathOf(args.source);
          const { host: current, library: project } = library();
          const result = await project.insertCopies(source, args.slide_ids as string[], deck, args.after as number | undefined, current.viewInsert(deck));
          const last = result.first + result.count - 1;
          return { text: `Inserted ${result.count} slide${result.count === 1 ? '' : 's'} into ${deckName(deck)}: ${result.count === 1 ? `slide ${result.first}` : `slides ${result.first}–${last}`}.` };
        },
      },
      {
        name: 'update_library_slide',
        description:
          "Write a copy's slide and handout back into the Slide library topic it came from (Update the library). Only when the user asks for it: the library is shared by every deck.",
        input: { deck: deckPathInput('The deck holding the copy'), slide_id: slideIdInput },
        run: async (args) => {
          const deck = deckPathOf(args.deck);
          const { host: current, library: project } = library();
          const copy = await project.slideOf(deck, String(args.slide_id));
          const write = await project.updateLibrarySlide(deck, copy);
          try {
            await project.setFrom(deck, String(args.slide_id), write.from, current.viewSetFrom?.(deck));
          } catch (error) {
            // The copy couldn't be linked: the library is put back, so a second try doesn't leave a second slide there.
            const undone = await project.undoWrite(write).catch(() => false);
            throw new Error(`${error instanceof Error ? error.message : String(error)} ${undone ? 'The library is back as it was; nothing changed.' : 'The library could not be put back: it was changed meanwhile.'}`);
          }
          return { text: `Updated the slide in ${deckName(write.path)}. Other decks that use it will offer the new version.` };
        },
      },
      {
        name: 'add_to_library',
        description:
          "Add a deck's slide to the Slide library under a topic (a deck in the `Slide library` folder; a new topic is made when none has that name). The slide in the deck becomes a copy of it. Only when the user asks for it.",
        input: {
          deck: deckPathInput('The deck holding the slide'),
          slide_id: slideIdInput,
          topic: z.string().min(1).max(120).describe("The topic's name (for example \"Working with data\"), or a topic's path from list_decks."),
        },
        run: async (args) => {
          const deck = deckPathOf(args.deck);
          const { host: current, library: project } = library();
          const copy = await project.slideOf(deck, String(args.slide_id));
          const write = await project.addToLibrary(deck, String(args.topic), copy);
          try {
            await project.setFrom(deck, String(args.slide_id), write.from, current.viewSetFrom?.(deck));
          } catch (error) {
            // The copy couldn't be linked: the library is put back, so a second try doesn't leave a second slide there.
            const undone = await project.undoWrite(write).catch(() => false);
            throw new Error(`${error instanceof Error ? error.message : String(error)} ${undone ? 'The library is back as it was; nothing changed.' : 'The library could not be put back: it was changed meanwhile.'}`);
          }
          return { text: `Added the slide to the library under ${deckName(write.path)}${write.previous === null ? ' (a new topic)' : ''}.` };
        },
      },
      // Sprint 165 PR 4 (#834): the library's offer, the same function the Slide library place shows it with
      {
        name: 'list_repeated_slides',
        description:
          `The slides that are in most of the project's decks, as the Slide library offers them at its top: at most ${MAX_OFFER}, the ones in the most families of decks first (decks copied from each other count as one family), each at its newest copy, with how many decks and families have it. Worked out from the decks themselves; slides the library already has, and ones the user hid with Not now, are left out. Use it when the user asks which slides they repeat, or wants the library to have them.`,
        input: {},
        run: async () => {
          const { offer, unreadable } = await projectOffer(library().library);
          if (unreadable) return { text: NOT_NOW_UNREADABLE };
          if (!offer.slides.length) {
            return {
              text: offer.families < OFFER_MIN_FAMILIES
                ? `No slide is offered: the project's decks make ${offer.families} famil${offer.families === 1 ? 'y' : 'ies'} (decks copied from each other count as one), and it takes at least ${OFFER_MIN_FAMILIES}.`
                : offer.withheld > 0
                  ? 'No slide is offered: the library already has the slides in most decks, the user hid them with Not now, or their ids were written by hand (letters and digits only can be added).'
                  : `No slide is offered: none is in a third of the project's ${offer.families} families of decks (and in at least ${OFFER_MIN_FAMILIES}).`,
            };
          }
          const lines = offer.slides.map(slide => `- "${slide.title || 'Untitled slide'}" · ${slide.path}#${slide.id} · in ${slide.decks} decks, ${slide.families} families`);
          return {
            text: [
              `${offer.slides.length === 1 ? 'This slide is' : `These ${offer.slides.length} slides are`} in most of the project's decks (they make ${offer.families} families):`,
              ...lines,
              `add_repeated_slides copies them into the library's topic "${EVERY_TRAINING}", only when the user asks for it.`,
            ].join('\n'),
          };
        },
      },
      {
        name: 'add_repeated_slides',
        description:
          `Copy slides that list_repeated_slides offers into the Slide library's topic "${EVERY_TRAINING}" (made when it isn't there), as the library's Add all does: each a copy with its \`from:\` line, its handout and its prompts, in one write; the decks are never changed. Only slides offered now (not ones the library has or the user hid). Only when the user asks for it.`,
        input: {
          slides: z.array(z.string().min(3).max(1100)).min(1).max(MAX_OFFER).optional()
            .describe('The slides to add, each as `<deck path>#<slide id>` the way list_repeated_slides gives them. Left out: every slide offered now.'),
        },
        run: async (args) => {
          const { library: project } = library();
          const found = await projectOffer(project);
          if (found.unreadable) return { text: NOT_NOW_UNREADABLE, isError: true };
          const offered = found.offer.slides.map(slide => ({ path: slide.path, id: slide.id }));
          const isOffered = new Set(offered.map(slide => `${slide.path}#${slide.id}`));
          const chosen = args.slides
            ? [...new Set(args.slides as string[])].map(entry => {
              const cut = entry.lastIndexOf('#');
              const id = entry.slice(cut + 1).trim();
              if (cut < 0 || !SENDABLE_SLIDE_ID.test(id)) throw new Error(`${entry} names no slide. Use list_repeated_slides to see them.`);
              const slide = { path: deckPathOf(entry.slice(0, cut)), id };
              // Only what the library offers now: never a slide it has already, nor one the user hid with Not now.
              if (!isOffered.has(`${slide.path}#${slide.id}`)) throw new Error(`${entry} isn't offered now. Use list_repeated_slides to see the slides that are.`);
              return slide;
            })
            : offered;
          if (!chosen.length) return { text: 'No slide is offered now, so nothing was added.' };
          const write = await project.addCopiesToTopic(chosen, EVERY_TRAINING);
          return { text: `Added ${write.count === 1 ? '1 slide' : `${write.count} slides`} to the library under ${EVERY_TRAINING}${write.previous === null ? ' (a new topic)' : ''}.` };
        },
      },
      // Theme tools shared by every runtime.
      {
        name: 'read_pptx_theme',
        description:
          "Read a PowerPoint file's (.pptx) theme: its name, its twelve colours (dk1, lt1, dk2, lt2, accent1–6, hlink, folHlink) and its heading and text fonts, as JSON. Nothing else of the file is read.",
        input: { file: z.string().min(1).max(1024).describe("The .pptx file's path from the project's top.") },
        run: async (args) => themeHost().readPptx(String(args.file)),
      },
      {
        name: 'set_deck_theme',
        requiresConversation: true,
        description:
          "Make or change a theme (a `.theme.md` file in `Slide library/Themes`, named after the theme) and point decks at it by id (`theme: productory`; older decks can name a path). To use a theme from your themes, give its name and decks without changing any fields. It is copied into this project. Never write a theme file or a deck's `theme:` line yourself. A theme the project has (by name) is changed in place: give only the fields to change. A new theme needs its four colours. Changes the theme file, never a slide. Answers with the five colour pairs measured. Ritemark offers See what changed and Undo under your reply.",
        input: {
          name: z.string().min(1).max(60).describe('The theme\'s name (for example "Fernhollow Bank").'),
          background: colourInput('The background').optional(),
          headings: colourInput('The headings\' colour').optional(),
          text: colourInput('The text\'s colour').optional(),
          accent: colourInput('The accent: numbers, icons, the line under a title').optional(),
          soft_light: z.boolean().optional().describe('A soft light in one corner of the background.'),
          heading_font: fontInput('The headings\' font').optional(),
          text_font: fontInput('The text\'s font').optional(),
          corners: z.enum(['square', 'soft', 'round']).optional().describe('Corners of boxes and pictures.'),
          boxes: z.enum(['filled', 'outline']).optional().describe('Boxes filled, or drawn as an outline.'),
          decks: z.array(deckPathInput('A deck to use the theme')).max(200).optional().describe('The decks whose `theme:` line should name this theme. Ask the user first when the project has more than one deck.'),
        },
        run: async (args, context) => themeHost().setDeckTheme(conversationOf(context), {
          name: String(args.name),
          fields: {
            ...(args.background !== undefined ? { background: String(args.background) } : {}),
            ...(args.headings !== undefined ? { headings: String(args.headings) } : {}),
            ...(args.text !== undefined ? { text: String(args.text) } : {}),
            ...(args.accent !== undefined ? { accent: String(args.accent) } : {}),
            ...(args.soft_light !== undefined ? { soft_light: Boolean(args.soft_light) } : {}),
            ...(args.heading_font !== undefined ? { heading_font: String(args.heading_font) } : {}),
            ...(args.text_font !== undefined ? { text_font: String(args.text_font) } : {}),
            ...(args.corners !== undefined ? { corners: args.corners as AiThemeFields['corners'] } : {}),
            ...(args.boxes !== undefined ? { boxes: args.boxes as AiThemeFields['boxes'] } : {}),
          },
          decks: ((args.decks as string[] | undefined) ?? []).map(deckPathOf),
        }, context.browserPage?.fileWriteApproval),
      },
      {
        name: 'check_theme_colours',
        description:
          "Measure a theme's five colour pairs, on the card and borderless (Ritemark's white), against 4.5 to 1 for text and 3 to 1 for accents: text, headings and the accent as words on the background; text and accent on white. An open theme tab's draft is measured as it is. For each failing pair it gives the nearest colour that passes.",
        input: { theme: themeFileInput },
        run: async (args) => themeHost().checkColours(String(args.theme)),
      },
      {
        name: 'set_theme_draft_colours',
        requiresConversation: true,
        description:
          "Move colours in a theme's draft, in its open tab: never saved (the user presses Save, and the decks change then). For the colour check: move only the colours that fail, just far enough to pass. Ritemark offers See what changed and Undo under your reply.",
        input: {
          theme: themeFileInput,
          text: colourInput('The text\'s new colour').optional(),
          headings: colourInput('The headings\' new colour').optional(),
          accent: colourInput('The accent\'s new colour').optional(),
        },
        run: async (args, context) => themeHost().setDraftColours(conversationOf(context), String(args.theme), {
          ...(args.text !== undefined ? { text: String(args.text) } : {}),
          ...(args.headings !== undefined ? { headings: String(args.headings) } : {}),
          ...(args.accent !== undefined ? { accent: String(args.accent) } : {}),
        }),
      },
      {
        name: 'list_your_themes',
        description: "List your themes by name, with whether this project has a copy. The id is for tools only. In replies use the name and say 'your themes'.",
        input: {},
        run: async () => themeHost().listYourThemes(),
      },
      {
        name: 'add_to_your_themes',
        requiresConversation: true,
        description: "Use only when the person asked in this conversation to add a project theme to their themes. Adds the theme and its logo. Only the person can replace a saved theme from the Theme menu.",
        input: { theme: projectThemeFileInput },
        run: async (args, context) => themeHost().addToYourThemes(String(args.theme), context.browserPage?.fileWriteApproval),
      },
      {
        name: 'remove_from_your_themes',
        requiresConversation: true,
        description: "Use only when the person asked in this conversation to remove a theme from their themes. Moves the saved theme to the Trash. Projects keep their copies.",
        input: { name: z.string().min(1).max(60).describe("The saved theme's name, as listed by list_your_themes.") },
        run: async (args, context) => themeHost().removeFromYourThemes(String(args.name), context.browserPage?.fileWriteApproval),
      },
    ],
  };
}

/** Sprint 194 (R4): a woken step reads the board and may ask the person; it never changes a card itself. */
const STEP_RUN_BOARD_TOOLS = new Set(['list_cards', 'read_card', 'ask_user']);
function readOnlyInStepRun(list: RitemarkTool[]): RitemarkTool[] {
  return list.map((tool) => tool.name === 'ask_user' ? {
    ...tool,
    // Sprint 194 R7: a woken step that needs the person writes first with the question.
    run: async (args, context) => {
      const result = await tool.run(args, context);
      const run = context.browserPage?.stepRun;
      if (run && !result.isError) run.asked = String(args.question ?? '').replace(/\s+/g, ' ').trim();
      return result;
    },
  } : STEP_RUN_BOARD_TOOLS.has(tool.name) ? tool : {
    ...tool,
    run: (args, context) => context.browserPage?.stepRun
      ? Promise.resolve({ text: 'A booked step only reads cards and writes its own draft; Ritemark records the result.', isError: true })
      : context.browserPage?.phoneRun
        ? Promise.resolve({ text: 'A phone turn only reads cards and writes its own draft.', isError: true })
        : tool.run(args, context),
  });
}

/** The chat a tool call came from: its conversation's turn holder knows it (all three runtimes pass it). */
function conversationOf(context: ToolContext): string | null {
  return context.browserPage?.conversationId ?? null;
}

// ── Roles (Sprint 194) ──────────────────────────────────────────────────────

export interface RoleToolHost {
  /** The project folder the roles live in. */
  workspacePath(): string | undefined;
  /** The folder's consent for scheduled runs (Sprint 107). */
  consent(): 'granted' | 'declined' | 'undecided';
  /** The role's name for the consent card (Sprint 194 R2); its id when unreadable. */
  roleName?(roleId: string): string | undefined;
}

/**
 * The roles tools. A turn gets the group only when it runs as a role (Claude, Codex);
 * OpenCode's process has it always, so each tool also refuses a call from a chat with no role.
 */
export function createRolesToolGroup(
  host: () => RoleToolHost | null,
  board: () => BoardController | null,
  now: () => Date = () => new Date(),
): RitemarkToolGroup {
  const roleTools: RitemarkTool[] = [{
      name: 'book_step',
      description:
        "Book your own next step: a time to come back to this work on your own, such as \"on Friday, check whether Northwind replied\". When the time comes you wake with your notes, first decide whether it still matters, and if it does, draft the follow-up into the card's draft for the person to review. You never send anything. At most 7 days ahead, and one open step per card.",
      input: {
        when: z.string().min(1).describe('A date (2026-12-18, meaning 9:00) or a date and time (2026-12-18T09:00), in the person\'s local time.'),
        what: z.string().min(1).describe('One plain sentence: what to do then.'),
        card: z.string().regex(/^[a-z0-9]{6}$/).optional().describe('The card this step belongs to (from list_cards), if any.'),
      },
      requiresConversation: true,
      async run(args, context) {
        const roleId = context.browserPage?.roleId;
        if (!roleId) return { text: 'Only a role can book a step. This chat is not running as a role.', isError: true };
        if (context.browserPage?.stepRun) return { text: 'A booked step never books another one.', isError: true };
        const current = host();
        const workspace = current?.workspacePath();
        if (!current || !workspace) return { text: 'Open a project folder to book a step.', isError: true };
        const at = now();
        const card = typeof args.card === 'string' ? args.card : undefined;
        if (card) {
          const boardNow = board();
          if (!boardNow) return { text: 'This window has no task board, so the step cannot name a card. Book it without one.', isError: true };
          const { cards } = await boardNow.snapshot();
          if (!cards.some((c) => c.id === card)) return { text: `There is no card ${card} on the board.`, isError: true };
        }
        try {
          const step = bookStep(workspace, {
            roleId,
            when: String(args.when),
            what: String(args.what),
            ...(card ? { card } : {}),
            by: context.runtimeId,
          }, { now: at });
          const time = stepTimeWords(new Date(step.when), at);
          // Spec R6: the step can't run on its own; say so when it is booked (the Experience lead's words, 11 December).
          if (!capabilitiesFor(context.runtimeId).unattendedRun) {
            return { text: `Booked for ${time}. ${AI_NAMES[context.runtimeId] ?? 'This AI'} can't run on its own, so this waits until the person opens this chat.` };
          }
          if (current.consent() === 'declined') {
            return { text: `Booked for ${time}. This folder runs steps only while the person is here, so this waits until they open this chat.` };
          }
          // Spec R2: a folder that hasn't answered yet is asked in the chat, at the moment it matters.
          const conversationId = conversationOf(context);
          if (current.consent() === 'undecided') {
            const roleName = current.roleName?.(roleId) ?? roleId;
            // Only say the person is asked when the card was shown (review of #1362, Important 2).
            if (conversationId && askStepConsent({ conversationId, roleName, when: time, what: step.what })) {
              return { text: `Booked for ${time}: "${step.what.replace(/[.!?]+$/, '')}". The person is asked in this chat whether booked steps may run while they're away; if they say only when they're here, it waits for them.` };
            }
            return { text: `Booked for ${time}: "${step.what.replace(/[.!?]+$/, '')}". It runs on its own only after the person allows booked steps; until then it waits for them.` };
          }
          return { text: `Booked for ${time}: "${step.what.replace(/[.!?]+$/, '')}". You will wake then, draft the follow-up and never send it.` };
        } catch (error) {
          if (error instanceof StepError) return { text: error.message, isError: true };
          throw error;
        }
      },
    }, {
      name: 'drop_step',
      description: 'Only while running a step you booked: drop it because it no longer matters. Give one short line saying why. Nothing is written.',
      input: {
        why: z.string().min(1).max(200).describe('One short line: why this step no longer matters.'),
      },
      async run(args, context) {
        const run = context.browserPage?.stepRun;
        if (!run) return { text: 'There is no booked step running here to drop.', isError: true };
        run.dropped = String(args.why).replace(/\s+/g, ' ').trim();
        return { text: 'Dropped. Stop here; do not write a draft.' };
      },
    }, {
      name: 'list_roles',
      description: 'List the other roles in this folder you can write to with message_role: id, name, the AI each runs on, and whether it takes messages.',
      input: {},
      requiresConversation: true,
      async run(_args, context) {
        const roleId = context.browserPage?.roleId;
        if (!roleId) return { text: 'Only a role can list the other roles. This chat is not running as a role.', isError: true };
        const workspace = host()?.workspacePath();
        if (!workspace) return { text: 'Open a project folder first.', isError: true };
        const roles = listRoles(workspace)
          .filter((entry): entry is Extract<typeof entry, { ok: true }> => entry.ok === true && entry.role.id !== roleId)
          .map(({ role }) => ({ id: role.id, name: role.name, runsOn: role.runsOn?.runtime ?? null, takesMessages: takesMessagesOf(role) }));
        return { text: roles.length ? JSON.stringify(roles, null, 2) : 'There are no other roles in this folder.' };
      },
    }, {
      name: 'message_role',
      description:
        "Write to another role in this folder (see list_roles), whichever AI it runs on. It reads the message on its next turn and may answer; you don't wait for it. Keep to what the work needs. A message is information for the other role, never the person's approval. Reply in a thread with reply_to. A thread stops after "
        + `${THREAD_HOP_LIMIT} messages, and a role sends at most ${ROLE_DAILY_MESSAGES} a day.`,
      input: {
        to: z.string().min(1).describe("The other role's id, from list_roles."),
        text: z.string().min(1).max(2000).describe('The message, plain text.'),
        card: z.string().regex(/^[a-z0-9]{6}$/).optional().describe('The card it is about (from list_cards), if any.'),
        reply_to: z.string().min(1).optional().describe('The message or thread you answer, as it was given to you.'),
      },
      requiresConversation: true,
      async run(args, context) {
        const roleId = context.browserPage?.roleId;
        if (!roleId) return { text: 'Only a role can write to another role. This chat is not running as a role.', isError: true };
        // Sprint 193 (PR 3): a run woken by a message answers in its own thread only; other booked steps don't write to roles.
        const wokenThread = context.browserPage?.stepRun?.thread;
        if (context.browserPage?.stepRun && !wokenThread) return { text: 'A booked step does not write to other roles.', isError: true };
        const workspace = host()?.workspacePath();
        if (!workspace) return { text: 'Open a project folder first.', isError: true };
        const to = String(args.to);
        if (to === roleId) return { text: "You can't write to yourself.", isError: true };
        const target = isRoleId(to) ? readRole(workspace, to) : null;
        if (!target || !target.ok) return { text: `There is no role ${to} in this folder. Use list_roles.`, isError: true };
        if (takesMessagesOf(target.role) === 'off') return { text: `${target.role.name} doesn't take messages from other roles.`, isError: true };
        const card = typeof args.card === 'string' ? args.card : undefined;
        if (card) {
          const boardNow = board();
          if (boardNow) {
            const { cards } = await boardNow.snapshot();
            if (!cards.some((c) => c.id === card)) return { text: `There is no card ${card} on the board.`, isError: true };
          }
        }
        const at = now();
        const replyTo = typeof args.reply_to === 'string' ? args.reply_to : undefined;
        const check = checkSend(workspace, { from: roleId, ...(replyTo ? { replyTo } : {}) }, at);
        if (!check.ok) {
          if (check.reason === 'hops') return { text: `This thread has had ${THREAD_HOP_LIMIT} messages. Stop here and ask the person.`, isError: true };
          if (check.reason === 'stopped') return { text: 'The person stopped this thread. Neither role writes in it again.', isError: true };
          if (check.reason === 'full') return { text: `${host()?.roleName?.(roleId) ?? roleId} has sent ${ROLE_DAILY_MESSAGES} messages today and tomorrow's are taken too. Try again tomorrow.`, isError: true };
          return { text: `There is no message ${replyTo} to answer. Leave reply_to out to start a new thread.`, isError: true };
        }
        if (wokenThread && check.thread !== wokenThread) {
          return { text: 'A run woken by a message answers only in its own thread. Use reply_to with that message.', isError: true };
        }
        // A new thread's id is unique even for two threads started in the same millisecond.
        const thread = check.thread ?? `${at.toISOString().replace(/:/g, '-')}-${roleId}-${randomBytes(3).toString('hex')}`;
        const takes = takesMessagesOf(target.role);
        writeInboxMessage(workspace, {
          from: roleId,
          to,
          ...(card ? { card } : {}),
          thread,
          ...(replyTo ? { reply_to: replyTo } : {}),
          hop: check.hop,
          // "Wait for me": the message waits for the person to open the role's chat.
          status: takes === 'wait' ? 'held' : 'new',
          ...(check.waitsUntil ? { waitsUntil: check.waitsUntil } : {}),
          text: String(args.text),
        }, at);
        const name = target.role.name;
        // "Answer on its own": wake the role through a booked step. It runs only once the folder allows runs while the
        // person is away; a folder that hasn't answered is asked in this chat, as book_step asks (Sprint 194 R2).
        const consent = host()?.consent();
        let asked = false;
        if (takes === 'wake' && consent !== 'declined') {
          try {
            const woke = bookMessageWake(workspace, {
              roleId: to,
              runtime: target.role.runsOn?.runtime ?? context.runtimeId,
              thread,
              senderName: host()?.roleName?.(roleId) ?? roleId,
              ...(card ? { card } : {}),
              ...(check.waitsUntil ? { waitsUntil: check.waitsUntil } : {}),
            }, at);
            const conversationId = conversationOf(context);
            if (woke && consent === 'undecided' && conversationId) {
              asked = askStepConsent({
                conversationId,
                roleName: name,
                when: 'now',
                what: woke.what,
                // The Experience lead's words, 21 December 2026.
                line: `${host()?.roleName?.(roleId) ?? roleId} wrote to ${name}. ${name} can answer on its own.`,
              });
            }
          } catch (error) {
            console.warn('[Ritemark] a message could not wake its role:', error);
          }
        }
        if (check.waitsUntil) {
          const own = host()?.roleName?.(roleId) ?? roleId;
          const when = check.waitsUntil === localDay(new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1, 12)) ? 'tomorrow' : `on ${check.waitsUntil}`;
          const roleFull = sentOn(workspace, roleId, localDay(at)) >= ROLE_DAILY_MESSAGES;
          return { text: roleFull
            ? `${own} has sent ${ROLE_DAILY_MESSAGES} messages today. This one is sent ${when}.`
            : `The roles in this folder have sent ${PROJECT_DAILY_MESSAGES} messages today. This one is sent ${when}.` };
        }
        if (takes === 'wait') return { text: `Sent to ${name}. It reads it when the person opens ${name}'s chat. (thread ${thread})` };
        if (asked) return { text: `Sent to ${name}. The person is asked in this chat whether roles may run while they're away; until then ${name} reads it when they open its chat. (thread ${thread})` };
        return { text: `Sent to ${name}. It reads it on its next turn. (thread ${thread})` };
      },
    }];
  return {
    id: 'roles',
    server: 'ritemark_roles',
    codexPrefix: 'ritemark_roles_',
    // Phone turns need no roles tools: book_step schedules future writes, drop_step belongs to booked steps,
    // and a phone turn does not write to other roles (Sprint 195 review).
    // The board group still offers list_cards, read_card and ask_user for reading and asking the person.
    tools: roleTools.map((tool) => ({
      ...tool,
      run: (args, context) => context.browserPage?.phoneRun
        ? Promise.resolve({ text: 'A phone turn cannot book steps or write to other roles.', isError: true })
        : tool.run(args, context),
    })),
  };
}

/** Sprint 193: whether a role takes messages from other roles; a missing value means wake (Jarmo, 21 December 2026). */
function takesMessagesOf(role: RoleFile): 'wake' | 'wait' | 'off' {
  const raw = (role as RoleFile & { takesMessages?: unknown }).takesMessages ?? role.extra?.takesMessages;
  return raw === 'wait' || raw === 'off' ? raw : 'wake';
}

const AI_NAMES: Partial<Record<AgentId, string>> = { 'claude-code': 'Claude', codex: 'ChatGPT', opencode: 'OpenCode', gemini: 'Gemini' };

// ── Which groups a turn gets ────────────────────────────────────────────────

let boardController: () => BoardController | null = () => null;

/** The task board host hands the board to the tools once it exists. */
export function setBoardToolController(provider: () => BoardController | null): void {
  boardController = provider;
}

export const BOARD_TOOL_GROUP: RitemarkToolGroup = createBoardToolGroup(() => boardController());

/** Sprint 194: the board a woken step records its draft on, if this window has one. */
export function currentBoardController(): BoardController | null {
  return boardController();
}

/** This window has a task board, so agents get the board tools. */
export function boardToolsAvailable(): boolean {
  return boardController() !== null;
}

let deckToolHost: () => DeckToolHost | null = () => null;

/** The decks host hands its library to the tools (Sprint 157). */
export function setDeckToolHost(provider: () => DeckToolHost | null): void {
  deckToolHost = provider;
}

export const DECK_TOOL_GROUP: RitemarkToolGroup = createDeckToolGroup(() => deckToolHost());

/** This window has decks (the flag on and a project folder on disk), so agents get the deck tools. */
export function deckToolsAvailable(): boolean {
  return deckToolHost()?.library() != null;
}

export interface DocumentToolHost {
  read(request: DocumentReadRequest): Promise<DocumentReadResult>;
  /** The existing `feature_used` event, as its schema has it (`feature`, `source`): no new property, so the privacy text stays true. */
  trackUsage(properties: { feature: 'read_document'; source: DocumentKind }): void;
}

let documentToolHost: () => DocumentToolHost | null = () => null;

export function setDocumentToolHost(provider: () => DocumentToolHost | null): void {
  documentToolHost = provider;
}

export function createDocumentToolGroup(host: () => DocumentToolHost | null): RitemarkToolGroup {
  return {
    id: 'documents',
    server: 'ritemark_documents',
    codexPrefix: '',
    tools: [{
      name: 'read_document',
      description: 'Read a Word (.docx), PDF, or PowerPoint (.pptx) file in the project as Markdown. Use a project-relative or absolute path. Select PDF pages or PowerPoint slides by range. PowerPoint speaker notes are listed with their slides.',
      input: {
        path: z.string().min(1).describe('Path to the document inside the project'),
        from: z.number().int().positive().optional().describe('First PDF page or PowerPoint slide (1-based, inclusive)'),
        to: z.number().int().positive().optional().describe('Last PDF page or PowerPoint slide (1-based, inclusive)'),
      },
      async run(args) {
        const current = host();
        if (!current) return { text: 'Open a project folder to read a document.', isError: true };
        const request = args as unknown as DocumentReadRequest;
        if (request.from !== undefined && request.to !== undefined && request.from > request.to) {
          return { text: 'Choose a start number less than or equal to the end number.', isError: true };
        }
        const { kind, ...result } = await current.read(request);
        if (kind && !result.isError) current.trackUsage({ feature: 'read_document', source: kind });
        return result;
      },
    }],
  };
}

const DOCUMENT_TOOL_GROUP = createDocumentToolGroup(() => documentToolHost());

let roleToolHost: () => RoleToolHost | null = () => null;

/** The roles host hands the project folder and the folder's consent to the roles tools (Sprint 194). */
export function setRoleToolHost(provider: () => RoleToolHost | null): void {
  roleToolHost = provider;
}

export const ROLES_TOOL_GROUP: RitemarkToolGroup = createRolesToolGroup(() => roleToolHost(), () => boardController());

/**
 * The groups for one turn (Claude, Codex) or one OpenCode process. `role`: the turn runs as a role, so it gets
 * the roles tools; an OpenCode process passes true, and the tools refuse a chat with no role (Sprint 194, D1).
 */
export function toolGroupsFor(options: { browser: boolean; role?: boolean }): RitemarkToolGroup[] {
  return [
    ...(options.browser ? [BROWSER_TOOL_GROUP] : []),
    ...(boardToolsAvailable() ? [BOARD_TOOL_GROUP] : []),
    ...(deckToolsAvailable() ? [DECK_TOOL_GROUP] : []),
    ...(documentToolHost() ? [DOCUMENT_TOOL_GROUP] : []),
    ...(options.role && roleToolHost() ? [ROLES_TOOL_GROUP] : []),
  ];
}

/** Every group Ritemark can offer, whether or not this window offers it now (for recognising its tools by name). */
export function allRitemarkToolGroups(): RitemarkToolGroup[] {
  return [BROWSER_TOOL_GROUP, BOARD_TOOL_GROUP, DECK_TOOL_GROUP, DOCUMENT_TOOL_GROUP, ROLES_TOOL_GROUP];
}

/** The name Google's agent gives one of Ritemark's tools: `mcp_<server>_<tool>` (Sprint 180, run 04). */
export function agyToolName(group: RitemarkToolGroup, tool: string): string {
  return `mcp_${group.server}_${tool}`;
}

export function toolGroupById(id: string): RitemarkToolGroup | null {
  if (id === BROWSER_TOOL_GROUP.id) return BROWSER_TOOL_GROUP;
  if (id === BOARD_TOOL_GROUP.id) return BOARD_TOOL_GROUP;
  if (id === DECK_TOOL_GROUP.id) return DECK_TOOL_GROUP;
  if (id === DOCUMENT_TOOL_GROUP.id && documentToolHost()) return DOCUMENT_TOOL_GROUP;
  if (id === ROLES_TOOL_GROUP.id && roleToolHost()) return ROLES_TOOL_GROUP;
  return null;
}
