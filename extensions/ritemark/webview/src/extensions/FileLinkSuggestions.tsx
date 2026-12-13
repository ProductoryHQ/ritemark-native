import { Extension } from '@tiptap/core'
import { ReactRenderer } from '@tiptap/react'
import { PluginKey } from '@tiptap/pm/state'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import { suggestionPopup } from './suggestionPopup'
import { FileLinkSuggestionList, type FileLinkSuggestionItem, type FileLinkSuggestionListHandle } from './FileLinkSuggestionList'
import { requestWorkspaceFileSearch } from '../lib/workspaceFileSearch'

const fileLinkSuggestionPluginKey = new PluginKey('fileLinkSuggestions')
let latestSearchVersion = 0

export const FileLinkSuggestions = Extension.create({
  name: 'fileLinkSuggestions',

  addOptions() {
    return {
      suggestion: {
        char: '@',
        pluginKey: fileLinkSuggestionPluginKey,
        allow: ({ state, range }: any) => {
          const previousChar = state.doc.textBetween(
            Math.max(0, range.from - 1),
            range.from,
            '\0',
            '\0'
          )
          // Sprint 163 PR 3: no file links in a button's words or on it (its Enter is the button's; its words are plain).
          if (/^button(?:Words|Label)$/.test(state.doc.resolve(range.from).parent.type.name)) return false
          return previousChar === '' || /[\s([{<]/.test(previousChar)
        },
        command: ({ editor, range, props }: any) => {
          if (props.disabled || !props.relativePath || !props.label) return
          editor
            .chain()
            .focus()
            .deleteRange(range)
            .insertContent({
              type: 'text',
              text: props.label,
              marks: [
                {
                  type: 'link',
                  attrs: { href: props.relativePath },
                },
              ],
            })
            .run()
        },
      },
    }
  },

  addProseMirrorPlugins() {
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
        items: async ({ query }: any): Promise<FileLinkSuggestionItem[]> => {
          const searchVersion = ++latestSearchVersion
          const response = await requestWorkspaceFileSearch(query, 20)
          if (searchVersion !== latestSearchVersion) return []
          if (response.unavailableReason) {
            return [{ disabled: true, message: response.unavailableReason }]
          }
          return response.results
        },
        render: () => {
          let component: ReactRenderer | undefined
          let popup: ReturnType<typeof suggestionPopup> | undefined

          const showResults = (props: SuggestionProps) => {
            // Keep the previous results while the next query is loading.
            if (props.loading) return
            if (component) {
              component.updateProps(props)
              popup?.update(props.clientRect)
            } else {
              component = new ReactRenderer(FileLinkSuggestionList, { props, editor: props.editor })
              popup = suggestionPopup(component.element, props.editor.view.dom, props.clientRect)
            }
          }

          return {
            onStart: showResults,
            onUpdate: showResults,
            onKeyDown(props: any) {
              // ReactRenderer's ref generic defaults to `unknown`; the actual handle contract
              // is FileLinkSuggestionListHandle (typed forwardRef in FileLinkSuggestionList).
              const handle = component?.ref as FileLinkSuggestionListHandle | null | undefined
              return handle?.onKeyDown?.(props) || false
            },
            onExit() {
              popup?.destroy()
              popup = undefined
              component?.destroy()
              component = undefined
            },
          }
        },
      }),
    ]
  },
})
