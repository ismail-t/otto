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
| tint | `#F2F5F3` | The "Otto also sends" box, hovers |
| field | `#FFFFFF` | Inputs |
| field-line | `#7D8A85` | Input and chip borders (3:1 against the panel) |
| err-bg / err-line / err-fg | `#FDF1EF` / `#D9988C` / `#8A2416` | Error notice |
| accent | `#17785A` | Otto green: the send button, the selected type, the pinned element and focus rings. White text on it |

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
- **Panel** (368 px; a bottom sheet under 640 px). Header band with the wordmark, question, optional type chips, message, screenshot thumbnail, "Point at it", the "Otto also sends" box with "See exactly what is sent", send. No email field: Otto never writes back to the person (decided 2026-12-23).
- **States.** Compose, field error, picking, sending, sent, send error (words kept, "Try again"), API unreachable (works with defaults). Every control has hover and focus-visible states.
- **Mobile.** Bottom sheet with backdrop, 44 px touch targets, 16 px inputs (no iOS zoom).

## Motion

The panel fades up 8 px on open (180 ms), and not at all under `prefers-reduced-motion`. Nothing else moves.

## Words

Short, plain and specific. Say what happened and what happens next: "Sent. Thanks for telling us.", "Couldn't send: the connection dropped. Your words are still here." The same words on every site (`apps/widget/src/ui/strings.ts`); projects can't change them, and they never name the project. Never promise to tell the person when something is fixed.
