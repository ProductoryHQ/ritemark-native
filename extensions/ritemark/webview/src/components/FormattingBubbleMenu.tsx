import { isPictureSelection } from '../extensions/pictures/pictureCommands'
import type { Editor as TipTapEditor } from '@tiptap/react'
import { BubbleMenu, type BubbleMenuProps } from '@tiptap/react/menus'
import { useState, useEffect, useRef, useMemo, useCallback } from 'react'
import { Icon } from './ui/Icon'
import * as Dialog from '@radix-ui/react-dialog'
import { DialogDescription } from './ui/dialog'
import { Button } from '@/components/ui/button'
import { modKey } from '@/hooks/usePlatform'
import { openExternalUrl, openInternalLink } from '../bridge'
import { classifyLinkTarget } from '../lib/linkTargets'
import { applyLinkEdit, linkRangeAt } from '../lib/linkEdit'
import {
  requestWorkspaceFileSearch,
  type WorkspaceFileLinkResult,
} from '../lib/workspaceFileSearch'
import { commentBoxStorage, startComment } from '../extensions/comment/CommentNode'
import type { Selection } from '@tiptap/pm/state'
import { isEquationNodeSelection } from '../extensions/math/mathNodes'
import { bubbleHost, formattingToolbarShows, toolbarHidesAfterClick } from './formattingToolbar'
import { Tooltip } from './ui/tooltip'
import { formattingBubbleOptions } from './formattingBubblePlacement'
import { slideBubbleReference } from './decks/blocks/slideBubblePlacement'

/**
 * FormattingBubbleMenu Component
 *
 * Provides a context-sensitive formatting toolbar that appears when text is selected.
 * Features: Bold, Italic, Headings (H1, H2, H3), and Link management with smart URL validation.
 *
 * @see /docs/components/FormattingBubbleMenu.md for full documentation
 */

interface FormattingBubbleMenuProps {
  /** The TipTap editor instance (required). Must have Bold, Italic, Heading, and Link extensions. */
  editor: TipTapEditor | null
  scrollTarget?: HTMLElement | null
  /** External link edit trigger - when set, opens dialog with this URL */
  externalLinkEdit?: { url: string } | null
  /** Callback when external link edit is handled (to clear the trigger) */
  onExternalLinkEditDone?: () => void
  /** Sprint 94 (#81): show the "Comment" action (gated on the comment-callouts flag). */
  commentCallouts?: boolean
  /**
   * Sprint 161 (PR 2): put the menu outside the editor's frame, in the app's React root (`bubbleHost`, #822; in
   * `document.body` React never heard its buttons). The deck's stage draws its slide scaled (`transform: scale`),
   * and a menu beside its reference inside the scaled frame is drawn small and
   * offset by the scale (spike §1).
   */
  appendToBody?: boolean
}

const formattingBubbleKey = 'ritemarkFormattingBubble'

export function FormattingBubbleMenu({
  editor,
  scrollTarget,
  externalLinkEdit,
  onExternalLinkEditDone,
  commentCallouts = false,
  appendToBody = false
}: FormattingBubbleMenuProps) {
  // Link dialog state management
  const [showLinkDialog, setShowLinkDialog] = useState(false)
  const [linkUrl, setLinkUrl] = useState('')
  // Sprint 74 R4 (#93): optional visible text for the link
  const [linkDisplayText, setLinkDisplayText] = useState('')
  const [urlError, setUrlError] = useState('')
  const [fileSearchResults, setFileSearchResults] = useState<WorkspaceFileLinkResult[]>([])
  const [fileSearchReason, setFileSearchReason] = useState('')
  const [fileSearchLoading, setFileSearchLoading] = useState(false)
  const [selectedFileIndex, setSelectedFileIndex] = useState(0)
  const linkInputRef = useRef<HTMLInputElement>(null)
  const toolbar = useRef<HTMLDivElement>(null)
  const [stage, setStage] = useState<HTMLElement>()
  const hideToolbar = useCallback(() => {
    if (editor && !editor.isDestroyed && toolbar.current?.isConnected) {
      editor.view.dispatch(editor.state.tr.setMeta(formattingBubbleKey, 'hide'))
    }
  }, [editor])

  useEffect(() => {
    setStage(appendToBody && editor && !editor.isDestroyed
      ? editor.view.dom.closest<HTMLElement>('.deck-stage') ?? undefined
      : undefined)
  }, [editor, appendToBody])

  useEffect(() => {
    if (!stage || !editor) return
    let frame = 0
    const reposition = () => {
      if (frame || !toolbar.current?.isConnected) return
      frame = requestAnimationFrame(() => {
        frame = 0
        if (!editor.isDestroyed && toolbar.current?.isConnected) {
          editor.view.dispatch(editor.state.tr.setMeta(formattingBubbleKey, 'updatePosition'))
        }
      })
    }
    const resize = () => {
      toolbar.current?.style.setProperty('--slide-bubble-width', `${Math.max(0, stage.clientWidth - 10)}px`)
      reposition()
    }
    resize()
    const observer = new ResizeObserver(resize)
    observer.observe(stage)
    // Scrolling a column or tab pane moves the selection even when the stage stays still.
    stage.addEventListener('scroll', reposition, { capture: true, passive: true })
    return () => {
      observer.disconnect()
      stage.removeEventListener('scroll', reposition, true)
      cancelAnimationFrame(frame)
      toolbar.current?.style.removeProperty('--slide-bubble-width')
    }
  }, [stage, editor])

  const appendTo = useCallback(() => bubbleHost(document), [])
  const reference = useMemo(() => editor && appendToBody ? () => slideBubbleReference(editor) : undefined, [editor, appendToBody])
  const focusChanged = useCallback((event: FocusEvent) => {
    const menu = toolbar.current
    if (menu && event.target instanceof Node && !menu.contains(event.target) && !editor?.view.hasFocus()) {
      hideToolbar()
    }
  }, [editor, hideToolbar])
  const startWatchingFocus = useCallback(() => document.addEventListener('focusin', focusChanged), [focusChanged])
  const stopWatchingFocus = useCallback(() => document.removeEventListener('focusin', focusChanged), [focusChanged])
  useEffect(() => stopWatchingFocus, [stopWatchingFocus])

  const options = useMemo(() => {
    return {
      ...formattingBubbleOptions(appendToBody, stage),
      scrollTarget: scrollTarget ?? undefined,
      // The slide menu's host is #root, so focus elsewhere in the app can still
      // be inside the menu's parent. Track focus against the menu itself (#513).
      onShow: startWatchingFocus,
      onHide: stopWatchingFocus,
      onDestroy: stopWatchingFocus,
    }
  }, [appendToBody, stage, scrollTarget, startWatchingFocus, stopWatchingFocus])

  // The selection the toolbar was hidden for when the comment door opened a
  // saved comment latched (#687). It stays hidden until the selection changes
  // or the editor gets the focus again.
  const hiddenFor = useRef<Selection | null>(null)
  // #846: the Link dialog's state for `shouldShow`, which TipTap calls outside React's render.
  const linkDialogOpenRef = useRef(false)

  // #846: the toolbar goes while its Link dialog is open. The ref is cleared at once wherever the dialog closes, so
  // TipTap's own re-check when the editor gets its focus back (onCloseAutoFocus below, or Apply's `focus()`) shows
  // the toolbar again, at the selection's current place.
  const closeLinkDialog = () => {
    linkDialogOpenRef.current = false
    setShowLinkDialog(false)
  }
  useEffect(() => {
    linkDialogOpenRef.current = showLinkDialog
    if (showLinkDialog) hideToolbar()
  }, [showLinkDialog, hideToolbar])

  useEffect(() => {
    if (!editor) return
    const storage = commentBoxStorage(editor)
    if (!storage) return
    const hide = () => {
      hiddenFor.current = editor.state.selection
      hideToolbar()
    }
    const release = () => {
      hiddenFor.current = null
    }
    storage.hideToolbar = hide
    editor.on('focus', release)
    return () => {
      if (storage.hideToolbar === hide) storage.hideToolbar = null
      editor.off('focus', release)
    }
  }, [editor, hideToolbar])
  // The address of the link the person clicked (#502): the edit applies to that
  // link's whole range, even from a click at its edge.
  const clickedHrefRef = useRef<string | undefined>(undefined)
  const isFileSearchMode = linkUrl.trim().startsWith('@')

  // Handle external link edit trigger (from clicking a link in the editor)
  useEffect(() => {
    if (externalLinkEdit) {
      setLinkUrl(externalLinkEdit.url)
      clickedHrefRef.current = externalLinkEdit.url
      // Pre-populate display text (Sprint 74 R4 / #93). Clicking a link leaves
      // a collapsed cursor inside it or at its edge, so read the full link
      // range for the field (#502). NOTE: do NOT mutate the editor selection
      // here — dispatching a transaction inside this effect triggers a React
      // render loop (#185). handleSetLink recomputes the same range.
      if (editor) {
        const { from, to } = editor.state.selection
        if (from !== to) {
          setLinkDisplayText(editor.state.doc.textBetween(from, to, ' '))
        } else {
          const range = linkRangeAt(editor.state, externalLinkEdit.url)
          setLinkDisplayText(
            range ? editor.state.doc.textBetween(range.from, range.to, ' ') : '',
          )
        }
      }
      setUrlError('')
      setShowLinkDialog(true)
      onExternalLinkEditDone?.()
    }
  }, [externalLinkEdit, onExternalLinkEditDone, editor])

  // Auto-focus link input when dialog opens (with small delay for animation)
  useEffect(() => {
    if (showLinkDialog && linkInputRef.current) {
      setTimeout(() => linkInputRef.current?.focus(), 100)
    }
  }, [showLinkDialog])

  useEffect(() => {
    if (!showLinkDialog || !isFileSearchMode) {
      setFileSearchResults([])
      setFileSearchReason('')
      setFileSearchLoading(false)
      setSelectedFileIndex(0)
      return
    }

    let cancelled = false
    const query = linkUrl.trim().slice(1)
    setFileSearchLoading(true)

    const timer = setTimeout(() => {
      requestWorkspaceFileSearch(query, 20).then((response) => {
        if (cancelled) return
        setFileSearchResults(response.results)
        setFileSearchReason(response.unavailableReason ?? '')
        setSelectedFileIndex(0)
        setFileSearchLoading(false)
      })
    }, 150)

    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [showLinkDialog, isFileSearchMode, linkUrl])

  // Global keyboard shortcut handler for Cmd+K / Ctrl+K (link dialog)
  useEffect(() => {
    if (!editor) return

    const handleKeyDown = (event: KeyboardEvent) => {
      const isMod = event.metaKey || event.ctrlKey

      if (isMod && event.key === 'k') {
        event.preventDefault()
        const { selection } = editor.state
        const { empty } = selection

        // Guard: Don't open dialog in code blocks (matches BubbleMenu shouldShow logic)
        // Only the editor with the focus: a deck mounts several slide editors, each keeping its last selection.
        if (!empty && !editor.isActive('codeBlock') && editor.view.hasFocus()) {
          const previousUrl = editor.getAttributes('link').href
          const { from, to } = editor.state.selection
          clickedHrefRef.current = undefined
          setLinkUrl(previousUrl || '')
          setLinkDisplayText(editor.state.doc.textBetween(from, to, ' '))
          setUrlError('')
          setShowLinkDialog(true)
        }
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [editor])

  const shouldShow = useCallback<NonNullable<BubbleMenuProps['shouldShow']>>(({ editor, state, view, element }) => {
    // #687: hidden for a comment the door opened latched, until the
    // selection changes (or the editor's focus comes back, see above).
    if (hiddenFor.current) {
      if (state.selection.eq(hiddenFor.current)) return false
      hiddenFor.current = null
    }
    return formattingToolbarShows({
      empty: state.selection.empty,
      inCodeBlock: editor.isActive('codeBlock'),
      // Sprint 138 (experience 38): a selected equation shows its focus ring
      // or opens in place; text formatting does not apply to it.
      equationSelected: isEquationNodeSelection(state.selection),
      // Experience 49: a picture has its own bar (PictureBar), never the text's.
      pictureSelected: isPictureSelection(state.selection),
      // Sprint 143 (#513): only while the editor (or the toolbar) has the focus, never over a comment's box.
      editorHasFocus: view.hasFocus(),
      focusInToolbar: element.contains(element.ownerDocument.activeElement),
      // #846: never over (or behind) its own Link dialog.
      linkDialogOpen: linkDialogOpenRef.current,
    })
  }, [])

  // No click-outside handler needed - Radix Dialog handles this automatically

  if (!editor) return null

  // Edit, not Add, whenever the dialog works on an existing link — also from a
  // click at the link's edge, where `isActive('link')` is false (#502).
  const editingLink = editor.isActive('link') || !!linkRangeAt(editor.state, clickedHrefRef.current)

  /**
   * Applies or updates a link on the selected text.
   * Validates URL format and shows inline error if invalid.
   * Provides user feedback if the link command fails.
   */
  const handleSetLink = () => {
    if (!linkUrl.trim()) {
      setUrlError('Please enter a URL or local file path')
      return
    }

    const target = classifyLinkTarget(linkUrl)
    if (target.kind === 'dangerous' || target.kind === 'empty') {
      setUrlError('Please enter a valid web URL or relative file path')
      return
    }

    // Sprint 74 R4 (#93): display text that differs from the link's text
    // replaces it. #502: the address applies to the link's whole range — a
    // click leaves a collapsed cursor inside the link or at its edge, and
    // `setLink` on that cursor only set a mark for future typing.
    const success = editor
      .chain()
      .focus()
      .command(({ tr, state }) => applyLinkEdit(state, tr, target.href, linkDisplayText, clickedHrefRef.current))
      .run()

    if (success) {
      closeLinkDialog()
      setLinkUrl('')
      setLinkDisplayText('')
      setUrlError('')
      clickedHrefRef.current = undefined
    } else {
      setUrlError('Cannot add link here (links not allowed in this context)')
    }
  }

  /**
   * Removes the link from selected text while preserving the text itself.
   */
  const handleRemoveLink = () => {
    // The whole clicked link, also from a click at its edge (#502).
    const range = linkRangeAt(editor.state, clickedHrefRef.current)
    const chain = editor.chain().focus()
    ;(range ? chain.setTextSelection({ from: range.from, to: range.to }) : chain).unsetLink().run()
    clickedHrefRef.current = undefined
    closeLinkDialog()
    setLinkUrl('')
    setLinkDisplayText('')
    setUrlError('')
  }

  /**
   * Opens link dialog and pre-fills with existing URL if text is already linked.
   * Display text pre-populates from the current selection (Sprint 74 R4).
   */
  const handleOpenLinkDialog = () => {
    clickedHrefRef.current = undefined
    const previousUrl = editor.getAttributes('link').href
    const { from, to } = editor.state.selection
    setLinkUrl(previousUrl || '')
    setLinkDisplayText(from !== to ? editor.state.doc.textBetween(from, to, ' ') : '')
    setUrlError('')
    setShowLinkDialog(true)
  }

  const selectFileSearchResult = (result: WorkspaceFileLinkResult) => {
    setLinkUrl(result.relativePath)
    setUrlError('')
    setFileSearchResults([])
    setFileSearchReason('')
    linkInputRef.current?.focus()
  }

  const handleLinkInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (isFileSearchMode) {
      if (e.key === 'ArrowDown' && fileSearchResults.length > 0) {
        e.preventDefault()
        setSelectedFileIndex((selectedFileIndex + 1) % fileSearchResults.length)
        return
      }

      if (e.key === 'ArrowUp' && fileSearchResults.length > 0) {
        e.preventDefault()
        setSelectedFileIndex((selectedFileIndex + fileSearchResults.length - 1) % fileSearchResults.length)
        return
      }

      if (e.key === 'Enter' && fileSearchResults[selectedFileIndex]) {
        e.preventDefault()
        selectFileSearchResult(fileSearchResults[selectedFileIndex])
        return
      }
    }

    if (e.key === 'Enter') {
      e.preventDefault()
      handleSetLink()
    }
  }

  return (
    <>
      {/* Main formatting toolbar - appears on text selection */}
      <BubbleMenu
        editor={editor}
        ref={toolbar}
        pluginKey={formattingBubbleKey}
        appendTo={appendToBody ? appendTo : undefined}
        getReferencedVirtualElement={reference}
        options={options}
        className={appendToBody ? 'w-max slide-formatting-bubble' : 'w-max'}
        style={{ zIndex: 9999 }}
        shouldShow={shouldShow}
      >
        {/* The toolbar is an always-white floating pill, so its interactive
            surface token must stay light too — otherwise the theme-aware
            `--r-surface-soft` turns dark in dark mode and hover/active states
            render dark-on-white text (invisible), e.g. the Comment label (#151). */}
        <div
          className={`formatting-bubble-content flex items-center gap-1 bg-surface border border-hairline-strong rounded shadow-lg p-2${appendToBody ? ' flex-wrap' : ''}`}
          style={{
            '--r-surface-soft': 'var(--ritemark-surface-soft)',
          } as React.CSSProperties}
          // After any button's own click (#687): if the focus left both the editor
          // and the toolbar with no edit, as when Comment brings an open box
          // forward, hide now. TipTap ignored that blur and won't check again.
          onClick={() => {
            const menu = toolbar.current
            if (!menu) return
            const leftFocus = toolbarHidesAfterClick({
              editorHasFocus: editor.view.hasFocus(),
              focusInToolbar: menu.contains(menu.ownerDocument.activeElement),
            })
            if (leftFocus) hideToolbar()
          }}
        >
          {/* Bold Button - Keyboard: Ctrl+B / Cmd+B */}
          <Tooltip label="Bold (Ctrl+B)">
            <button
              onMouseDown={(e) => e.preventDefault()} // Prevents editor from losing focus
              onClick={() => editor.chain().focus().toggleBold().run()}
              className={`px-3 py-1 rounded text-sm font-semibold hover:bg-surface-soft transition-colors ${
                editor.isActive('bold') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Bold"
            >
              B
            </button>
          </Tooltip>

          {/* Italic Button - Keyboard: Ctrl+I / Cmd+I */}
          <Tooltip label="Italic (Ctrl+I)">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleItalic().run()}
              className={`px-3 py-1 rounded text-sm italic hover:bg-surface-soft transition-colors ${
                editor.isActive('italic') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Italic"
            >
              I
            </button>
          </Tooltip>

          {/* Visual divider between text styles and headings */}
          <div className="w-px h-6 bg-hairline-strong mx-1" />

          {/* Heading 1 Button - Large heading */}
          <Tooltip label="Heading 1">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleHeading({ level: 1 }).run()}
              className={`px-3 py-1 rounded text-sm font-semibold hover:bg-surface-soft transition-colors ${
                editor.isActive('heading', { level: 1 }) ? 'bg-surface-soft' : ''
              }`}
              aria-label="Heading 1"
            >
              H1
            </button>
          </Tooltip>

          {/* Heading 2 Button - Medium heading */}
          <Tooltip label="Heading 2">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleHeading({ level: 2 }).run()}
              className={`px-3 py-1 rounded text-sm font-semibold hover:bg-surface-soft transition-colors ${
                editor.isActive('heading', { level: 2 }) ? 'bg-surface-soft' : ''
              }`}
              aria-label="Heading 2"
            >
              H2
            </button>
          </Tooltip>

          {/* Heading 3 Button - Small heading */}
          <Tooltip label="Heading 3">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleHeading({ level: 3 }).run()}
              className={`px-3 py-1 rounded text-sm font-semibold hover:bg-surface-soft transition-colors ${
                editor.isActive('heading', { level: 3 }) ? 'bg-surface-soft' : ''
              }`}
              aria-label="Heading 3"
            >
              H3
            </button>
          </Tooltip>

          {/* Visual divider between headings and lists */}
          <div className="w-px h-6 bg-hairline-strong mx-1" />

          {/* Bullet List Button - Toggle on/off */}
          <Tooltip label="Bullet list">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleBulletList().run()}
              className={`px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center ${
                editor.isActive('bulletList') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Bullet list"
            >
              <Icon name="list" size={16} />
            </button>
          </Tooltip>

          {/* Ordered List Button - Toggle on/off */}
          <Tooltip label="Numbered list">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleOrderedList().run()}
              className={`px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center ${
                editor.isActive('orderedList') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Numbered list"
            >
              <Icon name="list-numbers" size={16} />
            </button>
          </Tooltip>

          {/* Task List Button - Toggle on/off */}
          <Tooltip label="Task list">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleTaskList().run()}
              className={`px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center ${
                editor.isActive('taskList') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Task list"
            >
              <Icon name="list-checks" size={16} />
            </button>
          </Tooltip>

          {/* Visual divider before blockquote and link */}
          <div className="w-px h-6 bg-hairline-strong mx-1" />

          {/* Blockquote Button - Toggle on/off */}
          <Tooltip label="Blockquote">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleBlockquote().run()}
              className={`px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center ${
                editor.isActive('blockquote') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Blockquote"
            >
              <Icon name="quotes" size={16} />
            </button>
          </Tooltip>

          {/* Code Block Button - Toggle on/off */}
          <Tooltip label="Code block">
            <button
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => editor.chain().focus().toggleCodeBlock().run()}
              className={`px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center ${
                editor.isActive('codeBlock') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Code block"
            >
              <Icon name="code" size={16} />
            </button>
          </Tooltip>

          {/* Link Button - Keyboard: Cmd+K / Ctrl+K */}
          <Tooltip label={`Add/Edit Link (${modKey}+K)`}>
            <button
              onClick={handleOpenLinkDialog}
              onMouseDown={(e) => e.preventDefault()}
              className={`px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center ${
                editor.isActive('link') ? 'bg-surface-soft' : ''
              }`}
              aria-label="Add or edit link"
            >
              <Icon name="link-simple" size={16} />
            </button>
          </Tooltip>

          {/* Comment Button (Sprint 94 #81) — anchors an empty comment on the
              selection; the margin rail opens a compose bubble for it. */}
          {commentCallouts && (
            <>
              <div className="w-px h-6 bg-hairline-strong mx-1" />
              <Tooltip label="Add comment">
                <button
                  onMouseDown={(e) => e.preventDefault()}
                  // The one door for a new comment (#687): one box at a time.
                  onClick={() => startComment(editor)}
                  className="px-3 py-1 rounded text-sm hover:bg-surface-soft transition-colors flex items-center gap-1.5"
                  aria-label="Add comment"
                >
                  <Icon name="chat" size={16} />
                  Comment
                </button>
              </Tooltip>
            </>
          )}
        </div>
      </BubbleMenu>

      {/*
        Link Dialog - Separate modal for better UX and accessibility
        Uses Radix Dialog for proper focus trapping and keyboard navigation
      */}
      <Dialog.Root
        open={showLinkDialog}
        onOpenChange={(open) => {
          if (open) setShowLinkDialog(true)
          else closeLinkDialog()
          if (!open) {
            setLinkUrl('')
            setLinkDisplayText('')
            setUrlError('')
          }
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 bg-black/50 z-50" />
          <Dialog.Content
            className="fixed top-1/2 left-1/2 transform -translate-x-1/2 -translate-y-1/2 bg-surface rounded-lg shadow-xl p-6 z-50 w-96"
            // #846: the focus goes back to the words, not to the page (on a slide Radix gave it to <body>), so the
            // selection is still drawn and the bubble comes back over it.
            onCloseAutoFocus={(event) => {
              event.preventDefault()
              // view.focus(), not commands.focus(): no animation frame, so it also runs in a window drawn in the
              // background, and it puts the kept selection back. Its focus event makes TipTap show the toolbar again.
              linkDialogOpenRef.current = false
              if (!editor.isDestroyed) editor.view.focus()
            }}
          >
            <Dialog.Title className="text-lg font-semibold mb-4">
              {editingLink ? 'Edit Link' : 'Add Link'}
            </Dialog.Title>
            <DialogDescription className="sr-only">The link's address: a web page, or a file in the project.</DialogDescription>
            <div className="space-y-4">
              <div>
                <div className="flex gap-2">
                  <input
                    ref={linkInputRef}
                    type="text"
                    value={linkUrl}
                    onChange={(e) => {
                      setLinkUrl(e.target.value)
                      setUrlError('') // Clear validation error while user types
                    }}
                    onKeyDown={handleLinkInputKeyDown}
                    placeholder="example.com, https://example.com, or @file"
                    className="flex-1 px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  {/*
                    Open-target icon — Sprint 72 R7 follow-up. Same affordance
                    for both external URLs and internal relative paths so
                    `Cmd+click` is not the only way to follow a link from the
                    dialog. Hidden while the user is typing an `@search`
                    query because that text is not yet a real target.
                  */}
                  {linkUrl && !isFileSearchMode && (() => {
                    const target = classifyLinkTarget(linkUrl)
                    // Only external URLs and in-workspace internal paths are
                    // openable from this dialog. Same-document anchors
                    // (`#section`), dangerous protocols, and empty targets
                    // have no "open" action — no icon, no surprise.
                    if (target.kind !== 'external' && target.kind !== 'internal') return null
                    const isExternal = target.kind === 'external'
                    return (
                      <Tooltip label={
                          isExternal
                            ? `Open in browser (${modKey}+click also works)`
                            : `Open file (${modKey}+click also works)`
                        }>
                        <button
                          type="button"
                          onClick={() => {
                            if (isExternal) {
                              openExternalUrl(target.href)
                            } else {
                              openInternalLink(target.href)
                            }
                            closeLinkDialog()
                          }}
                          className="px-3 py-2 border rounded text-ink-muted hover:text-ink-strong hover:bg-surface-muted transition-colors"
                          aria-label={isExternal ? 'Open in browser' : 'Open file'}
                        >
                          <Icon name="arrow-square-out" size={16} />
                        </button>
                      </Tooltip>
                    )
                  })()}
                </div>
                {/* Inline validation error message */}
                {urlError && (
                  <p className="text-sm text-ritemark-error mt-1">{urlError}</p>
                )}
                {/* Sprint 74 R4 (#93): optional display text for the link.
                    Hidden during @file search — that flow picks a path first. */}
                {!isFileSearchMode && (
                  <div className="mt-3">
                    <label className="block text-sm font-medium mb-1 text-ink-muted">
                      Display text <span className="font-normal text-ink-faint">(optional)</span>
                    </label>
                    <input
                      type="text"
                      value={linkDisplayText}
                      onChange={(e) => setLinkDisplayText(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') {
                          e.preventDefault()
                          handleSetLink()
                        }
                      }}
                      placeholder="Visible text for the link"
                      className="w-full px-3 py-2 border rounded focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </div>
                )}
                {isFileSearchMode && (
                  <div className="mt-2 rounded border border-hairline-strong bg-surface shadow-sm max-h-56 overflow-y-auto">
                    {fileSearchLoading ? (
                      <div className="px-3 py-2 text-sm text-ink-muted">Searching files...</div>
                    ) : fileSearchReason ? (
                      <div className="px-3 py-2 text-sm text-ink-muted">{fileSearchReason}</div>
                    ) : fileSearchResults.length > 0 ? (
                      fileSearchResults.map((result, index) => (
                        <button
                          key={result.workspacePath}
                          type="button"
                          className="w-full px-3 py-2 text-left text-sm border-none bg-transparent hover:bg-surface-soft"
                          style={{
                            background: index === selectedFileIndex
                              ? 'var(--r-surface-soft)'
                              : 'transparent',
                          }}
                          onMouseEnter={() => setSelectedFileIndex(index)}
                          onMouseDown={(event) => event.preventDefault()}
                          onClick={() => selectFileSearchResult(result)}
                        >
                          <span className="block font-medium truncate">{result.label}</span>
                          <span className="block text-xs text-ink-muted truncate">
                            {result.directory || result.relativePath}
                          </span>
                        </button>
                      ))
                    ) : (
                      <div className="px-3 py-2 text-sm text-ink-muted">No matching files</div>
                    )}
                  </div>
                )}
              </div>
              <div className="flex gap-2 justify-end">
                {/* Remove button only shown when editing existing link */}
                {editingLink && (
                  <Button
                    onClick={handleRemoveLink}
                    variant="destructive"
                  >
                    <Icon name="x" size={20} />
                    Remove
                  </Button>
                )}
                <Button
                  onClick={() => closeLinkDialog()}
                  variant="outline"
                >
                  Cancel
                </Button>
                {/* Primary action button - changes label based on add vs. edit mode */}
                <Button
                  onClick={handleSetLink}
                  variant="default"
                >
                  <Icon name="check" size={20} />
                  {editingLink ? 'Update' : 'Add'}
                </Button>
              </div>
            </div>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </>
  )
}
