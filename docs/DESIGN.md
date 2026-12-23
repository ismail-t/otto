# Otto design

The look of the widget, and the tokens the dashboard's shadcn/ui theme should reuse in milestone 5. Approved in milestone 3 from the mockup "Otto widget: proposed look". The code is the source of truth for values: `apps/widget/src/ui/theme.ts` and `apps/widget/src/ui/styles.css`.

## Direction: Otto shows its work

Most feedback widgets are a grey form behind a chat bubble. Otto says exactly what it attaches and what it never takes, and shows where the report goes next.

- **Always Otto.** A white launcher pill with the Otto wordmark, a white panel with the wordmark in a quiet header, and Otto green. The same on every site: no client name, colour, logo or wording (decided 2026-12-23).
- **The host's font.** The widget inherits the page's font family, so it sits naturally on any site. Everything else (sizes, spacing, colour) is fixed and isolated in Shadow DOM.
- **Quiet by default.** The launcher is a 40 px pill that never animates for attention. Nothing covers the page on desktop. On mobile, the bottom sheet does, because there is no room otherwise.

Avoid: chat bubbles and avatars, gradients, glassy blur, coloured bars down one side of a box, emoji, glow, modals by reflex, and more than one decorative motion.

## Colour

Light only. There is no dark mode, and a computer set to dark mode does not change the widget or the dashboard (decided 2026-12-22).

| Token | Value | Use |
| --- | --- | --- |
| panel | `#FFFFFF` | Panel background |
| fg | `#16201C` | Text |
| muted | `#56635E` | Secondary text |
| line | `#E3E7E4` | Dividers, decorative borders |
| tint | `#F2F5F3` | The "See what's sent" details, hovers |
| field | `#FFFFFF` | Inputs |
| field-line | `#7D8A85` | Input and chip borders (3:1 against the panel) |
| err-bg / err-line / err-fg | `#FDF1EF` / `#D9988C` / `#8A2416` | Error notice |
| accent | `#17785A` | Otto green: the send button, the pinned element and focus rings. White text on it |

A unit test checks every palette pair, and Otto green as a fill, as text and as a focus ring, against WCAG 2.2 AA.

## Type and space

- Font family: inherited from the host page.
- Sizes (px, never rem, so the host's root font size can't change them): 12 (meta), 13 (secondary), 14 (body), 17 (headings).
- Weights: 400 body, 600 labels, 650 headings and primary buttons.
- Tabular figures for references and counts.
- 4 px spacing unit. Radii: 6 (small controls), 8, 10 (fields and boxes), 16 (panel), 999 (launcher, chips).
- Elevation: a soft shadow. Never both a coloured border and a glow.

## Components and states

- **Launcher.** White pill with a light border and soft shadow: wordmark, divider, "Feedback". Its position (bottom right or left) comes from project settings; it can be hidden so the host opens Otto with `Otto.open()`.
- **Panel** (368 px; a bottom sheet under 640 px). Kept to the essentials (decided 2026-12-23):
  - Header: the wordmark, "Your feedback" once this person has sent something, and close.
  - The message box, with "What's going on?" as its placeholder and label. Ctrl/⌘ + Enter sends.
  - The screenshot, taken automatically, with × to remove it, and "Point at it" as an icon button.
  - One line, "Also sends …", with "See what's sent" to open the full list and the "never" promise.
  - Send.
  - No type buttons (the AI works it out; the site can still pass `Otto.open({ type })`) and no email field (Otto never writes back to the person).
- **Next to what it's about.** On desktop, once an element is pinned ("Point at it", or a prompt about an element), the panel moves next to it like a comment on the page and the element gets an Otto-green outline: below it if there's room, else above, else beside it, kept 16 px inside the screen. It follows the element when the page scrolls and goes back to its corner when the element is unpinned or scrolled away. Phones keep the bottom sheet.
- **Sent.** "Sent. Thanks for telling us." with the reference. It closes itself after 6 s, unless the pointer is over the panel or the person has used the keyboard there; no Done button.
- **Before sending.** Pressing Send can bring up one step, at most once per feedback, and only when the AI has something to add:
  - "Looks like others reported this too": the open issue's neutral one-line description, "Yes, that's it" (focused; it sends at once) and "No, it's different".
  - "A quick follow-up": one question with 2 or 3 answers to tap (a tap sends), "Or in your own words" with Send, "Skip and send", and "Edit your feedback".
  - If both apply, the match comes first; "No" leads to the question. Both are skipped if the check takes over 4 s.
- **Your feedback.** What this person sent from this browser: their words, the reference and when. Stored in the browser only (20 items, 180 days), separately for each signed-in user. No status: Otto never says when something is fixed.
- **States.** Compose, field error, picking, others reported this, follow-up, sending, sent, your feedback, send error (words kept, "Try again"), API unreachable (works with defaults). Every control has hover and focus-visible states.
- **Mobile.** Bottom sheet with backdrop, 44 px touch targets, 16 px inputs (no iOS zoom).

## Motion

The panel fades up 8 px on open (180 ms), and not at all under `prefers-reduced-motion`. Nothing else moves.

## Words

Short, plain and specific. Say what happened and what happens next: "Sent. Thanks for telling us.", "Couldn't send: the connection dropped. Your words are still here." The same words on every site (`apps/widget/src/ui/strings.ts`); projects can't change them, and they never name the project. Never promise to tell the person when something is fixed.
