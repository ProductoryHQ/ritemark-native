# Sprint 182: the composer's mode and effort in words, proof

The Experience lead's "⚡ and ✦ in words" (ritemark-dev `product/design/experience/experiences/composer/`, 72562dc and eea3bf1), for Jarmo's "these two icons next to dropdown are not self evident what they do".

The window was a dev build of this branch in the test channel, with a placeholder Anthropic key (not a credential), so the composer shows. No message was sent. Presses are real mouse clicks. The side bar's width was set by dragging its edge. Dark is the `ritemark-dark` theme. Each crop is the composer, with the open menu above it where there is one. Taken 5 December 2026.

## The shots

| Width (webview) | Auto, thinking Auto | Plans first, thinking Medium |
| --- | --- | --- |
| 392 px | `light-392-idle`, `dark-392-idle` | `light-392-plans-medium`, `dark-392-plans-medium` |
| 299 px (the default side bar) | `light-299-idle`, `dark-299-idle` | `light-299-plans-medium`, `dark-299-plans-medium` |
| 290 px | `light-290-idle`, `dark-290-idle` | |
| 272 px (the last one-row width with Auto) | `light-272-idle`, `dark-272-idle` | |
| 240 px | `light-240-idle`, `dark-240-idle` | `light-240-plans-medium`, `dark-240-plans-medium` |

Also:
- `light-299-model-menu`, `dark-299-model-menu`: the model's menu, with the Thinking scale under the models, Medium chosen.
- `dark-240-model-menu`: the same at 240 px, where the scale takes two rows.
- `light-299-mode-menu`, `dark-299-mode-menu`: the mode's menu, Asks first, Auto and Plans first, each with its line naming the AI.
- `dark-299-chatgpt-high`: ChatGPT at High, "GPT-6.2 Sol · High". Each AI keeps its own level.

Not shot: an AI without levels (OpenCode before its session advertises them, or Gemini). Neither was set up in the window. Then the menu has no Thinking section and the label no level (`composerWords.test.ts`: `effortStops(null)` is empty, `effortSuffix` is empty).

## Read from the page

| Width | Auto, no level | Plans first, · Medium |
| --- | --- | --- |
| 392 | 1 row, "Sonnet 5.5" whole | 1 row, "Sonnet 5.5 · Medium" whole |
| 299 | 1 row, whole | 2 rows, "Sonne… · Medium" |
| 290 | 1 row, "Sonnet 5…" | |
| 272 | 1 row, "Son…" | |
| 240 | 2 rows, whole | 2 rows, whole; the mode starts the second row |

At every width in both states: the level is never cut (its right edge is left of the chevron), and Send's right edge is 5 px inside the box's.

## What the shots changed in the code

The first run, on the PR's head e41e2a8b, found the level cut. With "Plans first" and "· Medium", the level ran under the chevron at 290 to 330 px and at 240 to 270 px, the default side bar included.

The cause: the row wrapped at a fixed 290 px, measured for "Auto" with no level. But the words make the row's least width depend on what it shows. "Plans first" is 70 px, "Auto" 45. " · Medium" adds 52 px to the model. The least row runs from about 179 px to about 256 px, so a webview from about 261 to about 338 px.

The fix:
- The row wraps by its contents, at no fixed width (`flex-wrap`).
- The model's button starts at its least width and grows to its whole name. The least width is "Son…" (1.75rem), the level, the chevron and the button's padding and border, measured in `ModelMenu` as `--model-min`. So the name shortens before anything wraps, and the level is never cut.
- When the row can't hold everything, the microphone and Send go to a second row at its right end, as in PR 2d (the Experience lead's (a)). If the first row still can't hold the mode, the mode starts the second row.
- With "Auto" and no level, one row now holds down to 272 px, where it was 290.

Two more, from the same shots:
- The space before "·" fell away ("Sonnet 5.5· Medium"): the space is the flex item's first character. The level's span keeps it (`whitespace-pre`).
- At 299 px the Thinking scale wrapped with "Max" alone on a second row. The stops' padding went from 4 px to 2 px a side, so the six stops fit one row at 299 px. At 240 px they take two rows, four and two.
