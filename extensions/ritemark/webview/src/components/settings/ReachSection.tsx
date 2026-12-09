/**
 * Sprint 186 R9 (PR 5b): Settings › AI accounts' "What each AI can use" and "Each AI's own" (Claude's agents and
 * commands, moved here from the Agents place, every row's actions kept). Words: the Experience lead, 9 December.
 */
import { useState } from 'react'
import { AGENTS, type AgentId } from '../../../../src/agent/types'
import { RUNTIME_ORDER } from '../../../../src/runtime/registry'
import type { EachAiOwnRowV1, ReachSettingsV1 } from '../../../../src/settings/reachSettings'
import { Button } from '../ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, MoreActionsTrigger } from '../ui/dropdown-menu'
import { Tooltip } from '../ui/tooltip'
import { ExternalLink, SettingsGroup } from './SettingsRow'

export type EachAiOwnAction = 'open' | 'duplicate' | 'reveal' | 'trash' | 'moveScope' | 'launchChat'

/** Where a column's own tools are managed when Ritemark can't read them (the Development manager, PR 5 planning). */
const MANAGE_URL: Partial<Record<AgentId, { label: string; url: string }>> = {
  codex: { label: 'Manage in ChatGPT', url: 'https://chatgpt.com/' },
  gemini: { label: 'Manage in Gemini', url: 'https://gemini.google.com/' },
}

interface FoldOut { row: 'ritemark' | 'project' | 'own'; runtimeId: AgentId }

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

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

export function ReachSection({ data, onAction }: { data: ReachSettingsV1 | null; onAction: (action: EachAiOwnAction, row: EachAiOwnRowV1) => void }) {
  const [open, setOpen] = useState<FoldOut | null>(null)
  if (!data) return null
  const toggle = (next: FoldOut) => setOpen((current) => (current && current.row === next.row && current.runtimeId === next.runtimeId ? null : next))
  const isOpen = (row: FoldOut['row'], runtimeId: AgentId) => open?.row === row && open.runtimeId === runtimeId
  const cell = (row: FoldOut['row'], runtimeId: AgentId, count: number, unit: string) => (
    <Button
      type="button"
      variant="ghost"
      size="compact"
      aria-expanded={isOpen(row, runtimeId)}
      data-reach-cell={`${row}:${runtimeId}`}
      onClick={() => toggle({ row, runtimeId })}
    >
      ✓ {plural(count, unit)}
    </Button>
  )
  const foldOutItems = (): Array<{ name: string; description?: string }> => {
    if (!open) return []
    if (open.row === 'ritemark') return data.ritemarkTools.map((tool) => ({ name: tool.name, description: tool.description }))
    if (open.row === 'project') return data.projectSkills.map((name) => ({ name }))
    return (data.byRuntime[open.runtimeId]?.items ?? []).filter((item) => item.origin === 'ai-own').map((item) => ({ name: item.name, description: item.description }))
  }
  const rowTitle = { ritemark: "Ritemark's tools", project: 'Skills in this project', own: 'Its own tools' } as const

  return (
    <>
      <SettingsGroup>What each AI can use</SettingsGroup>
      <div className="overflow-x-auto px-1" data-reach-table>
        {/* Fixed columns so the table fits Settings' column; the words wrap inside their cell */}
        <table className="w-full table-fixed border-collapse text-[13px]">
          <colgroup>
            <col className="w-[8.5rem]" />
            {RUNTIME_ORDER.map((id) => <col key={id} />)}
          </colgroup>
          <thead>
            <tr>
              <th className="py-1.5 pr-3 text-left font-medium text-[var(--r-ink-muted)]" scope="col"><span className="sr-only">What</span></th>
              {RUNTIME_ORDER.map((id) => (
                <th key={id} scope="col" className="px-2 py-1.5 text-left font-semibold text-[var(--r-ink-strong)]">{AGENTS[id].label}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {(['ritemark', 'project', 'own'] as const).map((row) => (
              <tr key={row} className="border-t border-[var(--r-hairline)]">
                <th scope="row" className="py-2 pr-3 text-left align-top font-medium text-[var(--r-ink-strong)]">{rowTitle[row]}</th>
                {RUNTIME_ORDER.map((id) => {
                  const cells = reachCells(data, id)
                  if (row === 'ritemark') return <td key={id} className="px-1 py-1.5 align-top">{cell(row, id, cells.ritemark, 'tool')}</td>
                  if (row === 'project') return <td key={id} className="px-1 py-1.5 align-top">{cell(row, id, cells.project, 'skill')}</td>
                  const manage = MANAGE_URL[id]
                  return (
                    <td key={id} className="px-1 py-1.5 align-top">
                      <div className="flex flex-col items-start gap-0.5">
                        {cells.own !== null
                          ? cell(row, id, cells.own, 'tool')
                          : id !== 'codex' && <span className="px-2 text-[12px] text-[var(--r-ink-muted)]">Not known yet. Start a chat with {AGENTS[id].label} here to see it.</span>}
                        {manage && <span className="min-w-0 max-w-full px-2"><ExternalLink url={manage.url} className="max-w-full whitespace-normal text-left">{manage.label} ↗</ExternalLink></span>}
                      </div>
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
        {open && (
          <div data-reach-foldout className="mt-2 rounded-md border border-[var(--r-hairline)] bg-[var(--r-surface-soft)] px-3 py-2">
            <div className="mb-1 text-[12px] font-semibold text-[var(--r-ink-strong)]">{rowTitle[open.row]} · {AGENTS[open.runtimeId].label}</div>
            <ul className="m-0 list-none p-0">
              {foldOutItems().map((item) => (
                <li key={item.name} className="truncate py-0.5 text-[12px]">
                  <span className="font-medium text-[var(--r-ink-strong)]">{item.name}</span>
                  {item.description && <span className="text-[var(--r-ink-muted)]"> · {firstSentence(item.description)}</span>}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      <SettingsGroup>Each AI's own</SettingsGroup>
      <div className="px-1" data-each-ai-own>
        <div className="py-1 text-[12px] font-semibold text-[var(--r-ink-muted)]">Claude</div>
        {data.eachAiOwn.length === 0 && <div className="py-1 text-[12px] text-[var(--r-ink-muted)]">No agents or commands of Claude's own here yet.</div>}
        {data.eachAiOwn.map((row) => (
          <div key={row.filePath} data-each-ai-own-row={row.id} className="flex items-start gap-2 border-t border-[var(--r-hairline)] py-2">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5 truncate text-[13px] font-medium text-[var(--r-ink-strong)]">
                {/* An agent's chosen colour, as its row in the Agents place drew it (Sprint 134 R24) */}
                {row.color && <span aria-hidden data-agent-color={row.color} className="inline-block size-2 shrink-0 rounded-full" style={{ background: `var(--vscode-ritemark-agentColor\\.${row.color})` }} />}
                <span className="truncate">{row.name}</span>
              </div>
              <div className="truncate text-[12px] text-[var(--r-ink-muted)]">
                {row.kind === 'agent' ? 'Agent' : 'Command'} · {row.scope === 'project' ? 'This project' : 'Yours'}{row.description ? ` · ${row.description}` : ''}
              </div>
            </div>
            <Tooltip label={`Opens ${row.name}'s file`}>
              <Button type="button" variant="ghost" size="compact" onClick={() => onAction('open', row)}>Open</Button>
            </Tooltip>
            {row.kind === 'agent' && (
              <Tooltip label={`Starts a chat with ${row.name}`}>
                <Button type="button" variant="outline" size="compact" onClick={() => onAction('launchChat', row)}>Start a chat</Button>
              </Tooltip>
            )}
            <DropdownMenu>
              <MoreActionsTrigger label={`More actions for ${row.name}`} />
              <DropdownMenuContent align="end">
                <DropdownMenuItem onSelect={() => onAction('duplicate', row)}>Duplicate</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onAction('moveScope', row)}>{row.scope === 'project' ? 'Move to yours' : 'Move to this project'}</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onAction('reveal', row)}>Show in Finder</DropdownMenuItem>
                <DropdownMenuItem onSelect={() => onAction('trash', row)}>Move to trash</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        ))}
      </div>
    </>
  )
}
