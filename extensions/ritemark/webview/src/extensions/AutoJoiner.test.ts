import assert from 'node:assert/strict'
import { test } from 'node:test'
import { getSchema } from '@tiptap/core'
import StarterKit from '@tiptap/starter-kit'
import { TaskItem } from '@tiptap/extension-task-item'
import { TaskList } from '@tiptap/extension-task-list'
import { EditorState } from '@tiptap/pm/state'
import { AutoJoiner, autoJoinerPlugin } from './AutoJoiner'

const schema = getSchema([StarterKit.configure({ trailingNode: false, underline: false, listKeymap: false, link: false }), TaskList, TaskItem])
const paragraph = (text: string) => schema.node('paragraph', null, schema.text(text))
const list = (kind: string, text: string) => schema.node(kind, null,
  schema.node(kind === 'taskList' ? 'taskItem' : 'listItem', null, paragraph(text)))
const separator = paragraph('between')

function removeSeparator(leftKind: string, rightKind: string, extra: string[] = []) {
  const left = list(leftKind, 'first')
  const right = list(rightKind, 'second')
  const doc = schema.node('doc', null, [left, separator, right])
  const state = EditorState.create({ doc, plugins: [autoJoinerPlugin(schema, extra)] })
  return state.applyTransaction(state.tr.delete(left.nodeSize, left.nodeSize + separator.nodeSize))
}

for (const kind of ['bulletList', 'orderedList', 'taskList']) {
  test(`deleting the separator joins adjacent ${kind} nodes`, () => {
    const { state, transactions } = removeSeparator(kind, kind, ['taskList'])
    assert.equal(transactions.length, 2)
    assert.equal(state.doc.childCount, 1)
    const joined = state.doc.child(0)
    assert.equal(joined.type.name, kind)
    assert.equal(joined.child(0).textContent, 'first')
    assert.equal(joined.child(1).textContent, 'second')
  })
}

test('different list types stay separate', () => {
  const { state, transactions } = removeSeparator('bulletList', 'orderedList')
  assert.equal(transactions.length, 1)
  assert.deepEqual(state.doc.toJSON().content, [list('bulletList', 'first').toJSON(), list('orderedList', 'second').toJSON()])
})

test('task lists join only when configured', () => {
  assert.equal(removeSeparator('taskList', 'taskList').state.doc.childCount, 2)
})

test('a selection-only transaction leaves existing adjacent lists alone', () => {
  const extension = AutoJoiner.configure({ elementsToJoin: ['taskList'] })
  const doc = schema.node('doc', null, [list('taskList', 'first'), list('taskList', 'second')])
  const state = EditorState.create({ doc, plugins: [autoJoinerPlugin(schema, extension.options.elementsToJoin)] })
  assert.equal(state.applyTransaction(state.tr).transactions.length, 1)
})
