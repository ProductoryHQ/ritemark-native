# Sprint 182 PR 2d: proof

The decluttered composer, built to the Experience lead's design (ritemark-dev `product/design/experience/experiences/composer/`, 6717734 and f46d409), for Jarmo's "Ask experience how to declutter the composer area".

The window was a dev build of this branch in the test channel, with a placeholder Anthropic key (not a credential), so the composer shows. No message was sent. The microphone is PR 1's stand-in: `getUserMedia` returns a looped spoken sentence. Presses are real mouse clicks. The sheet's width was set by dragging its edge. Dark is the `ritemark-dark` theme. Each crop is the composer.

| Width (webview) | Light | Dark |
| --- | --- | --- |
| 392 px | `light-392-idle`, `light-392-recording` | `dark-392-idle`, `dark-392-recording` |
| 299 px (the default side bar) | `light-299-idle`, `light-299-recording` | `dark-299-idle`, `dark-299-recording` |
| 266 px (the last one-row width) | `light-266-idle`, `light-266-recording` | `dark-266-idle`, `dark-266-recording` |
| 240 px | `light-240-idle`, `light-240-recording` | `dark-240-idle`, `dark-240-recording` |
| 220 px | `light-220-idle`, `light-220-recording` | `dark-220-idle`, `dark-220-recording` |

Also:
- `light-299-ai-info-open`: AI info, pressed in the line under the box, opens the AI information panel.
- `light-299-plus-pressed` and `light-299-plus-file-picker`: the + opens the file picker. The picker's path line is cropped out: it shows the run's temporary folder.

**Read from the page at every width, in both themes:**

| Width | Rows | Model button | Send's right edge / box's right edge | Line under the box |
| --- | --- | --- | --- | --- |
| 392 | 1 | 57 px ("Sonnet 5.5") | 319 / 324 | Claude can make mistakes. Check its work. AI info |
| 299 | 1 | 57 px ("Sonnet 5.5") | 226 / 231 | Claude can make mistakes. AI info |
| 266 | 1 | 41 px ("Sonn…") | 193 / 198 | Claude can make mistakes. AI info |
| 240 | 2 | 57 px | 167 / 172 | AI info |
| 220 | 2 | 49 px | 147 / 152 | AI info |

Recording gives the same rows and edges.

**Why two rows below 266 px.** The row at its smallest is about 183 px:
- \+ 24, the model at "Son…" 40, ⚡ 24, ✦ 24, the microphone 24, Send 24;
- 3 px gaps and 8 px padding.

The box is the webview less 82 px (the 56 px chats rail, padding 24, border 2). So one row holds down to a 266 px webview. Below that, the microphone and Send fill a second row from its right end, and +, the model, ⚡ and ✦ keep the first. Nothing goes into a menu (the Experience lead's (a), 4 December). The design's 240 px frame had left out the chats rail; its README now says so.

## The model's name on the row's centre line

Jarmo, 4 December 2026, from a close-up of the row: "Text Sonnet 5.5 is not properly middle aligned".

Measured in the page: the centre of the name's ink against the centre of +, the chevron and the icons. The ink is the text's cap height to its baseline; "Sonnet 5.5" has no descenders.

| | Ink centre | Icons' centre | Off by |
| --- | --- | --- | --- |
| Before (16.5 px line box) | 776.4 | 777.3 | 0.9 px high |
| After (`leading-none`, an 11 px line box) | 777.2 | 777.3 | 0.1 px |

The same at 392 and 299 px, in Light and Dark. The crops show the row from + to ✦, scaled 4×:
- `align-before-light-392`, `align-after-light-392`;
- `align-before-light-299`, `align-after-light-299`;
- `align-before-dark-392`, `align-after-dark-392`;
- `align-before-dark-299`, `align-after-dark-299`.
