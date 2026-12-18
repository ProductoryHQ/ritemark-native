/**
 * Sprint 198 PR 7 (#1241, step 1): Settings › AI accounts › What each AI can use, as the concept's per-item table
 * (ritemark-dev product/design/experience/experiences/reach). Rows are what can be used; the columns are the AIs.
 * Ritemark reads what each AI has and never signs in to anyone's connectors; each AI manages its own, from the link
 * under its column. Below 480 px (or when the columns don't fit) it is one block per AI, with no horizontal scroll
 * (the Experience lead, 18 December). ✓ is drawn in ink: green is only the ready dot (greenIsTheReadyDot.test.ts).
 */
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { AGENTS, type AgentId } from '../../../../src/agent/types'
import { GROUP_TITLES, reachBlocks, reachLayout, reachTable, SHARED_TITLE, type ReachColumnFoot, type ReachColumnState, type ReachTableData, type ReachTableModel } from '../../../../src/runtime/reachTable'
import type { GeminiSettingsStatus } from '../../../../src/gemini/geminiSettingsTypes'
import { Button } from '../ui/button'
import { Icon } from '../ui/Icon'
import { Tooltip } from '../ui/tooltip'
import { claudeRow, chatgptRow, opencodeRow } from './AiAccountsSection'
import { geminiRow } from './geminiRow'
import type { CodexAuthStatus, SettingsData, TestResult } from './RitemarkSettings'
import { ExternalLink } from './SettingsRow'
import { ageWords } from './ReachSection'

/** Each column's state, from what AI accounts' rows already know (pure, tested). */
export function reachColumnStates(
  settings: Pick<SettingsData, 'componentStatus' | 'pending'> & Parameters<typeof opencodeRow>[0],
  codexAuth: CodexAuthStatus,
  codexSigningIn: boolean,
  gemini: GeminiSettingsStatus | null,
  testResults: Record<string, TestResult>,
): Record<AgentId, ReachColumnState> {
  const claude = settings.componentStatus.claudeCode
  const claudeState: ReachColumnState = settings.pending?.claudeCode ? 'checking'
    : claude.state === 'not-installed' ? 'not-installed'
    : claude.state === 'broken' ? 'broken'
    : claudeRow(claude).ready ? 'ready' : 'signed-out'
  const codexState: ReachColumnState = settings.pending?.codex && !codexSigningIn ? 'checking'
    : codexAuth.binaryMissing ? 'not-installed'
    : codexAuth.binaryBroken ? 'broken'
    : chatgptRow(codexAuth, codexSigningIn).ready ? 'ready' : 'signed-out'
  const geminiState: ReachColumnState = !gemini ? 'checking'
    // Each install state as AI accounts' row says it (review of #1394): fetched, refused or failed its check, missing
    : gemini.install.state === 'getting' ? 'getting'
    : gemini.install.state === 'refused' || gemini.install.state === 'check-failed' ? 'cant-start'
    : gemini.install.state !== 'installed' ? 'not-installed'
    : geminiRow(gemini).checking ? 'checking'
    : geminiRow(gemini).ready ? 'ready' : 'signed-out'
  return {
    'claude-code': claudeState,
    codex: codexState,
    gemini: geminiState,
    // OpenCode comes with Ritemark; it needs one of your API keys
    opencode: opencodeRow(settings as SettingsData, testResults).ready ? 'ready' : 'needs-key',
  }
}

/** What "Open its file" sends the host: only the AI's name; the host finds the file (review of #1394). */
export function openFileMessage(ai: AgentId): { type: 'reach:openFile'; ai: AgentId } {
  return { type: 'reach:openFile', ai }
}

/** A cell's mark: ✓ in ink, — muted, or nothing when the column's note says why it isn't known. */
function Mark({ has, ai }: { has: boolean | null | undefined; ai: string }) {
  if (has === true) {
    return (
      <span role="img" aria-label={`${ai}: yes`} data-reach-mark="yes" className="inline-flex text-[var(--r-ink-strong)]">
        <Icon name="check" size={14} tone="inherit" />
      </span>
    )
  }
  if (has === false) return <span role="img" aria-label={`${ai}: no`} data-reach-mark="no" className="text-[var(--r-ink-muted)]">—</span>
  return <span role="img" aria-label={`${ai}: not known`} data-reach-mark="unknown" />
}

/** Under each column: where that AI manages its own, and the commands it has that aren't rows. */
function Manage({ id, foot, fileFound, onOpenFile, short = false }: { id: AgentId; foot: ReachColumnFoot; fileFound: boolean; onOpenFile?: (ai: AgentId) => void; short?: boolean }) {
  const name = AGENTS[id].label
  const manage = foot.manage
  const link = (label: string, url: string) => (
    // Under a table column the heading names the AI, so it reads "Manage ↗" (the column is about 84 px)
    <ExternalLink url={url} label={label} tip={`Opens ${name}'s own page, where you add and turn off its skills and connectors`} className="whitespace-nowrap text-[12px]">
      {short ? 'Manage ↗' : `${label} ↗`}
    </ExternalLink>
  )
  let control: ReactNode
  if (manage.kind === 'link') control = link(manage.label, manage.url)
  else if (fileFound) {
    control = (
      <Tooltip label={`Opens ${name}'s settings file in Ritemark, where its own servers are`}>
        <Button type="button" variant="link" size="sm" aria-label={`Open ${name}'s file`} onClick={() => onOpenFile?.(id)} className="h-auto whitespace-nowrap p-0 text-[12px]">
          {manage.label}
        </Button>
      </Tooltip>
    )
  } else if (manage.fallback) control = link(manage.fallback.label, manage.fallback.url)
  // No file and nowhere else to go: plain words, not a faded link (the Experience lead, #1394). Ritemark never makes one.
  else control = <span data-reach-no-file className="whitespace-nowrap text-[12px] text-[var(--r-ink-muted)]">No file yet</span>
  return (
    <div className={`flex flex-col gap-0.5 ${short ? 'items-center' : 'items-start'}`} data-reach-manage={id}>
      {control}
      {foot.extras > 0 && <span data-reach-extras className="whitespace-nowrap text-[11px] text-[var(--r-ink-muted)]">and {foot.extras} command{foot.extras === 1 ? '' : 's'}</span>}
    </div>
  )
}

/** A block's row: its name and where it comes from, no mark (the block says whose it is). */
function Row({ row }: { row: ReachTableModel['groups'][number]['rows'][number] }) {
  return (
    <div data-reach-row={row.key} className="border-t border-[var(--r-hairline)] py-1 first:border-t-0">
      <div className="truncate text-[13px] font-medium text-[var(--r-ink-strong)]">{row.name}</div>
      <div data-reach-source className="truncate text-[12px] text-[var(--r-ink-muted)]">{row.source}</div>
    </div>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <span data-reach-note className="block text-[11px] font-normal leading-[14px] text-[var(--r-ink-muted)]">{children}</span>
}

export function ReachTable({ data, columns, states, onOpenFile, initialWidth = 0 }: {
  data: ReachTableData & { opencodeFileFound?: boolean; geminiFileFound?: boolean }
  columns: AgentId[]
  states: Partial<Record<AgentId, ReachColumnState>>
  /** "Open its file" under OpenCode's or Gemini's column: the host finds the file by the AI. */
  onOpenFile?: (ai: AgentId) => void
  /** The width before it is measured (a test draws it at a width). */
  initialWidth?: number
}) {
  const ref = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(initialWidth)
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    setWidth(element.clientWidth)
    const observer = new ResizeObserver(() => setWidth(element.clientWidth))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const model: ReachTableModel = reachTable(data, columns, states)
  const fileFound = (id: AgentId) => Boolean(id === 'opencode' ? data.opencodeFileFound : id === 'gemini' ? data.geminiFileFound : false)
  const layout = reachLayout(width, columns.length)
  const blocks = reachBlocks(model)
  // The narrow layout says so when the project has no skills at all (review 2 of #1394)
  const noProjectSkills = model.groups.find((g) => g.id === 'project')?.rows.length === 0
  const age = (id: AgentId) => {
    const reported = data.byRuntime[id]
    // Not for an AI that can't start here: its last chat isn't what it has now (review 2 of #1394)
    return reported && model.feet[id]?.canRun !== false ? `Read from its last chat here, ${ageWords(reported.at)}` : undefined
  }

  return (
    <div ref={ref} data-reach-table data-reach-layout={layout} className={layout === 'blocks' ? 'reach-blocks px-1' : 'reach-table px-1'}>
      <p className="mb-2 mt-0 text-[12px] text-[var(--r-ink-muted)]">Ritemark reads this from each AI. Connectors in your Claude or ChatGPT account stay with that AI.</p>
      {layout === 'table' ? (
        <table className="w-full table-auto border-collapse text-[13px]">
          <thead>
            <tr className="border-b border-[var(--r-hairline)]">
              <th scope="col" className="py-1.5 pr-3 text-left align-bottom text-[12px] font-medium text-[var(--r-ink-muted)]">In this project</th>
              {columns.map((id) => (
                <th key={id} scope="col" data-reach-column={id} className="w-[84px] px-1 py-1.5 text-center align-bottom font-semibold text-[var(--r-ink-strong)]">
                  {AGENTS[id].label}
                  {model.feet[id]?.note && <Note>{model.feet[id]!.note}</Note>}
                </th>
              ))}
            </tr>
          </thead>
          {model.groups.map((group) => (
            <tbody key={group.id} data-reach-group={group.id}>
              <tr>
                <th scope="colgroup" colSpan={columns.length + 1} className="pb-1 pt-3 text-left text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--r-ink-muted)]">
                  {group.title}
                </th>
              </tr>
              {/* With a sign-in line in the group, it says it alone; never "none found" beside it (review 2 of #1394) */}
              {group.rows.length === 0 && !(group.id === 'own' && columns.some((id) => model.feet[id]?.signIn)) && (
                <tr><td colSpan={columns.length + 1} data-reach-empty className="pb-2 text-[12px] text-[var(--r-ink-muted)]">{group.id === 'project' ? 'No skills in .agents/skills here yet.' : 'No skills or connectors of their own found yet.'}</td></tr>
              )}
              {/* An AI signed out whose own list only a signed-in start gives: say how to see it (the Experience lead, #1394) */}
              {group.id === 'own' && columns.filter((id) => model.feet[id]?.signIn).map((id) => (
                <tr key={`sign-in:${id}`}><td colSpan={columns.length + 1} data-reach-sign-in={id} className="pb-1 text-[12px] text-[var(--r-ink-muted)]">{model.feet[id]!.signIn}</td></tr>
              ))}
              {group.rows.map((row) => (
                <tr key={row.key} data-reach-row={row.key} className="border-t border-[var(--r-hairline)]">
                  <th scope="row" className="py-1.5 pr-3 text-left align-middle font-normal">
                    <span className="block font-medium text-[var(--r-ink-strong)]">{row.name}</span>
                    <span data-reach-source className="block text-[12px] text-[var(--r-ink-muted)]">{row.source}</span>
                  </th>
                  {columns.map((id) => (
                    <td key={id} className="px-1 py-1.5 text-center align-middle"><Mark has={row.has[id]} ai={AGENTS[id].label} /></td>
                  ))}
                </tr>
              ))}
            </tbody>
          ))}
          <tfoot>
            <tr className="border-t border-[var(--r-hairline)]">
              <td className="py-2 pr-3" />
              {columns.map((id) => (
                <td key={id} className="px-1 py-2 text-center align-top">
                  <div className="flex justify-center"><Manage short id={id} foot={model.feet[id]!} fileFound={fileFound(id)} onOpenFile={onOpenFile} /></div>
                </td>
              ))}
            </tr>
          </tfoot>
        </table>
      ) : (
        // Below the breakpoint: what every AI here shares, once, then one short block per AI (the Experience lead, #1394)
        <div className="flex flex-col gap-3">
          {(blocks.shared.length > 0 || noProjectSkills) && (
            <section data-reach-shared className="rounded-md border border-[var(--r-hairline)] px-3 py-2">
              <h4 className="m-0 text-[13px] font-semibold text-[var(--r-ink-strong)]">{SHARED_TITLE}</h4>
              {blocks.shared.map((group) => (
                <div key={group.id} data-reach-group={group.id}>
                  <div className="pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--r-ink-muted)]">{group.title}</div>
                  {group.rows.map((row) => <Row key={row.key} row={row} />)}
                </div>
              ))}
              {noProjectSkills && (
                <div data-reach-group="project">
                  <div className="pb-0.5 pt-2 text-[11px] font-semibold uppercase tracking-[0.5px] text-[var(--r-ink-muted)]">{GROUP_TITLES.project}</div>
                  <div data-reach-empty className="text-[12px] text-[var(--r-ink-muted)]">No skills in .agents/skills here yet.</div>
                </div>
              )}
            </section>
          )}
          {columns.map((id) => {
            const block = blocks.perAi[id]
            return (
              <section key={id} data-reach-block={id} className="rounded-md border border-[var(--r-hairline)] px-3 py-2">
                <h4 className="m-0 text-[13px] font-semibold text-[var(--r-ink-strong)]">{AGENTS[id].label}</h4>
                {block?.note && <Note>{block.note}</Note>}
                {model.feet[id]?.signIn && <div data-reach-sign-in={id} className="pt-0.5 text-[12px] text-[var(--r-ink-muted)]">{model.feet[id]!.signIn}</div>}
                {block?.rows.map((row) => <Row key={row.key} row={row} />)}
                {block?.empty && <div data-reach-empty className="pt-1 text-[12px] text-[var(--r-ink-muted)]">No skills or connectors of its own found yet.</div>}
                <div className="mt-2"><Manage id={id} foot={model.feet[id]!} fileFound={fileFound(id)} onOpenFile={onOpenFile} /></div>
              </section>
            )
          })}
        </div>
      )}
      {/* What a blank and a — mean, on one line (the Experience lead, #1394); only the table draws marks (review 2) */}
      {layout === 'table' && (
        <p data-reach-key className="mb-0 mt-2 text-[12px] text-[var(--r-ink-muted)]">
          {columns.some((id) => model.feet[id]?.unknown) ? "A blank means Ritemark can't tell yet. " : ''}— means it doesn't have it. Ritemark never signs in for you.
        </p>
      )}
      {columns.some((id) => age(id)) && (
        <p className="mb-0 mt-2 text-[12px] text-[var(--r-ink-muted)]">
          {columns.flatMap((id) => { const words = age(id); return words ? [`${AGENTS[id].label}: ${words}.`] : [] }).join(' ')}
        </p>
      )}
    </div>
  )
}
