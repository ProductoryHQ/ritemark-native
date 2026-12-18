import { useState, useEffect, useCallback, useReducer, useRef } from 'react'
import { setCommentRoles } from './extensions/comment/commentRoles'
import { setTableHandlesEnabled } from './extensions/tables/TableHandles'
import { setPictureEditorEnabled } from './extensions/pictures/pictureCommands'
import {
  getDocumentSyncBootstrap,
  onMessage,
  sendDocumentMessage,
  sendToExtension,
  onInternalEvent,
  InternalEvent,
} from './bridge'
import { Editor, getSelectionHTML } from './components/Editor'
import { editorTurndownService, preprocessTableHTML } from './utils/editorMarkdown'
import { SpreadsheetViewer } from './components/SpreadsheetViewer'
import { PDFViewer } from './components/viewers/PDFViewer'
import { signedChipWords } from './components/SignedChip'
import { DocumentHeader, PropertiesModal, ExportMenu, SyncActionButton } from './components/header'
import { VoiceDictationButton } from './components/VoiceDictationButton'
import { dictationTargetsDocument } from './hooks/dictationOwner'
import { CardHead, CardStrip } from './components/tasks/CardPage'
import { DeckView } from './components/decks/DeckView'
import { ThemeTab } from './components/decks/theme/ThemeTab'
import { AboutProjectNote } from './components/AboutProjectNote'
import { startBoard, useBoardSnapshot } from './components/tasks/boardClient'
import { CommentsMenuButton } from './components/header/CommentsMenuButton'
import type { GoogleDocsAction, GoogleDocsProjection } from './components/header/googleDocsMenu'
import { PropertiesSidePanel } from './components/properties'
import { AgentConfiguratorPanel } from './components/agent'
import type { AgentFrontmatter, AgentSkill } from './components/agent'
import { FindBar } from './components/FindBar'
import { decodeFindOpen, type FindRequest } from './utils/findRequest'
import { dictationPlaceholderPos } from './extensions/DictationPlaceholder'
import { dictatedEditorText } from './extensions/dictatedEditorText'
import { InlineTableOfContents } from './components/InlineTableOfContents'
import { inlineMermaidDiagramsForExport } from './lib/mermaidExport'
import { inlineSvgImagesForExport } from './lib/svgRasterExport'
import { prepareMathForExport } from './lib/mathExport'
import { writeClipboard } from './lib/clipboard'
import { usePageDrawn } from './lib/pageDrawn'
import { getHeadings } from './lib/headingUtils'
import type { Heading } from './lib/headingUtils'
import { marked } from 'marked'
import type { EditorSelection } from './types/editor'
import type { Editor as TipTapEditor } from '@tiptap/react'
import type { DocumentProperties } from './components/properties'
import { DocumentConflictDialog, ParagraphConflictDialog } from './components/dialogs/DocumentConflictDialog'
import { paragraphReviewWords } from './components/dialogs/paragraphReviewWords'
import type { DocumentSyncAction } from './components/header/DocumentSyncAction'
import type { DocumentApplyTarget } from './types/documentSync'
import {
  initialDocumentViewSyncState,
  reduceDocumentViewSync,
  selectDocumentSyncAction,
} from './documentSyncReducer'
import { canonicalMarkdownProjection } from './editorValueReconciliation'
import {
  isDocumentHostMessage,
  type DocumentEditPayload,
  type DocumentParagraphAction,
  type DocumentRenderPayload,
} from '../../src/editorSync/protocol'
import { canonicalJson } from '../../src/editorSync/state'
import { onDocChanged } from './lib/docChange'
import { setDictationSystemLanguage } from './components/dictationLanguage'
import { SEND_AT_ONCE_VALUE, setSendAtOnceFromHost } from './components/comment/sendAtOnce'
import { DocumentSettleWaiters, provideDocumentSettled } from './lib/documentSettled'

// Word documents open in the Office preview bundle (Sprint 124), not here.
type FileType = 'markdown' | 'csv' | 'xlsx' | 'pdf'
type SidePanel = 'none' | 'toc' | 'properties' | 'agent'

// Minimum container width (px) at which the inline ToC panel is shown.
// Tunable in T7 during live testing.

// Feature flags sent from extension
interface Features {
  voiceDictation: boolean
  markdownExport: boolean
  saveAsMarkdownFromPreview: boolean
  commentCallouts?: boolean
  /** Experience 48: the table's own handles (the `table-handles` kill switch), read once into `setTableHandlesEnabled`. */
  tableHandles?: boolean
  /** Experience 49: the picture's own tools (the `picture-editor` kill switch), read into `setPictureEditorEnabled`. */
  pictureEditor?: boolean
}

function App() {
  const documentSyncRef = useRef(getDocumentSyncBootstrap())
  const documentSync = documentSyncRef.current
  const [content, setContent] = useState<string>('')
  const [fileType, setFileType] = useState<FileType>('markdown')
  const [filename, setFilename] = useState<string>('')
  const [encoding, setEncoding] = useState<string | undefined>()
  const [sizeBytes, setSizeBytes] = useState<number | undefined>()
  const [xlsxLoad, setXlsxLoad] = useState<{ id: number; pendingEdits: unknown[]; editable: boolean }>({ id: 0, pendingEdits: [], editable: true })
  const [workerSrc, setWorkerSrc] = useState<string | undefined>()
  const [workerSource, setWorkerSource] = useState<string | undefined>()
  const [signatureState, setSignatureState] = useState<'verified' | 'changed' | undefined>()
  const [signatureFrom, setSignatureFrom] = useState<'phone' | 'computer' | undefined>()
  const [properties, setProperties] = useState<DocumentProperties>({})
  const [_hasProperties, setHasProperties] = useState(false)
  const [isReady, setIsReady] = useState(false)
  usePageDrawn(isReady) // Sprint 152, PR 3: the shell's loading look stays until the document is drawn
  const [imageMappings, setImageMappings] = useState<Record<string, string>>({})
  const [features, setFeatures] = useState<Features>({
    voiceDictation: false,
    markdownExport: false,
    saveAsMarkdownFromPreview: false
  })

  // Track selection for AI tool execution
  const [selection, setSelection] = useState<EditorSelection | null>(null)

  // Editor ref for tool execution
  const editorRef = useRef<TipTapEditor | null>(null)

  // UI state
  const [showPropertiesModal, setShowPropertiesModal] = useState(false)
  const [showExportMenu, setShowExportMenu] = useState(false)
  // Sprint 134 (R8): the note on About this project while the project's own CLAUDE.md lacks the line
  const [aboutNote, setAboutNote] = useState<'hidden' | 'shown' | 'adding'>('hidden')
  const exportButtonRef = useRef<HTMLElement | null>(null)
  // Google Docs publishing (Sprint 119): the host owns the link; this view
  // only renders its projection and sends intent.
  const [googleDocs, setGoogleDocs] = useState<GoogleDocsProjection | null>(null)

  // Task card page (Sprint 130, design.md §5): the card's strip and head come
  // from the board, the body is this document.
  const [cardMode, setCardMode] = useState<{ cardId: string } | null>(null)
  // Sprint 157: a deck (`.rtms`, or an older `.deck.md`) shown as a deck (the host decides: the flag, the name, the deck version).
  const [deckMode, setDeckMode] = useState(false)
  // Sprint 162 PR 2: a theme in the project's Slide library, shown as the theme's own tab (the host decides).
  const [themeMode, setThemeMode] = useState(false)
  const boardSnapshot = useBoardSnapshot()
  const cardPageOn = cardMode !== null
  useEffect(() => {
    if (cardPageOn) startBoard('page')
  }, [cardPageOn])

  // Agent mode state
  const [isAgentMode, setIsAgentMode] = useState(false)
  const [agentFrontmatter, setAgentFrontmatter] = useState<AgentFrontmatter>({})
  const [agentFlows, setAgentFlows] = useState<string[]>([])
  const [agentSkills, setAgentSkills] = useState<AgentSkill[]>([])

  // Side panel state — TOC and Properties share the same slot
  const [activePanel, setActivePanel] = useState<SidePanel>(() => {
    try {
      const stored = localStorage.getItem('ritemark.activePanel')
      if (stored === 'toc' || stored === 'properties') return stored
      // Migrate from old inlineTocEnabled preference
      const oldPref = localStorage.getItem('ritemark.inlineTocEnabled')
      if (oldPref === 'true') return 'toc'
    } catch { /* ignore */ }
    return 'none'
  })

  // Find bar state
  const [showFindBar, setShowFindBar] = useState(false)
  // Sprint 148 (R9): the words and match a search result opened the find bar with; null when ⌘F opened it.
  const [findRequest, setFindRequest] = useState<FindRequest | null>(null)

  const contentsButtonRef = useRef<HTMLButtonElement>(null)

  // Inline ToC state
  const editorScrollRef = useRef<HTMLDivElement>(null)
  const flexWrapperRef = useRef<HTMLDivElement>(null)
  const [activeHeadingPos, setActiveHeadingPos] = useState<number | null>(null)
  const [headings, setHeadings] = useState<Heading[]>([])
  // Flag flipped when handleEditorReady fires so effects depending on
  // editorRef.current actually re-run (ref mutations don't trigger re-renders).
  const [editorReady, setEditorReady] = useState(false)
  // inlineTocEnabled is now derived from activePanel (see side panel state above)

  // One revision-aware document channel replaces the former load/change/refresh
  // booleans. The action is rendered only for a real conflict or apply failure.
  const currentRevisionRef = useRef(0)
  const clientSequenceRef = useRef(0)
  const pendingClientSequenceRef = useRef<number | undefined>()
  // Sprint 185: who waits for the host to have this view's last edit (a comment sent at once)
  const settleWaitersRef = useRef(new DocumentSettleWaiters())
  const inFlightEditRef = useRef<DocumentEditPayload | undefined>()
  const queuedEditRef = useRef<DocumentEditPayload | undefined>()
  const contentRef = useRef('')
  const propertiesRef = useRef<DocumentProperties>({})
  const syncTargetRef = useRef<DocumentApplyTarget | undefined>()
  const [syncTarget, setSyncTarget] = useState<DocumentApplyTarget | undefined>()
  const [documentViewSync, dispatchDocumentViewSync] = useReducer(
    reduceDocumentViewSync,
    initialDocumentViewSyncState,
  )
  const [showConflictDialog, setShowConflictDialog] = useState(false)
  // Sprint 145 R1 (#588): Review changes for the places both the person and a writer changed, one at a time.
  const [showParagraphDialog, setShowParagraphDialog] = useState(false)
  const [paragraphTotal, setParagraphTotal] = useState(0)

  const postDocumentEdit = useCallback((payload: DocumentEditPayload) => {
    if (!documentSync) return
    clientSequenceRef.current += 1
    pendingClientSequenceRef.current = clientSequenceRef.current
    inFlightEditRef.current = payload
    sendDocumentMessage({
      type: 'document:edit',
      ...documentSync,
      basedOnRevision: currentRevisionRef.current,
      clientSequence: clientSequenceRef.current,
      payload,
    })
  }, [documentSync])

  useEffect(() => {
    const applyRenderPayload = (payload: DocumentRenderPayload) => {
      contentRef.current = payload.content
      setContent(payload.content)
      setFileType(payload.fileType)
      setFilename(payload.filename)
      if (payload.fileType === 'csv') {
        setSizeBytes(payload.sizeBytes)
        return
      }
      propertiesRef.current = payload.properties as DocumentProperties
      setProperties(payload.properties as DocumentProperties)
      setHasProperties(payload.hasProperties)
      setSignatureState(payload.signatureState)
      setSignatureFrom(payload.signatureFrom)
      setImageMappings(payload.imageMappings)
      setDictationSystemLanguage(payload.systemLanguage)
      setSendAtOnceFromHost(payload.commentSendAtOnce)
      // Sprint 186 R8: the team, for `@writer` in a comment
      setCommentRoles(payload.commentRoles)
      // Before the editor is made: it reads the switch then.
      setTableHandlesEnabled(payload.features.tableHandles !== false)
      setPictureEditorEnabled(payload.features.pictureEditor !== false)
      setFeatures({
        voiceDictation: payload.features.voiceDictation,
        markdownExport: payload.features.markdownExport,
        saveAsMarkdownFromPreview: payload.features.saveAsMarkdownFromPreview ?? false,
        commentCallouts: payload.features.commentCallouts,
      })
      const nextCard = payload.cardMode ?? null
      setCardMode((current) => (nextCard && current?.cardId === nextCard.cardId ? current : nextCard))
      setDeckMode(payload.deckMode === true)
      setThemeMode(payload.themeMode === true)
      if (payload.isAgentMode) {
        setIsAgentMode(true)
        setAgentFrontmatter((payload.agentFrontmatter as AgentFrontmatter) || {})
        setAgentFlows(payload.agentFlows || [])
        setAgentSkills((payload.agentSkills as AgentSkill[]) || [])
        setActivePanel('agent')
      }
    }

    const unsubscribe = onMessage((message) => {
      if (documentSync && isDocumentHostMessage(message)) {
        if (message.uri !== documentSync.uri
          || message.documentSessionId !== documentSync.documentSessionId
          || message.viewEpoch !== documentSync.viewEpoch) return

        if (message.type === 'document:update') {
          if (message.revision < currentRevisionRef.current) return
          dispatchDocumentViewSync(message)
          const optimisticEditPending = pendingClientSequenceRef.current !== undefined || queuedEditRef.current !== undefined
          const payloadMatchesOptimisticView = canonicalMarkdownProjection(message.payload.content) === canonicalMarkdownProjection(contentRef.current)
            && (message.payload.fileType === 'csv'
              || canonicalJson(message.payload.properties) === canonicalJson(propertiesRef.current))
          if (optimisticEditPending && !payloadMatchesOptimisticView) return
          // Outgoing edits may only name a revision whose payload this view
          // actually owns. A preceding sync-state message proves host state,
          // not visible application.
          currentRevisionRef.current = message.revision
          const target = { revision: message.revision, payloadHash: message.payloadHash, ...(message.reason === 'merge' ? { undoable: true } : {}) }
          syncTargetRef.current = target
          setSyncTarget(target)
          applyRenderPayload(message.payload)
          setIsReady(true)
        } else if (message.type === 'document:sync-state') {
          dispatchDocumentViewSync(message)
          if (message.state === 'synced') setShowConflictDialog(false)
        } else if (message.type === 'document:edit-result') {
          dispatchDocumentViewSync(message)
          // A late/duplicate result for an older optimistic edit must not clear
          // or replay the currently in-flight edit.
          if (pendingClientSequenceRef.current !== message.clientSequence) return
          pendingClientSequenceRef.current = undefined
          inFlightEditRef.current = undefined
          if (message.status === 'rejected') {
            queuedEditRef.current = undefined
          } else {
            if (message.status === 'accepted') {
              // The optimistic payload already visible in this view now owns
              // the accepted canonical revision.
              currentRevisionRef.current = Math.max(currentRevisionRef.current, message.revision)
            }
            const queued = queuedEditRef.current
            queuedEditRef.current = undefined
            // Never replay a stale full-document payload against a newer
            // revision: doing so can silently overwrite an external change.
            const nextEdit = message.status === 'accepted' ? queued : undefined
            if (nextEdit) postDocumentEdit(nextEdit)
          }
          // Sprint 185: a comment sent at once waits for the host to have it
          settleWaitersRef.current.result(message.clientSequence, message.status === 'accepted')
        } else {
          dispatchDocumentViewSync(message)
          // #454: the person chose Review changes in Ritemark's notification.
          if (message.type === 'document:conflict' && message.openReview) setShowConflictDialog(true)
          // The person chose Review changes in Ritemark's notification for a merged paragraph.
          if (message.type === 'document:paragraphs' && message.openReview && message.items.length) {
            setParagraphTotal(message.items.length)
            setShowParagraphDialog(true)
            scrollToParagraph(message.items[0].mine)
          }
        }
        return
      }

      switch (message.type) {
        // Sprint 134 (R8): File ▸ Share
        case 'share:open':
          setShowExportMenu(true)
          return
        // Sprint 148 (R9): a search result opened this document; its find bar opens on the match. The find bar
        // only: nothing in the document is read, changed or sent.
        case 'find:top':
          setFindRequest(null)
          setShowFindBar(false)
          document.querySelector('.ProseMirror > :first-child')?.scrollIntoView({ block: 'start' })
          return
        case 'find:open': {
          const request = decodeFindOpen(message, Date.now())
          if (!request) return
          setFindRequest(request)
          setShowFindBar(true)
          return
        }
        // Sprint 134 (R8): the host says whether About this project shows its note
        case 'about:note':
          setAboutNote(message.show === true ? 'shown' : 'hidden')
          return
        // Sprint 185: "Send to Claude now", changed in another editor or window
        case SEND_AT_ONCE_VALUE:
          setSendAtOnceFromHost(message.value)
          return
        case 'load':
          setContent(message.content as string)
          // Sprint 158 (#711): a workbook's load is numbered and carries the edits the host holds unsaved
          if (message.fileType === 'xlsx') {
            setXlsxLoad({
              id: typeof message.loadId === 'number' ? message.loadId : 0,
              pendingEdits: Array.isArray(message.pendingEdits) ? (message.pendingEdits as unknown[]) : [],
              // an older host sends no `editable`: it takes edits, as before the flag
              editable: message.editable !== false,
            })
          }
          setFileType((message.fileType as FileType) || 'markdown')
          setFilename((message.filename as string) || '')
          setEncoding(message.encoding as string | undefined)
          setSizeBytes(message.sizeBytes as number | undefined)
          if (message.workerSrc) setWorkerSrc(message.workerSrc as string)
          if (message.workerSource) setWorkerSource(message.workerSource as string)
          setProperties((message.properties as DocumentProperties) || {})
          setHasProperties(message.hasProperties as boolean || false)
          setSignatureState(message.signatureState as 'verified' | 'changed' | undefined)
          setSignatureFrom(message.signatureFrom as 'phone' | 'computer' | undefined)
          setImageMappings((message.imageMappings as Record<string, string>) || {})
          setTableHandlesEnabled((message.features as Features | undefined)?.tableHandles !== false)
          setPictureEditorEnabled((message.features as Features | undefined)?.pictureEditor !== false)
          setFeatures((message.features as Features) || {
            voiceDictation: false,
            markdownExport: false,
            saveAsMarkdownFromPreview: false
          })
          setCardMode((message.cardMode as { cardId: string } | undefined) ?? null)
          setDeckMode(message.deckMode === true)
          setThemeMode(message.themeMode === true)
          if (message.isAgentMode) {
            setIsAgentMode(true)
            setAgentFrontmatter((message.agentFrontmatter as AgentFrontmatter) || {})
            setAgentFlows((message.agentFlows as string[]) || [])
            setAgentSkills((message.agentSkills as AgentSkill[]) || [])
            setActivePanel('agent')
          }
          setIsReady(true)
          break

        case 'ai-widget':
          // Handle AI tool execution from AI panel
          const toolName = message.toolName as string
          const args = message.args as Record<string, unknown>
          const toolSelection = message.selection as EditorSelection | undefined
          handleToolCall(toolName, args, toolSelection)
          break

        case 'dictation:transcription': {
          if (!dictationTargetsDocument()) break
          // Insert the text where the dictation note is (the user may be working
          // elsewhere meanwhile), or at the cursor. The note moves on after it.
          const transcribedText = message.text as string
          const editor = editorRef.current
          if (transcribedText && editor) {
            const at = dictationPlaceholderPos(editor.state)
            // #1237: a space in front when the words would otherwise touch the text before them
            const text = dictatedEditorText(editor.state.doc, at ?? editor.state.selection.from, transcribedText)
            if (!text) break
            if (at === null) {
              editor.chain().focus().insertContent(text).run()
            } else {
              editor.chain().insertContentAt(at, text, { updateSelection: false }).run()
            }
          }
          break
        }

        case 'comment/roles':
          setCommentRoles(message.roles)
          break
        case 'agentFlowsUpdated':
          setAgentFlows((message.flows as string[]) || [])
          break

        case 'google-docs/projection':
          setGoogleDocs((message.projection as GoogleDocsProjection) ?? null)
          break
      }
    })

    // Listen for internal webview events (dictation state changes)
    // These events coordinate UI between components without involving extension
    onInternalEvent((event: InternalEvent) => {
      switch (event.type) {
        case 'dictation:placeholder': {
          // The dictation state changed: show its note at the cursor. A
          // decoration, not text, so autosave never writes it (Sprint 129 R12).
          const text = (event.data as { text?: string } | undefined)?.text
          if (editorRef.current && text) {
            editorRef.current.commands.showDictationPlaceholder(text)
          }
          break
        }

        case 'dictation:placeholder-clear':
          // Dictation ended or stopped with a problem
          editorRef.current?.commands.clearDictationPlaceholder()
          break
      }
    })

    if (documentSync) {
      sendDocumentMessage({ type: 'document:ready', ...documentSync })
    } else {
      sendToExtension('ready', {})
    }
    return unsubscribe
  }, [documentSync, postDocumentEdit])

  // CMD+F keyboard shortcut to open find bar (or advance to next match if already open)
  // Only intercept in markdown mode — let PDF/DOCX/Spreadsheet viewers handle their own find
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (fileType !== 'markdown') return
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key === 'f') {
        e.preventDefault()
        e.stopPropagation()
        if (showFindBar && editorRef.current) {
          // Already open: cycle to next match
          editorRef.current.commands.nextSearchResult()
        } else {
          setFindRequest(null)
          setShowFindBar(true)
        }
      }
    }
    window.addEventListener('keydown', handleKeyDown, true) // capture phase
    return () => window.removeEventListener('keydown', handleKeyDown, true)
  }, [showFindBar, fileType])

  // Handle tool calls from AI panel
  const handleToolCall = useCallback((
    toolName: string,
    args: Record<string, unknown>,
    toolSelection?: EditorSelection
  ) => {
    if (!editorRef.current) return

    const editor = editorRef.current
    // Use selection from AI panel or fall back to current selection
    const sel = toolSelection || selection

    switch (toolName) {
      case 'rephraseText':
        // Apply rephrase directly to selection
        if (sel && !sel.isEmpty) {
          const newText = args.newText as string
          editor.chain()
            .focus()
            .insertContentAt({ from: sel.from, to: sel.to }, newText)
            .run()
        }
        break

      case 'findAndReplaceAll':
        // Simple find/replace
        const searchPattern = args.searchPattern as string
        const replacement = args.replacement as string
        const currentContent = editor.getText()
        const regex = new RegExp(searchPattern, 'gi')
        const matches = currentContent.match(regex)

        if (matches && matches.length > 0) {
          // Get HTML, replace, set back
          const html = editor.getHTML()
          const newHtml = html.replace(regex, replacement)
          editor.commands.setContent(newHtml, { emitUpdate: false })
        }
        break

      case 'insertText':
        const position = args.position as { type: string; location?: string; anchor?: string; placement?: string } | undefined
        const insertContent = args.content as string

        if (!insertContent) break

        let insertPos: number

        if (!position || position.type === 'absolute') {
          // Default to end if position not specified
          if (position?.location === 'start') {
            insertPos = 1
          } else {
            // End of document
            insertPos = editor.state.doc.content.size - 1
          }
        } else if (position.type === 'selection') {
          insertPos = editor.state.selection.from
        } else if (position.type === 'relative' && position.anchor) {
          // Find anchor text in document
          const docText = editor.getText()
          const anchorIndex = docText.indexOf(position.anchor)
          if (anchorIndex !== -1) {
            if (position.placement === 'before') {
              insertPos = anchorIndex + 1 // +1 for doc offset
            } else {
              insertPos = anchorIndex + position.anchor.length + 1
            }
          } else {
            // Anchor not found, insert at end
            insertPos = editor.state.doc.content.size - 1
          }
        } else {
          // Fallback: insert at end
          insertPos = editor.state.doc.content.size - 1
        }

        // Convert markdown to HTML so TipTap creates proper nodes
        const htmlContent = marked.parse(insertContent) as string
        editor.chain().focus().insertContentAt(insertPos, htmlContent).run()
        break
    }
  }, [selection])

  useEffect(() => {
    const waiters = settleWaitersRef.current
    // The edit that holds everything typed so far: the one in flight, or the next one when an edit is queued behind it
    provideDocumentSettled(() => waiters.wait(
      pendingClientSequenceRef.current === undefined
        ? undefined
        : clientSequenceRef.current + (queuedEditRef.current !== undefined ? 1 : 0),
    ))
    return () => {
      provideDocumentSettled(null)
      waiters.reset()
    }
  }, [])

  const sendDocumentEdit = useCallback((payload: DocumentEditPayload) => {
    if (!documentSync) return false
    if (pendingClientSequenceRef.current !== undefined) queuedEditRef.current = payload
    else postDocumentEdit(payload)
    return true
  }, [documentSync, postDocumentEdit])

  /** `changeProperties`: a mode's front matter change that belongs to this very edit (a deck's `handout: text` mark),
   *  applied to the properties as they are now and sent with it as one document edit. */
  const handleContentChange = (newContent: string, changeProperties?: (current: DocumentProperties) => DocumentProperties) => {
    // Defense in depth: an editor update identical to the accepted host value
    // is not a document edit and must never make the tab dirty.
    if (newContent === contentRef.current && !changeProperties) return
    const bodyChanged = newContent !== contentRef.current
    contentRef.current = newContent
    setContent(newContent)
    // The Signed chip never claims a signature over text that changed (the Experience lead): the first body edit
    // after signing turns it to "changed since" at once; the host's own hash check takes over on the next render.
    if (bodyChanged) setSignatureState(prev => (prev === 'verified' ? 'changed' : prev))
    if (changeProperties) {
      const nextProperties = changeProperties(propertiesRef.current)
      propertiesRef.current = nextProperties
      setProperties(nextProperties)
      setHasProperties(Object.keys(nextProperties).length > 0)
    }
    const currentProperties = propertiesRef.current
    if (!sendDocumentEdit({ fileType: 'markdown', content: newContent, properties: currentProperties })) {
      sendToExtension('contentChanged', { content: newContent, properties: currentProperties })
    }
  }

  const handlePropertiesChange = useCallback((newProperties: DocumentProperties) => {
    propertiesRef.current = newProperties
    setProperties(newProperties)
    setHasProperties(Object.keys(newProperties).length > 0)
    if (!sendDocumentEdit({ fileType: 'markdown', content: contentRef.current, properties: newProperties })) {
      sendToExtension('propertiesChanged', { properties: newProperties })
    }
  }, [sendDocumentEdit])

  const handleSelectionChange = useCallback((sel: EditorSelection) => {
    setSelection(sel)
    // Send selection to AI panel via extension
    sendToExtension('selectionChanged', { selection: sel })
  }, [])

  const handleEditorReady = useCallback((editor: TipTapEditor) => {
    editorRef.current = editor
    setEditorReady(true)
  }, [])

  // Handle CSV content changes (must be before any early returns!)
  const handleCSVChange = useCallback((newContent: string) => {
    contentRef.current = newContent
    setContent(newContent)
    if (!sendDocumentEdit({ fileType: 'csv', content: newContent })) {
      sendToExtension('contentChanged', { content: newContent })
    }
  }, [sendDocumentEdit])

  const handleDocumentApplied = useCallback((target: DocumentApplyTarget) => {
    if (!documentSync) return
    const expected = syncTargetRef.current
    if (!expected || expected.revision !== target.revision || expected.payloadHash !== target.payloadHash) return
    sendDocumentMessage({
      type: 'document:applied',
      ...documentSync,
      revision: target.revision,
      payloadHash: target.payloadHash,
    })
    syncTargetRef.current = undefined
    setSyncTarget(undefined)
  }, [documentSync])

  // Sprint 145 R1 (#588): the person's answer for one place both changed; the dialog moves to the next or closes.
  const sendParagraphAction = useCallback((id: number, action: 'keep-mine' | 'use-theirs') => {
    if (!documentSync) return
    sendDocumentMessage({ type: 'document:paragraph-action', ...documentSync, id, action })
    const left = (documentViewSync.paragraphs?.items.length ?? 1) - 1
    if (left <= 0) setShowParagraphDialog(false)
  }, [documentSync, documentViewSync.paragraphs])

  // One paragraph review for both layouts: "1 of 2" counts from the places listed when it opened.
  const paragraphItems = documentViewSync.paragraphs?.items ?? []
  const paragraphCount = Math.max(paragraphTotal, paragraphItems.length)
  const paragraphDialog = (
    <ParagraphConflictDialog
      isOpen={showParagraphDialog && paragraphItems.length > 0}
      items={paragraphItems}
      total={paragraphCount}
      position={paragraphCount - paragraphItems.length + 1}
      writer={documentViewSync.paragraphs?.writer}
      onClose={() => setShowParagraphDialog(false)}
      onKeepMine={(id) => sendParagraphAction(id, 'keep-mine')}
      onUseTheirs={(id) => sendParagraphAction(id, 'use-theirs')}
    />
  )

  const sendConflictAction = useCallback((
    answer: { action: 'compare' | 'keep-local' | 'use-disk' | 'side-by-side' }
      | { action: 'apply-comparison'; choices: DocumentParagraphAction[] },
  ) => {
    if (!documentSync || !documentViewSync.conflict) return
    sendDocumentMessage({
      type: 'document:conflict-action',
      ...documentSync,
      conflictRevision: documentViewSync.conflict.conflictRevision,
      diskHash: documentViewSync.conflict.diskHash,
      ...answer,
    })
    // #768: Compare and its choices stay in the dialog until the host answers; the others close it, as before.
    if (answer.action !== 'compare' && answer.action !== 'apply-comparison') setShowConflictDialog(false)
  }, [documentSync, documentViewSync.conflict])

  const conflictDialog = (
    <DocumentConflictDialog
      isOpen={showConflictDialog && !!documentViewSync.conflict}
      filename={documentViewSync.conflict?.filename || filename}
      reason={documentViewSync.conflict?.reason}
      conflictRevision={documentViewSync.conflict?.conflictRevision}
      comparison={documentViewSync.conflict?.comparison}
      onClose={() => setShowConflictDialog(false)}
      onCompare={() => sendConflictAction({ action: 'compare' })}
      onApplyComparison={(choices) => sendConflictAction({ action: 'apply-comparison', choices })}
      onSideBySide={() => sendConflictAction({ action: 'side-by-side' })}
      onKeepLocal={() => sendConflictAction({ action: 'keep-local' })}
      onUseDisk={() => sendConflictAction({ action: 'use-disk' })}
    />
  )

  const retryDocumentApply = useCallback(() => {
    if (!documentSync) return
    sendDocumentMessage({ type: 'document:conflict-action', ...documentSync, action: 'retry-apply' })
  }, [documentSync])

  const selectedSyncAction = selectDocumentSyncAction(documentViewSync)
  const syncAction: DocumentSyncAction | undefined = selectedSyncAction === 'conflict'
    ? { kind: 'conflict', label: 'Review changes', onClick: () => setShowConflictDialog(true) }
    : selectedSyncAction === 'retry'
      ? {
          kind: 'retry',
          label: documentViewSync.state === 'failed' ? 'Document update failed' : 'Retry document update',
          title: documentViewSync.message,
          onClick: retryDocumentApply,
        }
      : selectedSyncAction === 'paragraphs' && documentViewSync.paragraphs
        ? {
            kind: 'conflict',
            label: 'Review changes',
            title: paragraphReviewWords(documentViewSync.paragraphs.items.length, documentViewSync.paragraphs.writer).tooltip,
            onClick: () => {
              const items = documentViewSync.paragraphs?.items ?? []
              setParagraphTotal(items.length)
              setShowParagraphDialog(items.length > 0)
              if (items[0]) scrollToParagraph(items[0].mine)
            },
          }
        : undefined

  // Side panel toggle helper — TOC / Properties / Agent share one slot, mutually exclusive.
  // 'agent' is intentionally not restored from localStorage on init (it's auto-pinned on
  // load only for agent files), so writing it here is harmless across sessions.
  const togglePanel = useCallback((panel: SidePanel) => {
    setActivePanel(prev => {
      const next = prev === panel ? 'none' : panel
      try { localStorage.setItem('ritemark.activePanel', next) } catch { /* ignore */ }
      // Also sync old preference key for backwards compat
      try { localStorage.setItem('ritemark.inlineTocEnabled', String(next === 'toc')) } catch { /* ignore */ }
      return next
    })
  }, [])

  const handleAgentFrontmatterChange = useCallback((fm: AgentFrontmatter) => {
    setAgentFrontmatter(fm)
    sendToExtension('applyFrontmatter', { frontmatter: fm })
  }, [])

  const handleCreateFlow = useCallback(() => {
    sendToExtension('createAgentFlow', {})
  }, [])

  // Header button handlers
  const handlePropertiesClick = useCallback(() => {
    togglePanel('properties')
  }, [togglePanel])

  const handleAgentPanelClick = useCallback(() => {
    togglePanel('agent')
  }, [togglePanel])

  const handleExportClick = useCallback((event: React.MouseEvent<HTMLButtonElement>) => {
    exportButtonRef.current = event.currentTarget
    setShowExportMenu(prev => !prev)
  }, [])

  const toggleInlineToc = useCallback(() => {
    togglePanel('toc')
  }, [togglePanel])

  const handleClosePropertiesModal = useCallback(() => {
    setShowPropertiesModal(false)
  }, [])

  const handleCloseExportMenu = useCallback(() => {
    setShowExportMenu(false)
  }, [])

  // Export handlers
  const handleExportPDF = useCallback(async (templateId = 'default') => {
    const rawHtml = editorRef.current ? preprocessTableHTML(editorRef.current.getHTML()) : ''
    const html = await prepareMathForExport(await inlineSvgImagesForExport(await inlineMermaidDiagramsForExport(rawHtml)), 'pdf')

    sendToExtension('exportPDF', {
      content, // markdown fallback (V1 compatibility)
      html,
      properties,
      templateId,
    })
  }, [content, properties])

  const handleExportWord = useCallback(async (templateId = 'default') => {
    const rawHtml = editorRef.current ? preprocessTableHTML(editorRef.current.getHTML()) : ''
    const html = await prepareMathForExport(await inlineSvgImagesForExport(await inlineMermaidDiagramsForExport(rawHtml)), 'word')

    sendToExtension('exportWord', {
      markdown: content, // markdown fallback (V1 compatibility)
      html,
      properties,
      templateId,
    })
  }, [content, properties])

  // Same export HTML as Word/PDF, so every target sees one rendering of the
  // document. The payload is exactly { html, title }: the host picks the
  // destination from its own link record, never from the webview.
  const handlePublishGoogleDocs = useCallback(async () => {
    const rawHtml = editorRef.current ? preprocessTableHTML(editorRef.current.getHTML()) : ''
    const html = await prepareMathForExport(await inlineSvgImagesForExport(await inlineMermaidDiagramsForExport(rawHtml)), 'google')
    const title = typeof properties.title === 'string' && properties.title.trim() ? properties.title.trim() : null
    sendToExtension('google-docs/publish', { html, title })
  }, [properties])

  const handleGoogleDocsAction = useCallback((action: GoogleDocsAction) => {
    switch (action) {
      case 'publish': void handlePublishGoogleDocs(); break
      case 'open': sendToExtension('google-docs/open', {}); break
      case 'unlink': sendToExtension('google-docs/unlink', {}); break
      case 'settings': sendToExtension('google-docs/open-settings', {}); break
    }
  }, [handlePublishGoogleDocs])

  const handleCopyAsMarkdown = useCallback(() => {
    if (!editorRef.current) return
    const html = getSelectionHTML(editorRef.current)
    const cleanedHTML = preprocessTableHTML(html)
    const markdown = editorTurndownService.turndown(cleanedHTML)
    writeClipboard(markdown)
  }, [])

  // Ask the host for this document's Google Docs state once it is showing a
  // Markdown document; later changes are pushed without asking.
  useEffect(() => {
    if (isReady && fileType === 'markdown') sendToExtension('google-docs/request-projection', {})
  }, [isReady, fileType])

  // Scroll-spy: track which heading is currently topmost in the editor view.
  // Uses a scroll listener (not IntersectionObserver) so the active heading is
  // always well-defined — between headings, the most recently scrolled-past
  // heading stays active. Re-runs when heading count changes, visibility
  // toggles, or the user flips the inline-ToC preference.
  useEffect(() => {
    if (!editorRef.current) return
    if (activePanel !== 'toc') return
    if (headings.length < 2) return
    const editor = editorRef.current
    // The real scroll container is the Editor's inner `.overflow-y-auto` div
    // (see Editor.tsx:938), NOT our outer editorScrollRef. Use the same
    // lookup that FindBar and scrollToHeading use.
    const scrollContainer = editor.view.dom.closest('.overflow-y-auto') as HTMLElement | null
    if (!scrollContainer) return

    let rafId: number | null = null
    const computeActive = () => {
      rafId = null
      const nodes = Array.from(
        editor.view.dom.querySelectorAll('h1,h2,h3,h4,h5,h6')
      ) as HTMLElement[]
      const count = Math.min(nodes.length, headings.length)
      if (count === 0) return
      const containerTop = scrollContainer.getBoundingClientRect().top
      // Anchor line: 120px below the top of the scroll container. A heading
      // becomes "active" once its top crosses this line while scrolling down.
      const anchorOffset = 120
      let activeIdx = 0
      for (let i = 0; i < count; i++) {
        const top = nodes[i].getBoundingClientRect().top - containerTop
        if (top - anchorOffset <= 0) activeIdx = i
        else break
      }
      // Map by index, not by posAtDOM — DOM order matches headings array order,
      // and headings[i].pos is the canonical ProseMirror position used by the
      // InlineTableOfContents comparator.
      setActiveHeadingPos(headings[activeIdx].pos)
    }
    const onScroll = () => {
      if (rafId !== null) return
      rafId = requestAnimationFrame(computeActive)
    }

    computeActive()
    scrollContainer.addEventListener('scroll', onScroll, { passive: true })
    return () => {
      scrollContainer.removeEventListener('scroll', onScroll)
      if (rafId !== null) cancelAnimationFrame(rafId)
    }
  }, [activePanel, headings])

  // Headings refresh: rebuild headings array whenever the editor content changes.
  // Depends on editorReady (a state flag) rather than editorRef.current directly —
  // ref mutations don't trigger effect re-runs.
  useEffect(() => {
    if (!editorReady || !editorRef.current) return
    const editor = editorRef.current
    const refresh = () => setHeadings(getHeadings(editor))
    refresh()
    return onDocChanged(editor, refresh)
  }, [editorReady])

  // Sprint 152, PR 3 (the Experience lead's answer 4): no "Loading...". Until the document is there the page is its sheet
  // alone, under the shell's loading look, which stays until the page says it is drawn (usePageDrawn above)
  if (!isReady) {
    return <div className="h-screen bg-background" aria-busy="true" />
  }

  // Route to PDFViewer for PDF files
  if (fileType === 'pdf') {
    return (
      <PDFViewer
        content={content}
        filename={filename}
        workerSrc={workerSrc}
        workerSource={workerSource}
        canSaveAsMarkdown={features.saveAsMarkdownFromPreview}
      />
    )
  }

  // Route to SpreadsheetViewer for CSV/Excel files
  if (fileType === 'csv' || fileType === 'xlsx') {
    // .xlsx is editable; legacy .xls stays read-only (saving would re-encode it as xlsx)
    // the host says whether it takes edits (the `excel-editing` kill switch); it refuses them anyway when it doesn't
    const isXlsxEditable = fileType === 'xlsx' && filename.toLowerCase().endsWith('.xlsx') && xlsxLoad.editable
    return (
      <>
        <SpreadsheetViewer
          content={content}
          filename={filename}
          fileType={fileType}
          encoding={encoding}
          sizeBytes={sizeBytes}
          onChange={fileType === 'csv' ? handleCSVChange : undefined}
          xlsxEditable={isXlsxEditable}
          xlsxLoad={fileType === 'xlsx' ? xlsxLoad : undefined}
          syncEnabled={fileType === 'csv' && !!documentSync}
          syncAction={fileType === 'csv' ? syncAction : undefined}
          syncTarget={fileType === 'csv' ? syncTarget : undefined}
          onDocumentApplied={fileType === 'csv' ? handleDocumentApplied : undefined}
        />
        {conflictDialog}
        {paragraphDialog}
      </>
    )
  }

  // Sprint 157: a deck, as a mode of this one Markdown editor: the same content, edits, sync target and dialogs.
  // Kept after the CSV block, away from the spreadsheet routes.
  if (deckMode && fileType === 'markdown') {
    return (
      <DeckView
        content={content}
        onChange={handleContentChange}
        onEditorReady={handleEditorReady}
        onSelectionChange={handleSelectionChange}
        imageMappings={imageMappings}
        commentCallouts={features.commentCallouts}
        syncTarget={syncTarget}
        onExternalApplied={handleDocumentApplied}
        syncAction={syncAction}
        syncState={documentViewSync.state}
        properties={properties}
        onPropertiesChange={handlePropertiesChange}
        filename={filename}
        findBar={showFindBar && editorRef.current ? (
          <FindBar
            editor={editorRef.current}
            request={findRequest}
            onClose={() => {
              setShowFindBar(false)
              setFindRequest(null)
            }}
          />
        ) : null}
        dialogs={
          <>
            {conflictDialog}
            {paragraphDialog}
          </>
        }
      />
    )
  }

  // Sprint 162 PR 2: a theme in the project's Slide library, as the theme's own tab. Its draft is this document's
  // unsaved text, which the host writes; the tab shows each payload as soon as it comes.
  if (themeMode && fileType === 'markdown') {
    return (
      <ThemeTab
        syncTarget={syncTarget}
        onExternalApplied={handleDocumentApplied}
        dialogs={conflictDialog}
      />
    )
  }

  // Side panel visibility derivation. A card page has no Contents or
  // Properties: the board owns its front matter, the strip its controls.
  const inlineTocShown = !cardMode && activePanel === 'toc' && headings.length >= 2
  const propertiesPanelShown = !cardMode && activePanel === 'properties'
  const agentPanelShown = activePanel === 'agent' && isAgentMode
  const pageCard = cardMode && boardSnapshot
    ? boardSnapshot.cards.find((card) => card.id === cardMode.cardId) ?? boardSnapshot.archived.find((card) => card.id === cardMode.cardId) ?? null
    : null
  const commentsSlot = features.commentCallouts !== false ? <CommentsMenuButton getEditor={() => editorRef.current} /> : undefined

  const contentsClick = headings.length >= 2 ? toggleInlineToc : undefined
  const signatureText = signedChipWords(properties, signatureState, signatureFrom)

  // Default: Markdown editor
  return (
    <div className="h-screen bg-surface flex flex-col">
      {/* Document Header - Sticky with Properties and Export buttons; a task
          card's page shows the card strip in its place (Sprint 130). */}
      {cardMode ? (
        <CardStrip
          card={pageCard}
          snapshot={boardSnapshot}
          tools={
            <>
              {commentsSlot}
              {features.voiceDictation ? <VoiceDictationButton /> : null}
            </>
          }
          alert={syncAction ? <SyncActionButton action={syncAction} /> : null}
        />
      ) : (
        <DocumentHeader
          onPropertiesClick={handlePropertiesClick}
          onExportClick={handleExportClick}
          onContentsClick={contentsClick}
          contentsButtonRef={contentsButtonRef}
          contentsActive={inlineTocShown}
          propertiesActive={propertiesPanelShown}
          agentActive={agentPanelShown}
          onAgentClick={isAgentMode ? handleAgentPanelClick : undefined}
          commentsSlot={commentsSlot}
          syncAction={syncAction}
          syncState={documentViewSync.state}
          shareOpen={showExportMenu}
          features={features}
        />
      )}

      {/* Editor row — flex-row so side panel sits left of the scroll container */}
      <div ref={flexWrapperRef} className="flex-1 flex overflow-hidden" style={{ position: 'relative' }}>
        {/* Inline Table of Contents — mutually exclusive with Properties */}
        {inlineTocShown && editorRef.current && (
          <InlineTableOfContents
            editor={editorRef.current}
            headings={headings}
            activeHeadingPos={activeHeadingPos}
          />
        )}

        {/* Properties side panel — mutually exclusive with TOC */}
        {propertiesPanelShown && (
          <PropertiesSidePanel
            properties={properties}
            onChange={handlePropertiesChange}
          />
        )}

        {/* Agent configurator panel — shown when editing a .claude/agents/*.md file */}
        {agentPanelShown && (
          <AgentConfiguratorPanel
            frontmatter={agentFrontmatter}
            flows={agentFlows}
            skills={agentSkills}
            onFrontmatterChange={handleAgentFrontmatterChange}
            onCreateFlow={handleCreateFlow}
          />
        )}

        {/* Editor scroll container */}
        <div ref={editorScrollRef} className="flex-1 overflow-y-auto" style={{ position: 'relative' }}>
          {/* Find Bar */}
          {showFindBar && editorRef.current && (
            <FindBar
              editor={editorRef.current}
              request={findRequest}
              onClose={() => {
                setShowFindBar(false)
                setFindRequest(null)
              }}
            />
          )}

          <Editor
            value={content}
            onChange={handleContentChange}
            onSelectionChange={handleSelectionChange}
            onEditorReady={handleEditorReady}
            placeholder={cardMode ? 'Notes, steps, links: anything the agent should know.' : 'Start writing...'}
            className="h-full"
            imageMappings={imageMappings}
            commentCallouts={features.commentCallouts}
            voiceDictation={features.voiceDictation}
            syncTarget={syncTarget}
            onExternalApplied={handleDocumentApplied}
            signature={signatureText ? { text: signatureText, changed: signatureState === 'changed' } : undefined}
            header={pageCard && boardSnapshot ? <CardHead card={pageCard} snapshot={boardSnapshot} /> : aboutNote !== 'hidden' ? (
              <AboutProjectNote
                busy={aboutNote === 'adding'}
                onAddLine={() => {
                  setAboutNote('adding')
                  sendToExtension('about:addLine', {})
                }}
                onNotNow={() => setAboutNote('hidden')}
              />
            ) : undefined}
          />
        </div>
      </div>

      {/* Properties Modal */}
      <PropertiesModal
        isOpen={showPropertiesModal}
        onClose={handleClosePropertiesModal}
        properties={properties}
        onPropertiesChange={handlePropertiesChange}
      />

      {/* Export Menu */}
      <ExportMenu
        isOpen={showExportMenu}
        onClose={handleCloseExportMenu}
        onExportPDF={handleExportPDF}
        onExportWord={handleExportWord}
        onCopyAsMarkdown={handleCopyAsMarkdown}
        anchorElement={exportButtonRef.current}
        googleDocs={googleDocs}
        onGoogleDocsAction={handleGoogleDocsAction}
      />

      {conflictDialog}

      {paragraphDialog}

    </div>
  )
}

/**
 * Sprint 145 R1 (#588): Review changes scrolls the document to the paragraph it asks about. The paragraph is found
 * by its text (the Markdown's words, without the marks at its start), best effort; nothing moves when it isn't.
 */
function scrollToParagraph(markdown: string) {
  const words = markdown.replace(/^[\s#>*+\-\d.]+/, '').replace(/[*_`~[\]]/g, '').trim().slice(0, 40)
  if (!words) return
  const blocks = [...document.querySelectorAll<HTMLElement>('.ProseMirror > *')]
  const block = blocks.find(element => (element.textContent ?? '').includes(words))
  block?.scrollIntoView({ block: 'center' })
}

export default App
