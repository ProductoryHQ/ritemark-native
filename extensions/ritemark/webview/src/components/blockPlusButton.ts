type GutterStyle = Pick<CSSStyleDeclaration, 'left' | 'top' | 'opacity' | 'pointerEvents'>

export function syncBlockPlusButton(
  button: Pick<HTMLButtonElement, 'disabled' | 'ariaExpanded'> & { style: GutterStyle },
  handle: Pick<GutterStyle, 'left' | 'top'> | null,
  menuOpen: boolean,
): void {
  // Keep the open menu attached to the block the person clicked.
  if (handle && !menuOpen) {
    button.style.top = handle.top
    button.style.left = `${parseFloat(handle.left) - 28}px` // 24px width + 4px gap
  }
  const visible = menuOpen || handle !== null
  button.style.opacity = visible ? '1' : '0'
  button.style.pointerEvents = visible ? 'auto' : 'none'
  button.disabled = !visible
  button.ariaExpanded = String(menuOpen)
}
