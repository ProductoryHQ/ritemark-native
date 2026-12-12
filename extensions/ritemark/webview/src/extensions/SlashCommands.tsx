import { Extension, type Editor } from '@tiptap/core'
import { ReactRenderer } from '@tiptap/react'
import type { PluginKey } from '@tiptap/pm/state'
import Suggestion, { type SuggestionProps } from '@tiptap/suggestion'
import { suggestionPopup } from './suggestionPopup'
import { CommandsList } from './CommandsList'
import { executeSlashCommand, filterSlashItems, slashItemsFor, type BlockItemDef } from './blockItems'
import { canHoldTabs } from './tabs/tabsCommands'

export type { BlockItemDef as Command }

export interface SlashCommandsOptions {
  suggestion: Record<string, unknown>
  /**
   * Sprint 161 (PR 3): the items for this editor, in their order; the Text editor's (`slashItemsFor`) when not given.
   * The slide on the stage passes its own list (frame 22).
   */
  itemsFor: ((editor: Editor) => BlockItemDef[]) | null
  /** Sprint 161 (PR 3): what choosing an item does; `executeSlashCommand` when not given. */
  run: ((editor: Editor, range: { from: number; to: number }, item: BlockItemDef) => void) | null
  /** Sprint 161 (PR 3): the suggestion's own key, so its editor can tell when the menu is open. */
  pluginKey: PluginKey | null
}

export const SlashCommands = Extension.create<SlashCommandsOptions>({
  name: 'slashCommands',

  addOptions() {
    return {
      suggestion: {
        char: '/',
      },
      itemsFor: null,
      run: null,
      pluginKey: null,
    }
  },

  addProseMirrorPlugins() {
    const { itemsFor, run, pluginKey } = this.options
    return [
      Suggestion({
        editor: this.editor,
        ...this.options.suggestion,
        ...(pluginKey ? { pluginKey } : {}),
        // Sprint 163 PR 3: no / menu in a button's words or the words beside it (a block can't go inside a line).
        allow: ({ state, range }: any) => !/^button(?:Words|Label)$/.test(state.doc.resolve(range.from).parent.type.name),
        command: ({ editor, range, props }: any) => {
          if (run) run(editor, range, props)
          else executeSlashCommand(editor, range, props)
        },
        items: ({ query, editor }: any) => {
          // A deck's handout has the slide node in its schema (Sprint 157): its Divider starts a new slide.
          // Sprint 163: never Tabs inside another Tabs block or a table cell (the slide's own list says so itself).
          const items = itemsFor ? itemsFor(editor) : slashItemsFor(!!editor?.schema?.nodes?.deckSlide).filter(item => item.nodeType !== 'tabs' || !editor || canHoldTabs(editor.state))
          // Experience 22: by the name's words and the item's hidden ones, name matches first.
          return filterSlashItems(items, query ?? '')
        },
        render: () => {
          let component: any
          let popup: ReturnType<typeof suggestionPopup> | undefined

          const showResults = (props: SuggestionProps) => {
            // Keep the previous results while the next query is loading.
            if (props.loading) return
            if (component) {
              component.updateProps(props)
              popup?.update(props.clientRect)
            } else {
              component = new ReactRenderer(CommandsList, { props, editor: props.editor })
              popup = suggestionPopup(component.element, props.editor.view.dom, props.clientRect)
            }
          }

          return {
            onStart: showResults,
            onUpdate: showResults,
            onKeyDown(props: any) {
              return component?.ref?.onKeyDown?.(props) || false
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
