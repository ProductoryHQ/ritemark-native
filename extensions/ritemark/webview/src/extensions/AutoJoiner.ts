/*! @license Adapted from tiptap-extension-auto-joiner (MIT License)
 *
 * Copyright (c) 2023, Tiptap GmbH
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import { Extension, getNodeType } from '@tiptap/core'
import type { NodeType, Schema } from '@tiptap/pm/model'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { canJoin } from '@tiptap/pm/transform'

interface AutoJoinerOptions {
  elementsToJoin: string[]
}

export function autoJoinerPlugin(schema: Schema, elementsToJoin: readonly string[]) {
  const types = new Set<NodeType | undefined>([schema.nodes.bulletList, schema.nodes.orderedList])
  for (const name of elementsToJoin) types.add(getNodeType(name, schema))

  return new Plugin({
    key: new PluginKey('autoJoiner'),
    appendTransaction(transactions, _oldState, newState) {
      // Carry changed ranges through any later steps so they point into newState.doc.
      const ranges: number[] = []
      for (const transaction of transactions) {
        for (const map of transaction.mapping.maps) {
          for (let i = 0; i < ranges.length; i++) ranges[i] = map.map(ranges[i])
          map.forEach((_oldFrom, _oldTo, from, to) => ranges.push(from, to))
        }
      }
      if (!ranges.length) return

      const tr = newState.tr
      const boundaries = new Set<number>()
      for (let i = 0; i < ranges.length; i += 2) {
        const $from = tr.doc.resolve(ranges[i])
        const to = ranges[i + 1]
        const depth = $from.sharedDepth(to)
        const parent = $from.node(depth)
        let pos = $from.after(depth + 1)

        for (let index = $from.indexAfter(depth); pos <= to && index < parent.childCount; index++) {
          const after = parent.child(index)
          if (index && types.has(after.type) && parent.child(index - 1).type === after.type) {
            boundaries.add(pos)
          }
          pos += after.nodeSize
        }
      }

      // Joining right to left keeps the positions of earlier boundaries valid.
      for (const pos of [...boundaries].sort((a, b) => b - a)) {
        if (canJoin(tr.doc, pos)) tr.join(pos)
      }
      return tr.docChanged ? tr : undefined
    },
  })
}

export const AutoJoiner = Extension.create<AutoJoinerOptions>({
  name: 'autoJoiner',
  addOptions: () => ({ elementsToJoin: [] }),
  addProseMirrorPlugins() {
    return [autoJoinerPlugin(this.editor.schema, this.options.elementsToJoin)]
  },
})
