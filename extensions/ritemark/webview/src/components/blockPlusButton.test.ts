import assert from 'node:assert/strict'
import { test } from 'node:test'
import { syncBlockPlusButton } from './blockPlusButton'

test('the + follows the handle and stays pressed at the menu anchor until it closes', () => {
  const button = {
    style: { top: '', left: '', opacity: '', pointerEvents: '' },
    disabled: false,
    ariaExpanded: '',
  }
  const handle = { top: '20px', left: '160px' }

  syncBlockPlusButton(button, handle, false)
  // Both controls share an 8px CSS shift. The + is drawn at x=124.
  assert.deepEqual(button.style, { top: '20px', left: '132px', opacity: '1', pointerEvents: 'auto' })

  syncBlockPlusButton(button, null, false)
  assert.equal(button.style.opacity, '0')
  assert.equal(button.style.pointerEvents, 'none')
  assert.equal(button.disabled, true)

  syncBlockPlusButton(button, handle, false)
  syncBlockPlusButton(button, { top: '40px', left: '180px' }, true)
  assert.equal(button.style.top, '20px')
  assert.equal(button.style.left, '132px')
  syncBlockPlusButton(button, null, true)
  assert.equal(button.style.opacity, '1')
  assert.equal(button.style.pointerEvents, 'auto')
  assert.equal(button.disabled, false)
  assert.equal(button.ariaExpanded, 'true')

  syncBlockPlusButton(button, null, false)
  assert.equal(button.style.opacity, '0')
  assert.equal(button.style.pointerEvents, 'none')
  assert.equal(button.disabled, true)
  assert.equal(button.ariaExpanded, 'false')
})
