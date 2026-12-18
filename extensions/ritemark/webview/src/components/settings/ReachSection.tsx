/**
 * Sprint 186 R9 (PR 5b): Settings › AI accounts' "What each AI can use" and "Each AI's own" (Claude's agents and
 * commands, moved here from the Agents place, every row's actions kept). Words: the Experience lead, 9 December.
 * Sprint 198 PR 7 (#1241): the table is now per item, in `ReachTable.tsx`.
 */
import { useEffect, useMemo, useState } from 'react'
import type { AgentId } from '../../../../src/agent/types'
import { RUNTIME_ORDER } from '../../../../src/runtime/registry'
import type { EachAiOwnRowV1, ReachSettingsV1 } from '../../../../src/settings/reachSettings'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, MoreActionsTrigger } from '../ui/dropdown-menu'
import { Icon } from '../ui/Icon'
import { Input } from '../ui/input'
import { SegmentedControl } from '../ui/segmented-control'
import { Tooltip } from '../ui/tooltip'
import { SettingsGroup } from './SettingsRow'
import type { ReachColumnState } from '../../../../src/runtime/reachTable'
import { ReachTable } from './ReachTable'

export type EachAiOwnAction = 'open' | 'duplicate' | 'reveal' | 'trash' | 'moveScope' | 'launchChat'


/** A tool's description is written for the AI and can run long: the fold-out shows its first sentence, one line. */
export function firstSentence(text: string | undefined): string {
  if (!text) return ''
  const sentence = text.split(/(?<=[.!?])\s/)[0].trim()
  return sentence.length > 120 ? `${sentence.slice(0, 119).trimEnd()}…` : sentence
}

/** The table's cells and fold-out, from the host's data (pure, tested). */
export function reachCells(data: ReachSettingsV1, runtimeId: AgentId): { ritemark: number; project: number; own: number | null } {
  const reported = data.byRuntime[runtimeId]
  return {
    ritemark: data.ritemarkTools.length,
    project: data.projectSkills.length,
    // What the AI reported as its own; null = not known yet (it hasn't run here in this window)
    own: runtimeId === 'codex' ? null : reported ? reported.items.filter((item) => item.origin === 'ai-own').length : null,
  }
}

/** The columns: the model menu's order, without an AI Settings doesn't show (as AI accounts' own rows). */
export function reachColumns(shown: { gemini: boolean; opencode: boolean }): AgentId[] {
  return RUNTIME_ORDER.filter((id) => (id !== 'gemini' || shown.gemini) && (id !== 'opencode' || shown.opencode))
}

/** How old a reported list is, in words ("just now", "5 min ago", "2 h ago"). */
export function ageWords(at: number, now: number = Date.now()): string {
  const minutes = Math.floor(Math.max(0, now - at) / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes} min ago`
  return `${Math.floor(minutes / 60)} h ago`
}

export type EachAiOwnSort = 'name' | 'recent'

/** Search and sort show only past this many rows: with a few, they are two controls for nothing (the Experience lead). */
export const EACH_AI_OWN_SEARCH_FROM = 8

/** The place's search (name, id, path, description) and sort (name, recently modified), for Settings' rows. */
export function filterEachAiOwn(rows: EachAiOwnRowV1[], query: string, sort: EachAiOwnSort): EachAiOwnRowV1[] {
  const q = query.trim().toLowerCase()
  const kept = q
    ? rows.filter((row) => [row.name, row.id, row.displayPath, row.description].some((text) => (text || '').toLowerCase().includes(q)))
    : rows.slice()
  return kept.sort(sort === 'recent' ? (a, b) => (b.modifiedAt || 0) - (a.modifiedAt || 0) : (a, b) => a.name.localeCompare(b.name))
}

/** A row's tooltip, as the place's: its path, its description, and its warning. */
function rowTooltip(row: EachAiOwnRowV1): string {
  return [row.displayPath, row.description?.trim(), row.warn].filter(Boolean).join('\n')
}

/** How long a row made in the Toolbox flashes (the Experience lead: about 1.5 s). */
export const ROW_FLASH_MS = 1500

export function ReachSection({ data, shown, states = {}, onOpenFile, highlight, onHighlightDone, onAction }: {
  data: ReachSettingsV1 | null
  shown: { gemini: boolean; opencode: boolean }
  /** Sprint 198 PR 7: each column's AI as AI accounts sees it (on this computer, signed in). */
  states?: Partial<Record<AgentId, ReachColumnState>>
  /** "Open its file" under OpenCode's or Gemini's column. */
  onOpenFile?: (ai: AgentId) => void
  /** A row to scroll to and flash: an agent or command just made in the Toolbox. */
  highlight?: { filePath: string; at: number } | null
  /** Called once the flash ends, so coming back to AI accounts doesn't flash the row again (review of #1267). */
  onHighlightDone?: () => void
  onAction: (action: EachAiOwnAction, row: EachAiOwnRowV1) => void
}) {
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<EachAiOwnSort>('name')
  const rows = useMemo(() => (data ? filterEachAiOwn(data.eachAiOwn, query, sort) : []), [data, query, sort])
  const [flashing, setFlashing] = useState<string | null>(null)
  const hasHighlightRow = Boolean(highlight && data?.eachAiOwn.some((row) => row.filePath === highlight.filePath))
  useEffect(() => {
    // Once the row is in the data: clear a search that would hide it, scroll to it, flash it
    if (!highlight || !hasHighlightRow) return
    setQuery('')
    setFlashing(highlight.filePath)
    const frame = requestAnimationFrame(() => {
      document.querySelector(`[data-each-ai-own-file="${CSS.escape(highlight.filePath)}"]`)?.scrollIntoView({ block: 'center' })
    })
    const timer = setTimeout(() => { setFlashing(null); onHighlightDone?.() }, ROW_FLASH_MS)
    return () => { cancelAnimationFrame(frame); clearTimeout(timer) }
  }, [highlight, hasHighlightRow])
  if (!data) return null
  const columns = reachColumns(shown)

  return (
    <>
      <SettingsGroup>What each AI can use</SettingsGroup>
      <ReachTable data={data} columns={columns} states={states} onOpenFile={onOpenFile} />

      {/* The agents list under the table (the Experience lead on #1394: the table's group keeps "Each AI's own") */}
      <SettingsGroup>Each AI's agents</SettingsGroup>
      <div className="px-1" data-each-ai-own>
        <div className="flex items-center gap-2 py-1">
          <div className="flex-1 text-[12px] font-semibold text-[var(--r-ink-muted)]">Claude</div>
          {/* The place's search and sort, kept with the rows (review of #1266); only for a long list (the Experience lead) */}
          {data.eachAiOwn.length > EACH_AI_OWN_SEARCH_FROM && <>
          <Input
            aria-label="Search Claude's agents and commands"
            placeholder="Search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            className="h-7 w-40 text-[12px]"
            data-each-ai-own-search
          />
          <SegmentedControl
            aria-label="Sort Claude's agents and commands"
            value={sort}
            onValueChange={(value) => setSort(value === 'recent' ? 'recent' : 'name')}
            options={[{ value: 'name', label: 'Name' }, { value: 'recent', label: 'Recent' }]}
          />
          </>}
        </div>
        {data.eachAiOwn.length === 0 && <div className="py-1 text-[12px] text-[var(--r-ink-muted)]">No agents or commands of Claude's own here yet.</div>}
        {data.eachAiOwn.length > 0 && rows.length === 0 && <div className="py-1 text-[12px] text-[var(--r-ink-muted)]">Nothing matches “{query.trim()}”.</div>}
        {rows.map((row) => (
          <div
            key={row.filePath}
            data-each-ai-own-row={row.id}
            data-each-ai-own-file={row.filePath}
            data-flashing={flashing === row.filePath || undefined}
            className={`flex items-start gap-2 border-t border-[var(--r-hairline)] py-2 transition-colors duration-300 ${flashing === row.filePath ? 'bg-[color-mix(in_srgb,var(--r-accent)_12%,transparent)]' : ''}`}
          >
            {/* asChild: the name block itself is the flex child, so a long description truncates instead of pushing the buttons out */}
            <Tooltip label={<span className="whitespace-pre-line">{rowTooltip(row)}</span>} asChild>
              <div className="flex min-w-0 flex-1 items-start gap-2">
                {/* The place's row icon: an agent in its chosen colour (Sprint 134 R24), else muted; a command muted.
                    Centred on the name line, 8px from the name (the Experience lead) */}
                <span
                  aria-hidden
                  data-each-ai-own-icon={row.kind}
                  data-agent-color={row.color}
                  className="flex h-5 shrink-0 items-center"
                  style={{ color: row.color ? `var(--vscode-ritemark-agentColor\\.${row.color})` : 'var(--r-ink-muted)' }}
                >
                  <Icon name={row.kind === 'agent' ? 'robot' : 'command'} size={16} tone="inherit" />
                </span>
                <div className="min-w-0 flex-1">
                <div className="flex h-5 items-center gap-1.5 text-[13px] font-medium text-[var(--r-ink-strong)]">
                  <span className="truncate">{row.name}</span>
                  {/* The place's warning (a frontmatter problem), with its words */}
                  {row.warn && <span role="img" aria-label={row.warn} data-each-ai-own-warn className="shrink-0 text-[var(--r-warning)]"><Icon name="warning" size={14} /></span>}
                </div>
                <div className="truncate text-[12px] text-[var(--r-ink-muted)]">
                  {row.kind === 'agent' ? 'Agent' : 'Command'} · {row.scope === 'project' ? 'This project' : 'Yours'}{row.description ? ` · ${row.description}` : ''}
                </div>
                </div>
              </div>
            </Tooltip>
            <Tooltip label={`Opens ${row.name}'s file`}>
              <Button type="button" variant="ghost" size="compact" onClick={() => onAction('open', row)}>Open</Button>
            </Tooltip>
            {/* Fixed slot, empty for a command, so Open lines up in every row (the Experience lead) */}
            <div className="flex w-[6.5rem] shrink-0 justify-end" data-start-chat-slot>
              {row.kind === 'agent' && (
                <Tooltip label={`Starts a chat with ${row.name}`}>
                  <Button type="button" variant="outline" size="compact" onClick={() => onAction('launchChat', row)}>Start a chat</Button>
                </Tooltip>
              )}
            </div>
            <DropdownMenu>
              <MoreActionsTrigger label={`More actions for ${row.name}`} />
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onAction('duplicate', row)}>Duplicate</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onAction('moveScope', row)}>{row.scope === 'project' ? 'Move to yours' : 'Move to this project'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onAction('reveal', row)}>{data.revealLabel}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onAction('trash', row)}>Move to trash</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
      </div>
    </>
  )
}
