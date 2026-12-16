import * as React from "react"
import { Slot } from "@radix-ui/react-slot"
/**
 * RULE: an icon inside a button is ALWAYS the same colour as the button's text.
 *
 * `Icon` defaults to `tone="muted"`, which sets the svg's colour (index.css,
 * with no specificity; #614), so a white-on-indigo button would otherwise get
 * a grey glyph. `[&_svg]:text-current` and `[&_svg]:fill-current` below give
 * the glyph the button's text colour, which makes the rule hold for every
 * button in the app without any call site having to remember it.
 */
import { cva, type VariantProps } from "class-variance-authority"

import { cn } from "../../lib/utils"

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-md text-sm font-medium transition-all duration-150 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0 [&_svg]:fill-current [&_svg]:text-current outline-none rm-focus-ring active:scale-[0.98] aria-invalid:ring-[var(--r-error-soft)] aria-invalid:border-destructive",
  {
    variants: {
      variant: {
        default: "bg-primary text-primary-foreground shadow-ritemark-accent hover:bg-primary-hover hover:shadow-ritemark-accent-md",
        destructive:
          "bg-destructive text-white hover:bg-destructive-hover", // Sprint 146: the hover darkens, as the primary's does
        outline:
          "border border-hairline-strong bg-background shadow-xs hover:bg-surface-soft hover:text-ink-strong",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-hairline",
        ghost:
          "hover:bg-surface-soft hover:text-ink-strong",
        toolbar:
          "border border-transparent bg-transparent text-ink-strong font-medium " + // Ritemark 2.0: plain icon buttons, a fill on hover, never a box
          "hover:bg-surface-soft " +
          "data-[state=active]:bg-surface-soft data-[state=active]:text-ink-strong data-[state=active]:font-medium " + // a toggle that is on: the ground's fill and ink (kit: .docbar .icon.on)
          "data-[state=open]:bg-surface-soft data-[state=open]:text-ink-strong", // #1107: Radix menu triggers keep their chip while open
        link: "text-primary underline-offset-4 hover:underline",
        // Sprint 186 (tasks.md L47): a 40px circle on the AI rail (team faces, Add Writer, Add to team), its focus ring
        // inside the slot so the rail's hidden overflow never cuts it, a hairline fill on hover. With `size="slot"`.
        "rail-slot":
          "rm-focus-inset relative shrink-0 gap-0 rounded-full p-0 hover:bg-[var(--r-hairline)]",
        // Sprint 158 (experience 47, frame 3): the action on a warning bar (`Alert variant="warning"`), in the bar's own tone
        warning:
          "border border-[var(--r-warning-action-line)] bg-[var(--r-warning-action)] text-[var(--r-warning-ink)] font-semibold hover:bg-[var(--r-warning-surface)] hover:text-[var(--r-warning-ink)]",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        // Sprint 186: the AI rail's 40px slot (`variant="rail-slot"`)
        slot: "h-10 w-10 p-0",
        sm: "h-8 rounded-md gap-1.5 px-3 has-[>svg]:px-2.5",
        // Sprint 156 (#694): 28 px, the height of a split button's parts, for a card's small actions beside one (Home's
        // sign-in Cancel and "Open the page again", the open-source card's links), 13 px words
        compact: "h-7 rounded-md gap-1.5 px-2.5 text-[13px] has-[>svg]:px-2",
        // Sprint 159 (the Experience lead, frame 2): 30 px, a bar's controls beside a segmented control (also 30 px):
        // the deck's bar, Card | Borderless, Publish or its chip, Present. A split button takes it too (`size="bar"`).
        bar: "h-[30px] rounded-md gap-1.5 px-3 text-[13px] has-[>svg]:px-2.5",
        // `lg` matches the canonical Ritemark Settings/CTA pattern: rounded-lg
        // (8px) corners, larger 18px / 10px padding for touch comfort. Use this
        // size for prominent actions like Save / Sign Out / Refresh Status.
        lg: "h-auto rounded-lg px-[18px] py-[10px] has-[>svg]:px-[14px]",
        icon: "size-9",
        "icon-sm": "size-8",
        // 17 November (the Experience lead): 28 px, a small icon-only button on a surface, as the deck slide's gear
        "icon-xs": "size-7",
        "icon-2xs": "size-6 [&_svg:not([class*='size-'])]:size-3.5",
        "icon-lg": "size-10",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
)

/**
 * Sprint 146 (#566; the Experience lead, 31 October, §4): a button too narrow for its first word shows its icon
 * alone, never "A…". The words stay in the button, out of sight, as its accessible name, and its tooltip starts with
 * them (`wholeWordsTip`). The icon-only button keeps its fill or outline and its height, and is that height square
 * (32 for `sm`, as `icon-sm`; index.css `[data-icon-only]`). A button with only words keeps today's cut.
 *
 * Whether the first word is cut is measured with the label drawn, whatever the button shows now, so the answer
 * depends on the room alone: as the room changes the button switches once each way, with no ellipsis in between (R6).
 * When the words run past the label, the ellipsis takes its own room at the end of what shows, so the first word fits
 * only with the ellipsis after it (`ellipsis`, its width; 0 when the words fit).
 */
export function firstWordCut(label: { right: number }, firstWord: { right: number }, ellipsis = 0): boolean {
  return firstWord.right + ellipsis > label.right + 0.5
}

let measure: CanvasRenderingContext2D | null | undefined
/** The width of "…" in the label's own font. */
function ellipsisWidth(label: Element): number {
  if (measure === undefined) measure = document.createElement("canvas").getContext("2d")
  if (!measure) return 0
  const style = getComputedStyle(label)
  measure.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
  return measure.measureText("…").width
}

/** The words split for the rule: the first word, then the rest with the space before it. */
export function splitFirstWord(words: string): [string, string] {
  const match = /^(\s*\S+)([\s\S]*)$/.exec(words)
  return match ? [match[1], match[2]] : [words, ""]
}

/** A tooltip that starts with a button's whole words (#565, #566), then says what it does. */
export function wholeWordsTip(words: string, tip: React.ReactNode): React.ReactNode {
  if (tip === words || tip === undefined || tip === null || tip === "") return words
  return (
    <>
      <span className="block font-semibold">{words}</span>
      <span className="block">{tip}</span>
    </>
  )
}

/**
 * Sprint 170: a folded button watches only the page's width, so room a neighbour gives back (a bar's notice that went)
 * is seen at the next change. A row that knows its room changed calls this, and every folding button looks again.
 */
const ROOM_CHANGED = "ritemark-room-changed"
export function roomChanged(): void {
  if (typeof document !== "undefined") document.dispatchEvent(new Event(ROOM_CHANGED))
}

const LABEL = '[data-slot="button-label"]'
const FIRST_WORD = '[data-slot="first-word"]'
// Measured before the first paint in a page; a markup render (the tests) has no layout and runs no effect
const useBeforePaint = typeof document === "undefined" ? React.useEffect : React.useLayoutEffect

function useIconWhenNarrow(on: boolean, words: string) {
  const ref = React.useRef<HTMLButtonElement | null>(null)
  useBeforePaint(() => {
    const button = ref.current
    if (!on || !button || typeof ResizeObserver === "undefined") return
    let watchingButton = false
    let pageWidth = -1
    const page = document.documentElement
    const observer = new ResizeObserver((entries) => {
      // The page's height changes as its content grows; only its width can change the room
      const pageEntry = entries.find((entry) => entry.target === page)
      const widthMoved = pageEntry !== undefined && pageEntry.contentRect.width !== pageWidth
      if (pageEntry) pageWidth = pageEntry.contentRect.width
      if (widthMoved || entries.some((entry) => entry.target === button)) check()
    })
    // The button is watched only while it shows its words, when its size is the room's. With its icon alone it is a
    // fixed square, and the page's width says when the room may have come back. Its own switch is never watched,
    // so the observer never reports a change it made itself. Room that comes back while the page keeps its width and
    // the words stay the same (a neighbour that shrinks) is seen at the next change of either.
    const watchButton = (watch: boolean) => {
      if (watch === watchingButton) return
      watchingButton = watch
      if (watch) observer.observe(button)
      else observer.unobserve(button)
    }
    const check = () => {
      const label = button.querySelector(LABEL)
      const first = label?.querySelector(FIRST_WORD)
      if (!label || !first) return
      button.removeAttribute("data-icon-only")
      const overflowing = label.scrollWidth > label.clientWidth
      const cut = firstWordCut(label.getBoundingClientRect(), first.getBoundingClientRect(), overflowing ? ellipsisWidth(label) : 0)
      watchButton(!cut)
      if (cut) button.setAttribute("data-icon-only", "")
    }
    observer.observe(page)
    check()
    // A font that arrives after the first paint widens the words without moving the button's box
    const fonts = document.fonts
    let live = true
    fonts?.addEventListener?.("loadingdone", check)
    // A row whose neighbour gave its room back (a bar's notice gone) says so (`roomChanged`), and the button looks again
    document.addEventListener(ROOM_CHANGED, check)
    void fonts?.ready?.then(() => { if (live) check() })
    return () => {
      live = false
      fonts?.removeEventListener?.("loadingdone", check)
      document.removeEventListener(ROOM_CHANGED, check)
      observer.disconnect()
      button.removeAttribute("data-icon-only")
    }
  }, [on, words])
  return ref
}

/**
 * The icon children and the words of a button drawn as icon, then words; or null, and the children stay as they are:
 * a button with only words keeps its cut, and one with anything after its words (a shortcut, a badge) keeps its order.
 */
export function iconAndWords(children: React.ReactNode): { icons: React.ReactNode[]; words: string } | null {
  const icons: React.ReactNode[] = []
  let words = ""
  for (const child of React.Children.toArray(children)) {
    if (typeof child === "string" || typeof child === "number") words += String(child)
    else if (React.isValidElement(child) && !words) icons.push(child)
    else return null
  }
  return icons.length > 0 && words.trim() ? { icons, words } : null
}

// Sprint 122: forwards its ref (React 18 drops `ref` on a plain function
// component), so a Button can be a Radix trigger — a menu or popover needs the
// trigger's element to place itself.
const Button = React.forwardRef<
  HTMLButtonElement,
  React.ComponentPropsWithoutRef<"button"> &
    VariantProps<typeof buttonVariants> & {
      asChild?: boolean
      /** Use the caller's styles for a control with its own interaction and sizing. */
      unstyled?: boolean
      /**
       * #566: an icon and words that can be cut. Below the room for the first word the button shows its icon alone
       * (see `firstWordCut`). The children are the icon, then the words as text.
       * With "managed", the toolbar sets data-icon-only when the whole label cannot fit.
       */
      iconWhenNarrow?: boolean | "managed"
    }
>(({ className, variant, size, asChild = false, unstyled = false, iconWhenNarrow = false, children, ...props }, forwardedRef) => {
  const Comp = asChild ? Slot : "button"
  const parts = iconWhenNarrow && !asChild ? iconAndWords(children) : null
  const narrowRef = useIconWhenNarrow(iconWhenNarrow === true && parts !== null, parts?.words ?? "")
  const ref = React.useCallback(
    (node: HTMLButtonElement | null) => {
      narrowRef.current = node
      if (typeof forwardedRef === "function") forwardedRef(node)
      else if (forwardedRef) forwardedRef.current = node
    },
    [forwardedRef, narrowRef]
  )
  let content = children
  if (parts && iconWhenNarrow === "managed") {
    content = (
      <>
        {parts.icons}
        <span data-slot="button-label" className="shrink-0 whitespace-nowrap">{parts.words}</span>
      </>
    )
  } else if (parts) {
    const [first, rest] = splitFirstWord(parts.words)
    content = (
      <>
        {parts.icons}
        <span data-slot="button-label" className="min-w-0 truncate">
          <span data-slot="first-word">{first}</span>
          {rest}
        </span>
      </>
    )
  }

  return (
    <Comp
      ref={ref}
      data-slot="button"
      // The words may be cut, so the button may shrink to its room
      className={cn(unstyled ? className : buttonVariants({ variant, size, className }), parts && iconWhenNarrow === true && "min-w-0 max-w-full shrink")}
      {...props}
    >
      {content}
    </Comp>
  )
})
Button.displayName = "Button"

export { Button, buttonVariants }
