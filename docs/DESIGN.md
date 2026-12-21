# Otto design

The look of the widget, and the tokens the dashboard's shadcn/ui theme should reuse in milestone 5. Approved in milestone 3 from the mockup "Otto widget: proposed look". The code is the source of truth for values: `apps/widget/src/ui/theme.ts` and `apps/widget/src/ui/styles.css`.

## Direction: Otto shows its work

Most feedback widgets are a grey form behind a chat bubble. Otto says exactly what it attaches and what it never takes, and shows where the report goes next.

- **Own identity, client's colour.** A deep green-black header and launcher stay Otto's on every site. The client's brand colour appears only where it does a job: the send button, the selected type, the pinned element and focus rings.
- **The host's font.** The widget inherits the page's font family, so it sits naturally on any site. Everything else (sizes, spacing, colour) is fixed and isolated in Shadow DOM.
- **Signature: the loop.** The receipt shows Sent → In Linear → Fixed → Back to you, with a dashed path returning to the start. It reflects real state; milestone 8 completes it in the "it's fixed" notice.
- **Quiet by default.** The launcher is a 40 px pill that never animates for attention. Nothing covers the page on desktop. On mobile, the bottom sheet does, because there is no room otherwise.

Avoid: chat bubbles and avatars, gradients, glassy blur, coloured bars down one side of a box, emoji, glow, modals by reflex, and more than one decorative motion.

## Colour

| Token | Light | Dark | Use |
| --- | --- | --- | --- |
| ink | `#0D1A16` | `#0D1A16` | Header band, launcher, point-at-it bar |
| on-ink | `#EDF3F0` | `#EDF3F0` | Text on ink |
| on-ink-muted | `#A3B6AE` | `#A3B6AE` | Secondary text on ink |
| panel | `#FFFFFF` | `#131B18` | Panel background |
| fg | `#16201C` | `#E7EDEA` | Text |
| muted | `#56635E` | `#9AABA4` | Secondary text |
| line | `#E3E7E4` | `#25322D` | Dividers, decorative borders |
| tint | `#F2F5F3` | `#1A2420` | The "Otto also sends" box, hovers |
| field | `#FFFFFF` | `#0F1613` | Inputs |
| field-line | `#7D8A85` | `#62756E` | Input and chip borders (3:1 against the panel) |
| err-bg / err-line / err-fg | `#FDF1EF` / `#D9988C` / `#8A2416` | `#2A1614` / `#8C4037` / `#F3C7BF` | Error notice |
| accent (default) | `#17785A` | `#17785A` | Otto green, replaced by the client's brand colour |

Brand colour rules (`accentTokens()`):

- Text on the accent is white or ink, whichever contrasts more.
- Where the accent is used as text, it must reach 4.5:1 against the panel (lightened 45% in dark mode), or the plain text colour is used instead.
- Focus rings use the accent only if it reaches 3:1 against the panel.
- Invalid colours fall back to Otto green.

A unit test checks every palette pair and a spread of brand colours against WCAG 2.2 AA.

## Type and space

- Font family: inherited from the host page.
- Sizes (px, never rem, so the host's root font size can't change them): 12 (meta), 13 (secondary), 14 (body), 17 (headings).
- Weights: 400 body, 600 labels, 650 headings and primary buttons.
- Tabular figures for references and counts.
- 4 px spacing unit. Radii: 6 (small controls), 8, 10 (fields and boxes), 16 (panel), 999 (launcher, chips).
- Elevation: shadow in light mode, a 1 px border plus a deeper shadow in dark mode. Never both a coloured border and a glow.

## Components and states

- **Launcher.** Ink pill: wordmark, divider, label. Label and position (bottom right or left) come from project settings; it can be hidden so the host opens Otto with `Otto.open()`.
- **Panel** (368 px; a bottom sheet under 640 px). Header band, question, optional type chips, message, screenshot thumbnail, "Point at it", the "Otto also sends" box with "See exactly what is sent", email (anonymous users only), send.
- **States.** Compose, field error, picking, sending, sent, send error (words kept, "Try again"), API unreachable (works with defaults). Every control has hover and focus-visible states.
- **Mobile.** Bottom sheet with backdrop, 44 px touch targets, 16 px inputs (no iOS zoom).

## Motion

One authored moment: when a report is sent, the first node pops and the accent line sets off towards "In Linear". The panel also fades up 8 px on open (180 ms). Both are off under `prefers-reduced-motion`.

## Words

Short, plain and specific. Say what happened and what happens next: "Sent. Thanks for telling us.", "Couldn't send: the connection dropped. Your words are still here." Every string is overridable per project (`branding.strings`, keys in `apps/widget/src/ui/strings.ts`).
