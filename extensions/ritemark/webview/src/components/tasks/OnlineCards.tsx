import type { BoardSnapshot } from '../../../../src/taskBoard/protocol'
import { Button } from '../ui/button'
import { notify } from './boardClient'

export function OnlineCards({ files }: { files: NonNullable<BoardSnapshot['online']> }) {
  return files.map(({ fileName, title }) => (
    <div key={fileName} className="mx-4 mb-2 rounded-lg border border-hairline bg-surface px-3 py-2">
      <Button
        type="button"
        variant="link"
        className="h-auto p-0 text-[13px]"
        onClick={() => notify({ type: 'board/open-card', fileName })}
      >
        {title}
      </Button>
      <div className="text-xs text-ink-muted">Kept online only.</div>
    </div>
  ))
}
