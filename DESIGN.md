# Ovis Design System

Extracted from the shipped client (`src/styles.css`, `src/components/*`), not invented. The machine
copy of every token is the `:root` block in `src/styles.css`; every table below mirrors it value for
value. When a component needs a value that is not here, add it to both first.

## 1. Atmosphere & Identity

The herdr look (amber) is a warm terminal: an amber-phosphor console on lamp-lit graphite (dark) or ledger paper (light),
with chat-app clarity. Tonal surfaces and hairlines keep the chrome out of the way. There is ONE
chrome color, amber: focus, the chosen lens, the terminal cursor and the user's own action (Send, primary
buttons). Agent states carry the remaining saturated colors and none of them is amber. The user's
chat turns are softly accent-tinted raised cards (`--bubble-bg`, `--bubble-edge`), so sent messages
stand out from long assistant prose and neutral tool/code cards without turning a long thread into a
wall of saturated color. The mode follows the system's
by default, dark and light draw the same hierarchy, and comfortable or compact density changes scale without
changing information architecture. A new browser starts on the Codex theme (dark and light), which
draws this hierarchy in Codex's neutral surfaces and blue accent; amber, charcoal, Catppuccin and
herdr's built-in themes are picked in Settings → Appearance → Dark theme and Light theme. Amber
stays the base every theme block overrides and the look a browser keeps when it saved a theme
while amber was the default; the saved theme, not amber, is the page's first frame (see Rules). Settings are saved on a user's first
change, so a browser that never changed one moves to Codex with everyone new.

The sidebar is one grid: a leading cell that says who or what a row is (the coding agent's brand
mark, else the place's own glyph), a title, and a trailing cell that says how it is. Workspaces
and Agents are independent lists, as in herdr's Spaces and Agents panels; tab and pane navigation
stays over the terminal and in the palette. Sections are parted by space and a dim head, never by
a rule; the Agents list's workspace cards are an edge around rows, not a line between sections.
Hover and selection are one neutral fill at two strengths, with no stroke around a selected row.
Brand marks are the only color there that is not a state, and a ready row draws no state at all.
Amber connects focus, the chosen lens glyph and the terminal cursor.

Messages say only what the person needs now, not everything the app knows:
- Something to do: one sentence and the control that does it ("Couldn't attach [Try again]").
- Only waiting: one muted phrase, in one place ("Connecting…"); never the same state twice on screen.
- Causes, internals and conditions stay folded away (a Details toggle) or appear only when they
  apply. A known cause is the sentence ("PC disk is full"); a generic fallback never pushes it aside.
- Another PC's answer the server will not hold (past its size ceiling, or unreadable where a
  watcher's prompt must be redacted, `server/remote-json.ts`) is said in one of two fixed sentences
  in the user's language, never with any of the answer, its address or its size. They sit where
  each surface already puts the server's words: a PC's state line, its setup dialog's error
  (`machineErrorText`), and the Details of any request the PC proxy refused (`errorFrom` in
  `lib/api.ts`, by the 502 code). Nothing new is drawn. None of the reference apps (the Codex and
  Claude apps, Paseo, T3 Code) relays a second PC's bridge, so there is no app precedent to follow;
  this applies the known-cause rule above.
- A PC that herdr-core says stops programs at logout follows `hc machine ls`: one warning mark
  beside its existing name. For a lone PC, use the desktop status bar or the phone drawer's top
  bar, where that PC is already named. The tooltip gives the fix; no row or control is added.
- One situation, one message, one place.
- A device signing in to the account asks nothing: it opens every PC of the account. There is
  no sign-in card to confirm.
- A device waiting at a PC may also be approved from an already trusted device connected to
  that PC. This is optional, never a gate. Show one modal card with the three candidate numbers,
  Approve disabled until one is picked, and Not now. Not now only hides it there; the PC screen
  and `ovis approve` stay open. Use the existing Ovis pairing card rather than a terminal
  permission dialog: this decision is about a PC connection, not an agent tool call.
  A wrong pick ends the request: the card closes and one line among the device notices names the
  device that was turned away and says why, until it is dismissed or that device is approved.
  The numbers stack in one column; in a window too short for three rows (a phone on its side)
  they sit side by side, so all three and both buttons show without scrolling.
  The waiting device says both ways in, the PC or a device already in use, wherever a trusted
  device may approve; a number typed from the PC's screen and a first join name the PC alone.
- Letting a device in by pairing is **Approve** on every surface: the PC's button, the trusted
  device's card, and each line on the waiting device that points at it. **Allow** is only for a
  Tailscale device that a PC removed and that asks to get back in.
- The resting screen is calm: a destructive control looks neutral until it asks to confirm;
  danger color is for the moment of risk. PC removal is the exception: its red tint and border
  stay visible before and after the first click arms the second, so the destructive consequence is
  clear before confirmation. T3 Code's [outlined destructive button](https://github.com/pingdotgg/t3code/blob/main/apps/web/src/components/ui/button.tsx)
  is a reference for restrained destructive treatment and focus feedback; this uses herdr's
  existing danger tokens and borrows no code. A hovered danger button keeps its tint and border
  everywhere in the app, never the neutral hover fill, and draws that border twice as thick, so the
  pointer still shows. A pending PC removal keeps its full strength so its warning text and border
  stay readable in every theme; disabled because another action of the panel is running, Remove PC
  dims like its neighbours.

## 2. Color

### Palette

Only tokens overridden by `[data-theme="light"]` have a light value. Both columns are literal CSS.

<!-- BEGIN GENERATED THEMES -->
| Role | Token | Dark | Light |
|------|-------|------|-------|
| Surface/base | `--bg` | `#12100e` | `#eeeae2` |
| Surface/panel | `--bg-panel` | `#181613` | `#faf8f3` |
| Surface/elevated | `--bg-elevated` | `#211e1a` | `#f2eee6` |
| Surface/hover | `--bg-hover` | `#2a2621` | `#e8e2d6` |
| Surface/input | `--bg-input` | `#1c1916` | `#fffdf9` |
| Border | `--border` | `#2d2924` | `#dcd4c6` |
| Border/strong | `--border-strong` | `#3e3830` | `#c5baa8` |
| Legacy bubble edge (unused) | `--bubble-border` | `transparent` | `var(--border)` |
| Text/primary | `--text` | `#d8d0c3` | `#2a251f` |
| Text/dim | `--text-dim` | `#9b9183` | `#685e52` |
| Text/strong | `--text-strong` | `#f2ebdf` | `#16120d` |
| Accent | `--accent` | `#f0a830` | `#8c5000` |
| Accent/tint | `--accent-tint` | `rgba(240, 168, 48, 0.13)` | `rgba(140, 80, 0, 0.1)` |
| Primary | `--primary` | `#f0a830` | `#c57d12` |
| Primary/hover | `--primary-hover` | `#f6bb55` | `#d48c1f` |
| Primary/text | `--primary-text` | `#1b1407` | `#1b1407` |
| Primary/tint | `--primary-tint` | `rgba(240, 168, 48, 0.16)` | `rgba(197, 125, 18, 0.14)` |
| Status/idle | `--status-idle` | `#9b9183` | `#685e52` |
| Status/working | `--status-working` | `#6cb8d6` | `#155a72` |
| Status/blocked | `--status-blocked` | `#ff7b70` | `#a82323` |
| Status/done | `--status-done` | `#93c36b` | `#2f6317` |
| Working/tint | `--status-working-tint` | `rgba(108, 184, 214, 0.14)` | `rgba(21, 90, 114, 0.12)` |
| Blocked/tint | `--status-blocked-tint` | `rgba(255, 123, 112, 0.14)` | `rgba(168, 35, 35, 0.12)` |
| Done/tint | `--status-done-tint` | `rgba(147, 195, 107, 0.14)` | `rgba(47, 99, 23, 0.12)` |
| Indicator/working | `--indicator-working` | `#f9e2af` | `#df8e1d` |
| Indicator/blocked | `--indicator-blocked` | `#f38ba8` | `#d20f39` |
| Indicator/done | `--indicator-done` | `#94e2d5` | `#179299` |
| Indicator/idle | `--indicator-idle` | `#a6e3a1` | `#40a02b` |
| Indicator/unknown | `--indicator-unknown` | `#6c7086` | `#9ca0b0` |
| Danger/tint | `--danger-tint` | `rgba(255, 123, 112, 0.12)` | `rgba(168, 35, 35, 0.1)` |
| Danger/text | `--danger-text` | `#ffd9d4` | `#8f1d1d` |
| Notice | `--notice` | `#e8c55c` | `#7a5a00` |
| Overlay/scrim | `--scrim` | `rgba(8, 6, 4, 0.55)` | `rgba(40, 32, 22, 0.35)` |
| Drawer shadow | `--shadow-drawer` | `0 0 40px rgba(0, 0, 0, 0.6)` | `0 0 40px rgba(40, 32, 22, 0.22)` |
| Popover shadow | `--shadow-pop` | `0 16px 48px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--border)` | `0 16px 48px rgba(40, 32, 22, 0.16), 0 0 0 1px var(--border)` |
| Card shadow | `--shadow-card` | `0 4px 16px rgba(0, 0, 0, 0.35)` | `0 4px 16px rgba(40, 32, 22, 0.07)` |
| Document surface | `--pdf-page` | `#ffffff` | `#ffffff` |
| Terminal/background | `--term-bg` | `#181613` | `#faf8f3` |
| Terminal/foreground | `--term-fg` | `#d8d0c3` | `#2a251f` |
| Terminal/cursor | `--term-cursor` | `#f0a830` | `#8c5000` |
| Terminal/selection | `--term-selection` | `#4a3d26` | `#f0d9ae` |
| Syntax/keyword | `--syntax-keyword` | `#e8875f` | `#a33a17` |
| Syntax/string | `--syntax-string` | `#a8c17c` | `#4b6b18` |
| Syntax/number | `--syntax-number` | `#d6a0c9` | `#8a3f7a` |
| Syntax/type | `--syntax-type` | `#6cb8d6` | `#155a72` |
| Syntax/variable | `--syntax-variable` | `#e0c08f` | `#7a5418` |
| Syntax/meta | `--syntax-meta` | `#b49dd6` | `#5d4791` |
| Alert/background | `--droplet-bg` | `#000` | `#000` |
| Alert/text | `--droplet-text` | `#f5f5f7` | `#f5f5f7` |
| Alert/dim text | `--droplet-text-dim` | `rgba(245, 245, 247, 0.62)` | `rgba(245, 245, 247, 0.62)` |
| Alert/blocked | `--droplet-blocked` | `#ff8a80` | `#ff8a80` |
| Alert/done | `--droplet-done` | `#9fd47a` | `#9fd47a` |
| Alert/mark background | `--droplet-mark-bg` | `rgba(255, 255, 255, 0.1)` | `rgba(255, 255, 255, 0.1)` |
| Alert/ring | `--droplet-ring` | `rgba(255, 255, 255, 0.1)` | `rgba(255, 255, 255, 0.1)` |
| Alert/shadow | `--droplet-shadow` | `rgba(0, 0, 0, 0.35)` | `rgba(0, 0, 0, 0.35)` |

### Light terminal ANSI colours

Each colour is at least 4.5:1 on its row's `--term-bg`. Dark rows use xterm's defaults.
Normal and bright slots may share a colour to preserve the palette while keeping both readable.

| ANSI | xterm key | amber | charcoal | codex | catppuccin | catppuccin-latte | tokyo-night-day | gruvbox-light | one-light | solarized-light | kanagawa-lotus | rose-pine-dawn |
|------|-----------|-------|-------|-------|-------|-------|-------|-------|-------|-------|-------|-------|
| 0 | `black` | `#2a251f` | `#242424` | `#1a1c1f` | `#4c4f69` | `#4c4f69` | `#3760bf` | `#3c3836` | `#383a42` | `#556a72` | `#545464` | `#464261` |
| 1 | `red` | `#a82323` | `#b3261e` | `#b3261e` | `#ac0c2f` | `#ac0c2f` | `#90001b` | `#9d0006` | `#a51110` | `#b60006` | `#95002b` | `#873a52` |
| 2 | `green` | `#2f6317` | `#22743a` | `#22743a` | `#28651b` | `#28651b` | `#405b1f` | `#676200` | `#287c2a` | `#5d6e00` | `#4a6228` | `#286983` |
| 3 | `yellow` | `#8c5000` | `#8a5300` | `#8a5300` | `#8a5710` | `#8a5710` | `#6c4d1f` | `#8e5100` | `#995f00` | `#8a5f00` | `#625b2a` | `#9e5600` |
| 4 | `blue` | `#155a72` | `#0b6e8a` | `#0b6e8a` | `#1750bf` | `#1750bf` | `#004db6` | `#076678` | `#2f64dd` | `#006baf` | `#4d699b` | `#286983` |
| 5 | `magenta` | `#8a3f7a` | `#6f42c1` | `#6f42c1` | `#712fc6` | `#712fc6` | `#7847bd` | `#8f3f71` | `#a626a4` | `#c12073` | `#624c83` | `#755f8d` |
| 6 | `cyan` | `#0f6b6f` | `#0f6f74` | `#0f6f74` | `#0e6b70` | `#0e6b70` | `#005f4a` | `#316b48` | `#0072a9` | `#00746d` | `#216276` | `#33717c` |
| 7 | `white` | `#685e52` | `#5f5b56` | `#5f5b56` | `#5c5f77` | `#5c5f77` | `#41508a` | `#504945` | `#686b77` | `#5a6a6c` | `#43436c` | `#605b78` |
| 8 | `brightBlack` | `#5a5045` | `#4e4b47` | `#4e4b47` | `#64677d` | `#64677d` | `#41508a` | `#504945` | `#686b77` | `#586e75` | `#43436c` | `#605b78` |
| 9 | `brightRed` | `#c42b2b` | `#c92d24` | `#c92d24` | `#c41545` | `#c41545` | `#90001b` | `#9d0006` | `#a51110` | `#b60006` | `#95002b` | `#873a52` |
| 10 | `brightGreen` | `#3b741c` | `#277d3f` | `#277d3f` | `#2f7620` | `#2f7620` | `#405b1f` | `#676200` | `#287c2a` | `#5d6e00` | `#4a6228` | `#286983` |
| 11 | `brightYellow` | `#9d5a00` | `#9f6100` | `#9f6100` | `#905c13` | `#905c13` | `#6c4d1f` | `#8e5100` | `#995f00` | `#8a5f00` | `#625b2a` | `#9e5600` |
| 12 | `brightBlue` | `#1d6f8c` | `#1a7391` | `#1a7391` | `#0b59f4` | `#0b59f4` | `#004db6` | `#076678` | `#2f64dd` | `#006baf` | `#4d699b` | `#286983` |
| 13 | `brightMagenta` | `#a24b90` | `#7f52d1` | `#7f52d1` | `#8839ef` | `#8839ef` | `#7847bd` | `#8f3f71` | `#a626a4` | `#c12073` | `#624c83` | `#755f8d` |
| 14 | `brightCyan` | `#117676` | `#13767e` | `#13767e` | `#13737a` | `#13737a` | `#005f4a` | `#316b48` | `#0072a9` | `#00746d` | `#216276` | `#33717c` |
| 15 | `brightWhite` | `#16120d` | `#111111` | `#0d0d0d` | `#4c4f69` | `#4c4f69` | `#3760bf` | `#3c3836` | `#383a42` | `#556a72` | `#545464` | `#464261` |
<!-- END GENERATED THEMES -->

The glass tokens are expressions over the palette above, not colors of their own:

| Role | Token | Dark | Light |
|------|-------|------|-------|
| Glass bar | `--bar-bg` | `color-mix(in srgb, var(--bg-panel) 72%, transparent)` | same expression |
| Glass card | `--card-glass` | `color-mix(in srgb, var(--bg-elevated) 80%, transparent)` | same expression |
| Glass blur | `--glass-blur` | `saturate(180%) blur(20px)` | same |
| Surface/canvas | `--surface-canvas` | `var(--bg)` | `var(--bg)` |
| Surface/chrome | `--surface-chrome` | `var(--bg-panel)` | `var(--bg-elevated)` |
| Surface/raised | `--surface-raised` | `var(--bg-elevated)` | `var(--bg-panel)` |
| Surface/overlay | `--surface-overlay` | `var(--bg-elevated)` | `var(--bg-input)` |
| Surface/navigation | `--bg-nav` | `var(--bg)` | `var(--bg-panel)` |
| Chat bubble background | `--bubble-bg` | `color-mix(in srgb, var(--accent) 9%, var(--bg))` | same expression |
| Chat bubble border | `--bubble-edge` | `color-mix(in srgb, var(--accent) 28%, var(--border))` | same expression |
| Border/input | `--border-input` | `color-mix(in srgb, var(--text-dim) 78%, var(--border-strong))` | same expression |
| Border/contrast | `--border-contrast` | `var(--border-strong)` | `var(--border-strong)` |
| Status/reconnecting | `--status-reconnecting` | `var(--notice)` | `var(--notice)` |
| Marker/idle | `--status-marker-idle` | `var(--text-dim)` | `var(--text-dim)` |
| Status ink | `--status-ink` | `var(--bg-panel)` | `var(--bg-panel)` |
| Minimap tick | `--minimap-tick` | `var(--text-dim)` | `var(--text-dim)` |
| Switch thumb on | `--switch-thumb-on` | `var(--primary)` | `var(--accent)` |
| Switch track | `--switch-track-bg` | `color-mix(in srgb, var(--text) 9%, transparent)` | `color-mix(in srgb, var(--text) 6%, transparent)` |
| Breathe min opacity | `--breathe-min-opacity` | `0.68` | same |
| Menu shadow | `--shadow-menu` | `0 8px 24px rgba(0, 0, 0, 0.28)` | `0 8px 24px rgba(40, 32, 22, 0.08)` |
| Switch thumb shadow | `--shadow-thumb` | `0 1px 2px rgba(0, 0, 0, 0.18), 0 0 0 var(--hairline) color-mix(in srgb, var(--text) 10%, transparent)` | same expression |
| Selection background | `--selection-bg` | `color-mix(in srgb, var(--accent) 28%, transparent)` | same expression |
| Selection text | `--selection-text` | `var(--text-strong)` | `var(--text-strong)` |
| Caret | `--caret-color` | `var(--accent)` | `var(--accent)` |
| Scrollbar thumb | `--scrollbar-thumb` | `var(--border-strong)` | `var(--border-strong)` |
| Scrollbar track | `--scrollbar-track` | `transparent` | `transparent` |

`--border-contrast` is the edge of a field, a card, a chip or a switch that must stay readable when
the OS asks for more contrast: the strong border by default, the text ink under
`prefers-contrast: more`, where `--border-input` and `--bubble-edge` take it too (the same block turns the glass bars
and cards opaque and `--border` strong). `--status-ink` is the numeral drawn on a status fill (the
More button's waiting count): the panel's paper, which every palette's `--status-blocked` clears at
6:1 or more (the contrast test floors the status colours at 4.5:1 on every row surface the other way
round, and the ratio is symmetric).

`--pdf-page` is the one color with the same value in both columns, on purpose: a PDF page is
paper, not UI, and the viewer (`.file-viewer-pdf`) must not tint it for the theme. It is named in
`src/styles.css` under the same note and no theme or palette block overrides it.

### Themes

`settings.darkTheme` and `settings.lightTheme` (both `codex` by default) name the theme each mode
draws. The resolved entry is written as `data-theme` (its mode) and `data-palette` (its id). Any
theme can be picked on either side. Picking one half of a herdr pair also sets the other side to
its sibling, but only while that side still holds `codex` (the default, even if picked by hand),
`amber` (the default before it) or the sibling of the previous pick; any other value is kept. A
dark theme picked for light mode still draws dark.
The themes are amber, charcoal, codex, catppuccin and black plus herdr's built-ins; herdr's `terminal` theme is
not offered. The tables above are amber, the base blocks; every other theme overrides them in a
`[data-theme][data-palette]` block of `src/styles.css`.

The theme blocks of `src/styles.css` are the theme table and the one place a theme color is
edited: `:root` is dark amber, `[data-theme="light"]` is light amber and
`[data-theme="<mode>"][data-palette="<id>"]` is every other entry. `bun run generate:themes`
(`scripts/generate-themes.ts`) reads them and writes the copies: `src/lib/themes.generated.ts`
(the supported entries with their roles, xterm colors, panel color and page surface `bg`), the amber table above
between its `GENERATED THEMES` markers, the `theme-color` tag in `index.html` and the manifest's
`theme_color` and `background_color`. Never edit those copies by hand; `--check` fails when one
is stale. The tables list amber's UI roles and every light row's terminal ANSI colours; read
another theme's UI values in its block. A herdr theme
starts from `bun scripts/herdr-theme-proposal.ts`. Every role whose value differs from the raw
herdr mapping (`mapTheme`), including repairs the proposal tool already made, is listed in
`scripts/herdr-theme-overrides.ts` with its dE and reason; every entry passes AA on its
committed hex.

**Imported themes.** A theme can also come from a file the user imports in Settings → Appearance
([docs/themes.md](docs/themes.md)): a name and the sixteen Base16 seeds of a dark side, a light
side or both, and nothing else. No code or CSS is read from a file. The public contract is the
seeds, not the roles above, so a role can be renamed, split or added without breaking a theme
file. `src/lib/themeDerive.ts` derives every role, `--notice-tint`, herdr's `--indicator-*` state
colours and a light row's ANSI colours from the seeds and holds them to
`src/lib/themeContrast.ts`, the one list of floors `themes.contrast.test.ts` checks the built-in
themes against: a colour under a floor keeps its hue and moves in lightness by the smallest step
that clears it, and a surface the text could only be read on by moving far (more than dE 12 past
reading on the background) moves toward the background instead. `--bg-hover`, the hovered and
selected row and the terminal's selection, is never under 1.05:1 on `--bg`: one that would end
there takes a 1.2:1 step off it instead, the built-in themes' median. Which side a block is filed
under is told by the colours the file wrote (light text on a darker ground is dark), never by what
the file calls it, and the row's mode by what they are once they read. A scheme that
already reads is drawn as written.
`settings.customThemes` holds the imported themes (12 at most) and the one chosen for each side,
which is drawn in place of that side's `darkTheme` or `lightTheme`; those keep their value under
it. The row is `data-palette="custom"` over the side's amber base block, with its colours set as
custom properties on `<html>`, and a built-in row takes them off again. The design follows Warp's
custom themes, a small file of colours the app draws its interface from; it differs in reading
Base16, so the schemes that exist work as they are, and in checking contrast when a file is
imported.

The user's bubbles (`.chat-bubble`, `.pending-message-bubble`, `.setup-preview-user`) draw
`--bubble-bg` (9% `--accent` over `--bg`) inside `--bubble-edge` (28% `--accent` over `--border`),
both derived in `:root` so no palette needs an override of its own (#4329). Every built-in theme
keeps `--text`, `--text-strong` and `--text-dim` at 4.5:1 on `--bubble-bg`, the fill at 1.08:1 and
the edge at 1.5:1 on `--bg` (`themes.contrast.test.ts`). An imported theme keeps the text floor
(`themeDerive.ts` moves its text, or its accent as a last resort); how far its bubble stands off
the canvas follows its accent and `base02`. `--bubble-border`, the edge of the neutral bubble
before #4329, is drawn by nothing now: it stays in the theme blocks (`transparent` in dark amber,
charcoal and Codex, `var(--border)` elsewhere) only for the frozen palette parity baseline.

- **Charcoal** is a neutral Ghostty-style dark: near-black canvas, a slightly lighter panel and
  terminal, a near-white accent and primary, and muted agent states. It keeps amber's rounded
  corners and card shadow. In light it's plain paper with an ink accent and cursor.
- **Codex** copies the Codex desktop app's default theme export: surface `#ffffff` / `#181818`,
  ink `#1a1c1f` / `#ffffff` and accent `#3a83f7`. The chrome sits one quiet step off the surface,
  the primary control is ink as Codex's send button, and agent states and code take Codex's
  diff and skill colors, moved in lightness only as far as AA needs.
- **Catppuccin** follows [catppuccin.com/palette](https://catppuccin.com/palette/), its style guide
  and its Zed port: Mocha in dark, Latte in light. In both the content (chat canvas `--bg`,
  terminal) is Base, the chrome (`--bg-panel`: sidebar, the header over it and on a phone, tabs) and elevated surfaces Mantle,
  dimmed text Subtext1, cursor Rosewater, selection Overlay2 at 25% over Base. Dark uses palette
  colors, with only the primary hover (Mauve lightened) and the tints derived; its states are
  Blue / Maroon / Green (Maroon, not Red, keeps input AA on a hovered row). Light keeps Latte's
  surfaces and text, with Crust as the hover, the darkest surface Subtext1 stays AA on. Latte's
  accents are under 4.5:1 on these surfaces, so each keeps its hue and is darkened until it passes
  AA. It keeps amber's rounded corners.

- **Black** uses Tokyo Night colors on a pure-black canvas, panel, inputs and terminal.
  Raised surfaces are near-black.
  It has no light sibling.

### Herdr theme pair notes

Theme colors remain authored only in `src/styles.css`; each role that deviates from herdr's
mapping is listed with its dE and reason in `scripts/herdr-theme-overrides.ts`, not here.
Catppuccin Latte is a second selector on the existing legacy light block.
Its proposal is deliberately not applied: the permanent legacy oracle takes precedence over the
herdr mapping, including existing surface, accent, cursor, status and syntax choices.

### Herdr dark-only theme notes

Dracula, Nord and Vesper keep their single dark row on either settings side, with no sibling
pre-fill. The CSS blocks remain the color source; explicit repairs are recorded in the override list.

### Terminal theme

The terminal (libghostty, `src/lib/ghostty/`) reads a JavaScript theme, not CSS, so
`bun run generate:themes` copies these four tokens of every supported entry into
`src/lib/themes.generated.ts`, whose `terminal` colors the app hands to the terminal;
`terminalTheme()` returns the same colors, and `settings.test.ts` checks the match.

The amber dark and light values are generated in the Terminal rows of the table above.

The theme keys, which keep xterm's names, are `background` for `--term-bg`, `foreground` for `--term-fg`, `cursor` for
`--term-cursor` and `selectionBackground` for `--term-selection`.

Programs pick their own colors for one background, so the terminal keeps a cell's text at 4.5:1 or more
against the cell's background (`minimumContrastRatio`, WCAG AA): a foreground below it moves toward
black or white. Dim text is mixed halfway toward its background, then held to the same ratio, and box-drawing, block and powerline glyphs keep the
program's color so borders and bars still meet the background. Claude Code's default dark theme draws its question titles in `#ffffff`,
which would read at 1.04 to 1.13:1 on a light palette's terminal without that rule.

### Syntax highlighting

Code in the chat and in the file viewer is colored by `--syntax-*` tokens. Four follow the
palette: `--syntax-comment` is `--text-dim`, `--syntax-function` is `--accent`,
`--syntax-inserted` is `--status-done` and `--syntax-deleted` is `--status-blocked`. The other six are literals per block
(each at least 4.5:1 on `--bg-panel` and `--bg-elevated`). Catppuccin follows Catppuccin's own mapping: keywords are mauve, so `--syntax-function` is
blue there instead of `--accent`, and Latte's colors are darkened to stay readable.

The amber values of `--syntax-keyword`, `--syntax-string`, `--syntax-number`, `--syntax-type`,
`--syntax-variable` and `--syntax-meta` are generated in the Syntax rows of the table above.

Charcoal and Catppuccin set their own six (and Catppuccin its `--syntax-function`) in their
blocks of `src/styles.css`.

### File viewer

- Edit text files (off by default, Settings → Chat → Files): a pencil **Edit file** button in the header
  turns the body into a text box (`.file-editor-text`, the source's mono size, never under
  `--fs-input` on a touch screen so iOS does not zoom) under one bar: what is going on on the left
  in `--text-dim` (`--notice` for a conflict or a refusal, with `role="alert"`), the buttons on the right.
  Save asks again in the same bar ("Save changes to NAME?", Keep editing / Save) instead of a
  dialog over the dialog. A file changed since it was opened follows Zed's "changed on disk" handling:
  the typed text stays in the box to copy, and Reload file shows the file as it is now; unlike
  Zed there is no Overwrite, so a save never replaces a change the editor has not seen. While the
  text differs from the file, Escape, a press on the scrim and the sheet swipe do not close the
  viewer; Cancel and Close do.
- `--notice` colors a note that the view is partial (a file cut short, code too long to color): the
  size in the header's meta line becomes `256 KB of 1.3 MB`, always beside a warning icon so the
  color is not the only sign. It is a warning yellow, at least 4.5:1 on
  `--bg`, `--bg-panel` and `--bg-elevated` (see `--notice` in the generated table). Charcoal and Catppuccin
  (its yellow) set theirs in their blocks of `src/styles.css`. Tokyo Night Day, Gruvbox Light, One Light, both Solarized,
  Kanagawa Lotus and Rosé Pine Dawn keep their palette yellow's hue and move only its lightness to
  get there (`scripts/herdr-theme-overrides.ts`); `src/lib/themes.contrast.test.ts` holds every theme to it.
- The header's meta line (size, folder) is `--fs-xs`. A file that cannot be previewed says so in
  one sentence ("This file can't be previewed here. Download it to open it.") over its type and
  size as a dim mono `--fs-xs` line; "Opening…" is a `role="status"` note that is in the document from
  the viewer's first render, clipped and empty (`.visually-hidden`, never `display: none`), and gets its
  words a frame later: a live region that appears together with its content is not announced.
- A page's scripts wait for the person. The Page view draws an HTML file in a frame that allows no
  script (`sandbox=""`): its HTML and CSS show, with the files the renderer put into it, and nothing
  in it runs. One line above the frame says **Scripts in this page are off.** beside **Run scripts**
  (`.file-viewer-scripts`, `--text-dim`, `--fs-sm`); the press loads the page again in a frame with
  `allow-scripts`, and the line goes. The choice is that file's for as long as the viewer stays open,
  also through Source and back. Another file, a viewer opened again and a reload start without
  scripts: nothing is remembered. Over a relay the render host draws the script-less page in a frame
  of its own inside it, under the same page policy, and writes the page into its own document only
  once the scripts were asked for. **Open in a new tab** is a press of the same kind: on a direct
  connection it opens the rendered page in a tab of its own, where its scripts run and no part of
  the app is; over a relay it opens the reader, which is this viewer and starts without scripts.
  The reason is what the page's sandbox was measured to hold, by probes that frame a page as the
  viewer does (Chrome 156 and WebKit 26.6; the scripts are kept outside the tree, in
  `~/.local/state/ovis-probes/page-sandbox/` on the maintainer's PC). A page's script reaches no
  other host by a fetch, an image, a form, a popup or a navigation. It does reach one by WebRTC (a
  STUN or TURN server of its choosing carries its data), in WebKit by a `preconnect` too; it can
  move its frame to another port of the host name the browser used for the app; and it takes the
  keyboard focus with `window.focus()`. The press closes none of that: a page whose scripts the
  person runs can still do all of it, so the press is the person's decision about that file. A page
  without scripts sent no request to any host in the same probes (a `preconnect` hint, a meta
  refresh, an image, a stylesheet, a CSS background). One thing is left to it in WebKit: for a
  `preconnect` hint WebKit opens a connection to the host the page names, with no request on it;
  Chrome opens none, and a name lookup could not be watched in WebKit. Such a page reads nothing
  and takes no key, so that connection tells the host that the file was opened and whatever its
  author wrote into the host's name, nothing the person did.
  Beside the pane (**Show beside the pane**) the app stays in reach while a page's scripts run, so
  the page must not take its keys. Nothing on the frame stops a script from taking the focus
  (`inert`, `tabindex` and a permissions policy were tried), the app sees neither a hover nor a
  press inside a frame of another origin, and it cannot take the focus back while that frame is
  there. So the focus is the page's only by the person's doing: the press on **Run scripts**, until
  the app has the focus again; a press on the page; or Tab into it. While the app has the focus the
  frame takes no pointer, so a press on the page comes to the viewer, which puts the focus in the
  page: that press is not the page's, the next one is, and the wheel scrolls the page only once it
  has the focus. A frame that has the focus otherwise took it. Its scripts are turned off again at
  once, which is the one thing that gives the keys back, the focus returns to where it was, and the
  line reads **This page took the keyboard, so its scripts are off again.** It is a `role="status"`
  line that stays in the document, clipped and without words, while the scripts run, so those
  words are announced. The popup needs none of this: it holds the focus itself while it is open.
- A rendered page (Page) looks as before; what changed is where its files come from. The pictures,
  scripts and stylesheets it takes from its folder, and the videos it plays from this server, are
  read only from a descriptor whose opened file was shown to lie in the page's folder (or a folder
  in `OVIS_MEDIA_ROOTS`) with no hidden name on the way (`openAuthorized` in
  `server/file-view.ts`). The page's path is resolved once, before the page is opened (a page that
  is itself a link, to the file it leads to), and that file is opened and proven from its descriptor,
  never by a second lookup of a path: on Linux the kernel's path of the descriptor must be that path;
  elsewhere that path must be a file with the descriptor's device and inode that still resolves to
  itself (a sample). After the open the asked path must still resolve to that file, so a folder that
  was a link only while the path was looked up is refused too. The page's files come from that file's
  folder, so a linked page takes them from
  the folder it leads to. A folder swapped for a link at any point serves no other folder's page or
  files, but someone allowed to
  rename folders in its parent could move another real folder into its place while the page's
  files are looked up. Each file's path is resolved and checked again after the open and must still
  name the opened file, but a sample of a path is not a proof, so each platform adds its own:
  Linux checks the kernel's path of the opened file (`/proc/self/fd`), and refuses one it cannot
  read or that was deleted; macOS requires every folder from that root down to the file's own to
  be a real folder owned by this server's user with no group or world write bit (`mode & 0o022`
  is 0), which leaves a race only to this user's own processes, already able to read anything a
  swap could expose (it is not protection against the same user); Windows keeps the second
  resolution and the device and inode check only, and does not read access lists, so someone
  allowed to write a folder on the way could still race it, outside the one-user model this
  server serves. Other platforms authorize nothing. A video's address replays these checks on
  every request and plays only while the file has the identity, size and modification time its
  render saw; it is sent from its descriptor a chunk at a time, Range included, and a size or time
  change ends it. A write in place that keeps both, and bytes already sent, are not caught. No
  new UI follows from this, so it names no app precedent.
- `--line-number` colors the line numbers beside code: tertiary text, quieter than the code. It is
  `--text-dim`, except in Catppuccin, whose `--text-dim` (subtext1) is nearly `--text`: Mocha uses
  overlay2 and Latte subtext0 darkened to stay AA on `--bg`, as set in its blocks of
  `src/styles.css`.

### Notice tint

The one surface for a row or banner that needs the user (the hosted relay app's Needs you): `--notice`
mixed over `--bg-panel`, 12% in dark and 6% in light, rounded once to an opaque colour, so it is
never made transparent again on hover. Text on it is `--notice` or `--text`, at least 4.5:1 in every
theme (`src/lib/themes.contrast.test.ts`); a stronger light mix failed that floor in several palettes.
It is a CSS-only role of the relay app, not one of the runtime roles in `src/lib/themeRoles.ts`.

| Role | Token | Dark | Light |
|------|-------|------|-------|
| Notice tint (Amber, the base blocks) | `--notice-tint` | `#312b1c` | `#f2efe4` |

Every other theme sets its own `--notice-tint` in its block of `src/styles.css`.

### Rules
- Amber is the one chrome color. Accent (selected, focused, informational) and primary (the user's
  action: Send, primary buttons) are both amber; in light, accent is the darker text-safe ochre and
  primary the brighter fill carrying ink text. Agent states never use amber.
- Agent state has a written label as well as color. The sidebar's compact glyphs keep their labels
  in tooltips and screen-reader text; other surfaces draw the words. In the sidebar ready and
  unknown draw no glyph and keep their label for assistive tech; elsewhere unknown uses dim text
  and a dashed badge edge.
- Tints are named tokens; components do not introduce ad hoc translucent state colors.
- `theme: "system"` follows `prefers-color-scheme`; `src/lib/settings.ts` writes the resolved
  `data-theme`, `color-scheme`, and matching PWA `<meta name="theme-color">`.
- The saved theme is drawn from the page's first frame. `src/theme-bootstrap.ts`, a same-origin
  classic script in `<head>` ahead of the stylesheet and the app (`assets/theme-bootstrap-<hash>.js`,
  placed by `scripts/theme-bootstrap-build.ts`; never inline, the policy is `script-src 'self'`),
  reads both stored records through `src/lib/themeBoot.ts`, the reading `loadSettings` uses, and
  writes the row's `data-theme`, `data-palette`, `color-scheme`, `theme-color` and its `--bg` as the
  root background, which covers a frame painted before the stylesheet. `applyToDocument` removes that
  background, so the theme blocks own it from then on. This is a boot-correctness fix and follows no
  other app's behavior: the appearance is the one documented above (Codex by default), now shown from
  the first frame instead of after amber until the app starts.

## 3. Typography

### Scale

The values are the ones in `src/styles.css`. Every token but `--fs-input` is `calc(<size> * var(--ui-scale))`:
`--ui-scale` is the interface size factor, which Settings → Appearance → Interface font size writes on
`<html>` (the chosen body size over the density's, `1` until chosen), so the whole scale follows it, while
`--fs-input` stays the floor under which iOS Safari zooms a focused field. Inside the chat transcript
and the Markdown viewer (`ChatView.css`: `.chat-transcript`, `.file-viewer-markdown`) `--fs-meta` and
`--fs-h1`..`--fs-h3` are remapped through `--chat-scale` (`--chat-fs-meta`, `--chat-fs-h1..3`), so a
timestamp and a heading follow Settings → Chat → Font size as the chat's other type does; the 12px
floor of `--fs-meta` holds at scale 1 and only grows with it.

| Level | Token | Comfortable | Compact | Typical use |
|-------|-------|-------------|---------|-------------|
| Micro | `--fs-2xs` | `calc(11px * var(--ui-scale))` | `calc(10px * var(--ui-scale))` | The pinned label, meter percents, a prompt card's option keycaps |
| Meta | `--fs-xs` | `calc(12px * var(--ui-scale))` | `calc(11px * var(--ui-scale))` | Subtitles, field labels |
| Info floor | `--fs-meta` | `calc(12px * var(--ui-scale))` | `calc(12px * var(--ui-scale))` | Timestamps, badges, pills, menu headings and paths (12px floor) |
| Small | `--fs-sm` | `calc(13px * var(--ui-scale))` | `calc(12px * var(--ui-scale))` | Controls, row titles |
| Body | `--fs-md` | `calc(14px * var(--ui-scale))` | `calc(13px * var(--ui-scale))` | Body and dialog copy |
| Dense row | `--fs-dense-row` | `var(--fs-md)` | `var(--fs-md)` | Dense document and table rows |
| Reading | `--fs-chat` | `calc(15px * var(--ui-scale))` | `calc(14px * var(--ui-scale))` | Chat prose, the user's bubble, live narration; the message box with a mouse (`16px` on coarse pointer) |
| Reading role | `--fs-reading` | `var(--fs-chat)` | `var(--fs-chat)` | Long-form reading copy |
| Large | `--fs-lg` | `calc(16px * var(--ui-scale))` | `calc(15px * var(--ui-scale))` | Header title, modal title |
| Section title | `--fs-section-title` | `calc(17px * var(--ui-scale))` | `calc(16px * var(--ui-scale))` | Dialog and settings section heading (>= 1.25x over row labels) |
| Title | `--fs-xl` | `calc(18px * var(--ui-scale))` | `calc(17px * var(--ui-scale))` | Compact heading |
| Heading 3 | `--fs-h3` | `calc(19px * var(--ui-scale))` | `calc(18px * var(--ui-scale))` | Markdown h3 (1.25x+ over reading body) |
| Display | `--fs-display` | `calc(22px * var(--ui-scale))` | `calc(21px * var(--ui-scale))` | The empty chat's greeting |
| Title | `--fs-title` | `calc(28px * var(--ui-scale))` | `calc(28px * var(--ui-scale))` | A dialog step's title over the app: the setup guide (`.setup-title`) |
| Heading 2 | `--fs-h2` | `calc(24px * var(--ui-scale))` | `calc(23px * var(--ui-scale))` | Markdown h2 (1.25x+ over h3) |
| Heading 1 | `--fs-h1` | `calc(30px * var(--ui-scale))` | `calc(29px * var(--ui-scale))` | Markdown h1 (1.25x+ over h2) |
| Input | `--fs-input` | `16px` | `16px` | Mobile-safe text input |
| Pairing | `--fs-pairing` | `calc(32px * var(--ui-scale))` | `calc(26px * var(--ui-scale))` | The pairing code in Settings → PCs & devices |

| Token | Value | Usage |
|-------|-------|-------|
| `--ui-scale` | `1`; Settings → Appearance → Interface font size over the density's body size, written on `<html>` | Multiplies every `--fs-*` token but `--fs-input` |
| `--font-ui` | `"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Noto Sans KR", "Malgun Gothic", sans-serif`; Settings → Appearance → Interface font writes the token on `<html>`: a typed list in front of this stack, a preset as a whole stack (`src/lib/typography.ts` keeps this one verbatim) | Chrome and chat prose |
| `--font-mono` | `"Symbols Nerd Font Mono", "JetBrains Mono Web", ui-monospace, "SF Mono", "JetBrains Mono", Menlo, Consolas, "D2Coding", monospace` | Code, paths, keys, terminal-adjacent metadata |
| `--lh-tight` | `1.2` | Titles |
| `--lh-heading` | `1.25` | Markdown and section headings |
| `--lh-base` | `1.5` comfortable / `1.45` compact | Body copy |
| `--lh-code` | `1.6` | Code blocks; the message box with a mouse |
| `--lh-prose` | `1.65` | Chat prose and the user's bubble |
| `--fw-regular` | `400` | Body |
| `--fw-medium` | `500` | Controls |
| `--fw-semibold` | `600` | Labels and titles |
| `--fw-selected` | `var(--fw-semibold)` | Non-color weight cue for selected rows, tabs, segments and filters |
| `--fw-bold` | `700` | Brand |
| `--font-numeric` | `tabular-nums` | Counts, elapsed times and numeric columns |
| `--tracking-tight` | `-0.01em` | Brand and primary titles |
| `--tracking-display` | `-0.02em` | The display line |
| `--tracking-caps` | `0.06em` | Uppercase operational labels |
| `--tracking-code` | `0.12em` | A pairing code or key id spelled out in the mono face (the relay shell's code fields) |

### Faces
- The app ships its typefaces (`src/fonts/`, licenses in `THIRD_PARTY_NOTICES.md`) and loads
  nothing from another host: it is served from the user's PC, often with no internet route.
  Both are `font-display: swap`.
- Pretendard Variable, the first name in `--font-ui`, is upstream's dynamic subset: 92 chunks
  split by `unicode-range`, so the browser fetches only those whose characters a page draws
  (measured on the demo's chat: three chunks, 90 KB, in English; eight more, 200 KB, with the
  interface and an answer in Korean). The service worker precaches none and keeps each one once
  fetched.
- What the chunks cover (their `unicode-range`s): Latin, all 11,172 Hangul syllables, hiragana
  and katakana, and 435 CJK ideographs. The type is therefore the same on every device for
  Latin and Korean only. Kanji and Chinese text fall through `--font-ui` to the device's sans-serif,
  so a Japanese line is kana in Pretendard beside kanji in the device's face, and Chinese is
  the device's face almost throughout. The app ships no Japanese or Chinese face.
- JetBrains Mono (regular and bold) is the code face of the terminal, the chat and the chrome,
  loaded under the family name `"JetBrains Mono Web"` from the bundled files only. It is the
  terminal's first text font on every device (`src/lib/fontFamily.ts`). Measured at 13px, Chrome,
  Safari and Ovis for Mac on a Mac and Chrome on Linux draw the same 7.8px cell and 17px row:
  before, each device's own font sized it (Menlo, Noto Sans Mono CJK KR), and an installed
  JetBrains Mono drew in Chrome while Safari and Ovis for Mac's canvas could not see it, so the
  same Mac showed 17px rows in Chrome and 16.5px in the app. It is never a `local()` copy,
  which the app's canvas cannot measure either. A font typed in Settings still goes ahead of it. The
  terminal opens without it until it has loaded and the font effect then sets it, as for a typed
  font: the terminal measures a cell once, when the family is set. A new terminal's pane is attached only
  once that first font is set (within the font effect's 3 s wait), so its pty is sized for the
  face's grid, not for a fallback's and then again. Zed likewise draws its terminal in a
  face it ships (`.ZedMono`) rather than the system's.
- Ovis Hangul Mono is the terminal's Hangul: the syllables and compatibility jamo of D2Coding
  1.3.2, renamed because its license reserves the name, 265 KB regular and 277 KB bold, each
  fetched only once a pane prints Korean that reaches it (`unicode-range`, `PaneTerminal.css`): a
  Korean font installed ahead of it that draws the syllable leaves it unfetched, and a font typed in
  Settings is applied without waiting for it. It holds no Latin, so it never sizes a cell. In the terminal's stack it follows the Korean coding fonts a
  device may have (D2Coding, Noto Sans Mono CJK KR) and comes before the generic monospace: Hangul
  beside Menlo, Consolas or a phone's monospace is a coding face on every device, not the
  system's proportional Apple SD Gothic Neo or Malgun Gothic. When it arrives the terminal
  measures again and redraws every row (`lib/terminalGlyphs.ts`), as for the icon font, from
  each face's own load promise: WebKit fires no `loadingdone` for a face a stylesheet loads. Faces
  that arrive before the next frame (both weights from the cache, or an icon with Korean) are
  measured for once, and one face that fails holds back none of the others. It is
  `font-display: block`, since WebKit reports a swap face failed while it still loads.
- A wide glyph that fills less than 90% of its two cells (a 1em syllable beside Menlo's 0.6em
  cell) is widened to fill them, not enlarged (`glyphFit`, `lib/terminalGlyphs.ts`): a horizontal
  stretch of up to 1.1x, as Korean typesetting's horizontal scaling (jangpyeong) does, and a larger
  font size only past that. The row is as tall as the Latin font's line, and a syllable enlarged
  1.084x to fill two Menlo cells grew to 13.5px of a 15px row, so Korean lines nearly touched. Widened,
  it keeps the height D2Coding draws it at, the same gap between lines as a terminal set in D2Coding,
  with no row given up. Terminal.app and iTerm2 draw a fallback syllable at its own size and leave
  the gap beside it; this keeps its height and closes the gap.
- A row is as tall as Hangul's ink and a gap of 0.35em below it, and never shorter than the
  Latin font's line (the terminal's `lineHeight`, from `terminalLineHeight` in
  `lib/terminalLineHeight.ts`, set again after every change of the font's family or size).
  Hangul fills the height of its line where Latin's lowercase does not, and even at D2Coding's own
  height Korean lines read crowded in Menlo's 15px row (2.5px between them at 13px). The row is
  computed rather than a fixed factor because Latin lines differ: Menlo and Consolas give 15px at
  13px and get 16.5px rows on a 2x screen (16px on 1x), about a tenth of the rows; Noto Sans Mono
  CJK KR's 19px line (Linux) and JetBrains Mono's 17px already leave Hangul 5-6px and keep every
  row, where a fixed 1.1 took a tenth of them for nothing. The row is counted in whole device pixels, as xterm
  counts it (`src/lib/ghostty/cellMetrics.ts`). Zed's terminal also draws taller rows than its font's line ("comfortable", 1.618, by
  default), and Warp defaults to 1.2.
- Except in Ovis for Mac's window: WebKit there draws a font the user installed, but its canvas,
  which the terminal's cell size and the glyph fit measure with, sees only the system's fonts. The terminal leaves
  such a font out of its stack (`measurableFontStack`) and draws what Safari draws, Menlo with
  Hangul in Ovis Hangul Mono, rather than a grid measured in one font and drawn in another. It follows
  Zed and Warp, whose terminals size a cell with the font that draws it. VS Code's xterm.js
  terminal, the nearest web one, never meets the case: in Electron the canvas and the page see
  the same installed fonts. A WKWebView's canvas cannot, so here the font is dropped rather than
  measured.
- Chat reading scale: prose, the user's bubble and live narration are `--fs-chat` on
  `--lh-prose`; `strong` is `--fw-semibold` in `--text-strong`; inline code and code file chips
  are `0.87em` of their line; a code block is `--fs-sm` on `--lh-code`; headings are h1 `--fs-xl`,
  h2 `--fs-lg`, h3 to h6 `--fs-chat`. Work heads, tool rows, settled narration, a compaction's summary and
  meta keep their sizes. The chat scales all of them by `--chat-scale` (`--chat-fs-body` is the scaled
  `--fs-chat`), so the Chat font size setting names the body size and the prose is one step above it.
  `--chat-scale` is the chat's size over the interface's: unchosen, the chat follows the interface size;
  chosen, it is drawn as itself whatever the interface size. The space between and inside the
  transcript's blocks scales with it (`--chat-space-*`, `--chat-chip-h` and `--chat-control-h` stand
  for the spacing tokens, `--chip-h` and `--control-h` in the transcript and in a file preview's
  blocks): at the page's spacing a small chat text sat loose between wide gaps and a large one
  cramped. It follows Zed's Markdown preview, whose rem is its font size, so its spacing grows with
  its text, and iOS Dynamic Type, which scales a layout's metrics with the text (`UIFontMetrics`).
  Unlike Zed's preview, the view's edges keep the page's spacing (`--chat-edge`, which the virtual
  list's inset takes, and a file preview's margin), so the transcript stays on the composer's
  column, and `--touch-target` keeps its size: a meta row shrinks under its copy target's overhang,
  while work block heads (folded or open), stacked work rows and code block headers keep a
  `--touch-target` minimum row height on touch screens. A folded head keeps its full 44 px row,
  without a transparent reach or negative margin, so the default chat size matches the page's spacing.

### Line breaking
- The UI language is `<html lang>` (`lib/settings.ts`), and `src/styles.css` keys the breaking
  on it, on `body` alone, so every text inherits it once and no descendant sets it again. Korean
  (`html:lang(ko)`) is `word-break: keep-all`: a word moves to the next line whole, at a space or
  punctuation, never as "시도하 / 세요.". Japanese and Chinese (`html:is(:lang(ja), :lang(zh))`)
  are `line-break: strict`: no line starts with closing punctuation or a small kana (。」ょ).
  English keeps the browser's defaults. Chat prose in another language follows the UI language.
- `pre`, `code`, `kbd`, `samp`, the terminal (`.xterm`) and the text boxes (`.composer-text`,
  `.composer-measure`, `.terminal-input-text`) reset to `word-break: normal; line-break: auto`, and
  their children inherit that: a path, a command or a terminal cell is not a word. `overflow-wrap`
  is no part of the rule; the chat's and the composer's own rules keep it. The file viewer's
  virtualized source rows live in `@pierre/diffs`' shadow root, which document CSS does not reach:
  they inherit `body`'s value.
  The hidden measuring copy (`.composer-measure`) also takes the live textarea's
  `::-webkit-scrollbar` rules, so both reserve the same scrollbar width. Design precedent: none in
  the UI; the hidden measuring copy now matches the live textarea, with no visible change.
- `text-wrap: balance` on `.modal-title`, `.composer-greeting-title` and a Settings group's
  caption (`.settings-section h3`): a title that wraps takes even lines, never a full line over a
  one-word stub.

### Settings
- Settings → Appearance follows herdr-app's Look page: each row is a label and its control, with no
  sentence under it and no group captions (a search still matches the sentences), in the order theme, size
  and fonts (the interface's, the terminal's and the chat's, each font with its size), density and
  language, then the sidebar. From T3 Code it takes a ↺ beside a row whose value is off its default,
  which puts the row's keys back. Themes are cards in one row that scrolls sideways, each a sidebar
  and a pane in the theme's own colours (T3 Code's and herdr-app's theme previews; no code taken):
  Dark and Light pick the side, the side drawn now first, its own kind of theme first and the other
  kind after a rule, so any theme still goes on either side.
- Settings → Chat and Settings → Agents take the same rows (a search still matches the sentences, and
  every group keeps its `section` for links). Chat keeps short group headings (Conversation, Composer,
  Quick replies, Files, Voice input) and its quick replies list as it was. The message box's optional
  buttons, each off by default, are one row of chips, pressed when on. Agents has no captions: each
  agent's row shows what New tab starts it with (model and effort), as T3 Code's provider rows show
  their state, herdr's integrations for other agents fold under one line, and Plan limits is one row
  (Off, Used, Remaining).
- Every page shares one grid, as Apple's System Settings and herdr-app lay their lists out: a row is
  at least one control tall (a row of words alone too), a row's picture takes a column of its own so
  every name of a card starts on one line and its sentence starts under the name, every control ends
  on the card's inner edge (a switch's track, not its finger-sized box), and a group's caption, its
  note and a page's More settings line start where the rows' content does. On a phone a stacked
  stepper ends on that edge and a row's drawing stays at the end of its name's line
  (`SettingsControls.css`).
- The Plan limits pop-up adds an estimated share per day to weekly limits with a future reset. The label can wrap in a narrow sidebar.
- Plan limits put the label and value on the first line in the sidebar popover and in Settings
  at 480px or narrower, then the full-width bar and reset caption. Wider Settings keeps the
  values right-aligned in a reserved numeric column.
- `markdownStyle` is picked from a row of four miniature preview cards
  under Settings → Appearance → Chat Markdown (following the Theme picker's card strip rather than a
  binary toggle). `editorial` follows Claude and
  Linear's restrained typography (neutral headings with no rule under them, single-accent
  tints on bullets while ordered numbers keep the text color, one blockquote rail/wash however deep
  the quote, and non-file inline code pills in `--text-strong`, never a mix of two text colors, so an
  imported theme keeps it readable); `tinted` adds soft
  two-tone theme heading and inline-code tints; `colorful` uses the active theme's `--syntax-*`
  roles across headings, emphasis, and inline code (following the syntax-colored Markdown direction
  proposed in #4262); `plain` keeps the original monochrome Markdown.
- Terminal and chat font families are comma-separated lists, default empty. They go in front of the
  built-in fonts, never in place of them: the terminal's (after the bundled Symbols Nerd Font Mono,
  which only draws icons) and `--font-ui` in the chat's prose (as `--font-chat`).
- Composer Enter behavior and folded thinking visibility are preferences, not typography tokens.
- Attach long pastes is on by default and applies only on this device; a device can turn it off in
  Settings and keeps that choice. When enabled, pastes of
  1,500 characters or 25 lines become a text attachment. The note above the composer offers **Paste
  as text** even if the upload fails; there is no new control in the empty composer.
- Composer images open the chat's image viewer (Chat, below). Files without an image preview stay in
  the attachment row and do not appear in the viewer. Remove stays separate from Preview.
- File viewer: `wrapCode` (wrap long lines instead of scrolling sideways; default off),
  `diffStyle`: `unified` (default) or `split` for a repository diff, set by the diff viewer's own
  Unified and Split switch (a phone draws one column whatever it says, and the viewer says so). The
  Markdown outline (below) is always drawn. These layout choices stay on this device, like chat
  width. A Markdown preview keeps the chat's readable lane (`--chat-w`, centered); Settings no
  longer offers a full-width preview, and a stored `markdownWidth` is ignored.
- Markdown outline (#636, always on; a stored `markdownOutline` is ignored): a Preview with two headings or more lists the
  document's own headings (not ones inside a quote), levels stepped in, a repeated title one entry
  per heading. It follows Zed's outline panel: the heading being read (the last past a line 32 px
  under the body's top; at the document's end the last in view) is marked with the accent on a
  `--bg-hover` tint and kept in the middle of the list by scrolling the list alone, so the
  document's position and the focus never move with it. A chosen entry brings its heading to 8 px
  under the top and stays marked while the document rests there. From 760 px of body width it is
  a 240 px column after the document; narrower (a phone, the docked panel) it waits for the
  header's (docked: the toolbar's) Outline button and opens as a drawer over the document's end
  edge on `--bg-elevated`, the text keeping its width, as GitHub's file outline does. The drawer
  takes the focus on the marked entry, centered; a choice, Escape or a press outside closes it and
  the focus goes back to the button.
- Web links from every agent's chat and terminal open in a new tab by default. The device setting `reuseExternalLinkTab` follows the Codex app's reusable-tab choice: one Ovis page keeps one external tab and replaces its address on later clicks. A browser lets a page steer a tab of another site only as its opener, so that tab keeps Ovis as its opener: the site in it can see and navigate the Ovis tab, which is why the setting is off by default and says so (Ovis's `Referrer-Policy: no-referrer` still sends no address). A new tab has no opener. If the browser refuses to steer the tab, the link opens in a new tab. Reuse is best effort: a site that sets Cross-Origin-Opener-Policy cuts the link, and the next click opens a new tab. Ctrl, Cmd and Alt clicks still open a new tab, and the iOS, Android, Mac and desktop apps, which hand links to the system browser, neither show the setting nor reuse a tab. The Web links panel choice and Shift-click behavior stay independent.
- Browser for links (the desktop and Mac apps only, Settings → Chat → Files, under Web links): one select, the
  system default first and named when the system says which it is, then the browsers the app found
  on the PC (app/electron/src/browsers.ts, app/mac/Sources/OvisMac/LinkBrowsers.swift). The Codex and Claude apps, Paseo and T3 Code hand every
  link to the system default; the row follows the system's own default-browser list instead, and
  only for web links (`kind` link): sign-ins, Ovis pages and mailto stay with the system default.
  The row is missing where the browser itself shows the link (a browser tab, the phone apps).
- Antigravity (Settings → Agents) distinguishes API-key mode from account sign-in, as the
  [Codex app's profile menu](https://developers.openai.com/codex/auth#check-authentication-or-sign-out)
  does. Ovis uses the existing agent status line, hides the OAuth controls in that mode, and
  does not present the API key as a subscription.
- New agents (Settings → Agents): `claudeLaunchMode` (`--permission-mode`: `acceptEdits`,
  `auto`, `plan`, `dontAsk`, `bypassPermissions`) and `codexLaunchMode` (`readOnly`, `auto`,
  `fullAccess`, each a `--sandbox` and `--ask-for-approval` pair) become the `agent.args` the new
  workspace, tab and worktree dialogs send (src/lib/agentLaunchMode.ts). `default` (the default)
  adds nothing, so the agent's own configuration decides. Both are shared across devices.
  Beside each mode, the same agent's row has a model and an effort (`claudeLaunchModel`,
  `claudeLaunchEffort`, `codexLaunchModel`, `codexLaunchEffort`, shared too). They fill the new
  workspace and tab dialogs' Model and Effort fields as the dialog opens on that agent or the
  agent is picked, and New worktree passes them as they are (`launchDefaults`). Empty adds no
  flag. Only what that agent's launch takes is kept (`launchChoiceFault`: one `--model` name,
  an effort level it names), so a value never reaches another agent's command line, and an
  effort the reader picked in the dialog stays when the next agent has none set. Codex and the
  Claude Code app keep a default model and effort per agent the same way; Ovis never writes the
  agent's own config file for it.
- Mod+Shift+E focuses the selected pane's existing composer, terminal input line or xterm input,
  preferring a mounted secret-input field. The callback is synchronous with the hardware key
  event, scoped to the active, presented pane and its PC; a modal or observe mode blocks it.
  It sends no text or keys and never takes an attach. The binding follows the existing shortcut
  customization and Mod+Shift policy.
- Settings share one sanitized `localStorage["ovis:settings"]` record, except the interface font,
  which is kept in `localStorage["ovis:ui-font"]` so an older tab's whole-record save cannot erase it.

## 4. Spacing & Layout

### Base unit

All spacing derives from a 4px base.

| Token | Value | Usage |
|-------|-------|-------|
| `--space-half` | `2px` | Sub-grid track padding, segmented and option gaps |
| `--space-px-3` | `3px` | Compact tab and bar rhythm |
| `--space-1` | `4px` | Tight icon and control gaps |
| `--space-1-5` | `6px` | Dense control and card inner gaps |
| `--space-2` | `8px` | Row and menu gaps |
| `--space-2-5` | `10px` | Compact pill and tab inline padding |
| `--space-3` | `12px` | Control padding |
| `--space-4` | `16px` | Section and modal padding |
| `--space-5` | `20px` | Wide modal padding |
| `--space-6` | `24px` | Card breathing room |
| `--space-8` | `32px` | Large separation |

### Radii

| Token | Value | Usage |
|-------|-------|-------|
| `--radius-xs` | `4px` | Preview miniatures and grip bars |
| `--radius-sm` | `6px` | Chips, tabs and inner controls |
| `--radius-md` | `8px` | Buttons, inputs, selected rows |
| `--radius-lg` | `12px` | Menus and chat surfaces |
| `--radius-xl` | `16px` | Modals and bottom sheets |
| `--radius-2xl` | `24px` | The composer's input card |
| `--radius-pill` | `999px` | Pills and dots |

### Sizes

Comfortable values are `:root`; the final column is the complete compact override set.

| Token | Comfortable | Compact | Usage |
|-------|-------------|---------|-------|
| `--header-h` | `52px` | `46px` | App header below `769px` |
| `--header-h-wide` | `42px` | — | App header from `769px`, in either density (`--header-h` takes this value there) |
| `--sidebar-w` | `320px` | `300px` | Sidebar/drawer; the default while the user has not dragged the sidebar's edge |
| `--control-h` | `34px` | `32px` | Buttons and fields |
| `--bar-control-h` | `28px` | — | Header pills, lens switch and tab overflow control |
| `--tab-h` | `calc(var(--control-h) - 5px)` | — | Desktop header tab height |
| `--tab-min-w` | `120px` | — | Minimum tab width in the header strip |
| `--tab-max-w` | `220px` | — | Maximum tab width in the header strip |
| `--tab-more-w` | `52px` | — | Tab overflow button width |
| `--status-bar-h` | `28px` | — | Desktop status bar height |
| `--pane-bar-h` | `30px` | — | Split pane header bar height |
| `--split-hit-w` | `8px` | — | Split divider hit band |
| `--segmented-inset` | `6px` | — | What the segmented track takes from `--control-h` above and below an option (its `2px` padding and the hairline, both sides): an option is `--control-h` less this, and on a coarse pointer so is the pill inside its `--touch-target` hit box |
| `--touch-target` | `44px` | — | Coarse-pointer minimum: every control a finger can reach is at least this in both dimensions |
| `--pointer-target` | `24px` | — | Fine-pointer minimum hit area: a glyph button under `--control-h` (the chat's copy and format buttons, an attachment tile's X) keeps its look and reaches it through an invisible `::before` expander |
| `--touch-target-header` | `44px` | — | The phone header's controls (`<=768px`) |
| `--keybar-h` | `48px` | — | Terminal key bar |
| `--row-h` | `56px` | `44px` | Palette, worktree, device and background-task list rows; chat and composer list height caps |
| `--sheet-row-h` | `48px` | — | Action sheet row height |
| `--sheet-grip-w` | `36px` | — | Bottom sheet drag handle width |
| `--sheet-grip-h` | `4px` | — | Bottom sheet drag handle height |
| `--chip-h` | `20px` | `18px` | Badge/pill height |
| `--kbd-h` | `18px` | — | Keyboard shortcut cap height |
| `--voice-wave-h` | `20px` | — | Voice waveform height |
| `--icon-size-xs` | `12px` | — | Close and micro glyph size |
| `--icon-size-sm` | `14px` | — | Header and inline control glyph size |
| `--icon-size-md` | `16px` | — | Menu, button and disclosure glyph size |
| `--icon-size` | `18px` | — | Standard icon |
| `--mark-size` | `22px` | — | Brand mark |
| `--avatar-size` | `32px` | `26px` | Command-palette mark box |
| `--dot-size-sm` | `6px` | — | Compact status dot |
| `--dot-size` | `7px` | — | Connection dot; the inline status glyph (StatusDot `inline`); twice it is the 14px data glyph |
| `--thumb-w` | `40px` | — | Miniature preview width |
| `--thumb-h` | `24px` | — | Miniature preview height |
| `--rail-w` | `3px` | — | Quoted-content rails |
| `--hairline` | `1px` | — | Borders |
| `--menu-w-sm` | `208px` | — | Compact popover menu width |
| `--menu-w` | `280px` | — | Standard popover menu width |
| `--menu-w-wide` | `420px` | — | Wide popover list width and height cap (the comments list) |
| `--popover-w` | `360px` | — | Anchored popover form width (the comment form) |
| `--dialog-w-form` | `525px` | — | Form dialog width (the worktree dialog; the new workspace dialog reaches the same width from `--sidebar-w` and `--content-w`) |
| `--dialog-w` | `560px` | — | Standard modal dialog width (session history, unsent text) |
| `--dialog-w-lg` | `1100px` | — | Wide file/diff modal width |
| `--dialog-w-xl` | `1400px` | — | Extra-wide split diff modal width |
| `--dialog-max-h` | `720px` | — | Modal dialog max height |
| `--outline-w` | `240px` | — | Markdown outline column width |
| `--file-panel-min-w` | `320px` | — | Docked file panel minimum width |
| `--qr-size` | `132px` | — | Pairing QR code box |
| `--btn-submit-min-w` | `88px` | — | Modal primary submit button minimum width (stable across idle/pending) |
| `--content-w` | `820px` | — | Settings and dialog content |
| `--pending-max-h` | `min(20dvh, 12rem)` | — | Pending-message stack ceiling |
| `--chat-w` | `--content-w`, then the pane's lane as one length | — | Chat lane: transcript, composer column, held list. Settings → Chat width: Narrow `--content-w`; Default follows the pane (min 820px, max `60rem` = 960px, 71% of the pane between; the px floor wins where 60rem is under it); Wide `72rem` (1152px); Full `100%` |
| `--chat-fold-lines` | `12` | — | Lines of prose a long user message shows before it folds behind Show full message (Chat turn); `lib/userMessageFold.ts` folds a message past the same count |
| `--palette-w` | `640px` | — | Command palette |
| `--palette-top` | `12vh` | — | Palette top offset |
| `--relay-signin-w` | `368px` | — | The relay sign-in column |
| `--relay-step-w` | `440px` | — | A pairing step's column (RelayStepFrame): the whole width of a phone, this on a wider screen |
| `--relay-step-h` | `720px` | — | A pairing step's height on a wider screen, so its actions sit at the column's foot and not the window's |
| `--relay-step-bar` | `3px` | — | The pairing step's progress bar |
| `--relay-step-icon` | `48px` | — | The square behind a pairing card's glyph (the PC card) |
| `--relay-sheet-w` | `520px` | — | The Add-a-PC sheet |
| `--relay-control-icon-size` | `16px` | — | One glyph size for the relay app's controls and navigation, and every segmented control's glyph (the old `15px` is retired) |
| `--context-line` | `calc(var(--fs-lg) * var(--lh-base))` = `24px` | `21.75px`, through the scale | The selected pane's crumb row, min and max height. Scoped to `.context`, not `:root`, so it follows `--fs-lg`/`--lh-base` in either density |

### Focus and layers

| Token | Value | Usage |
|-------|-------|-------|
| `--ring` | `2px solid var(--accent)` | Global `:focus-visible` outline |
| `--ring-offset` | `2px` | Outline offset |
| `--ring-inset-offset` | `-2px` | Inset outline offset inside scroll-clipped strips |
| `--z-header` | `4` | A phone's glass header, over the transcript that scrolls under it |
| `--z-banner` | `5` | Terminal banners |
| `--z-popover` | `10` | Composer completions; a Settings row's sentence, inside its dialog's scrim |
| `--z-scrim` | `15` | Mobile drawer scrim |
| `--z-drawer` | `20` | Mobile drawer |
| `--z-modal` | `30` | Dialog scrims |
| `--z-palette` | `35` | Command palette scrim, over every scrim dialog (a `showModal()` dialog sits in the top layer above it) |
| `--z-droplet` | `40` | In-app alert, over dialogs |

### In-app alert
- A system notification (the page's own, and a push the server sends to a browser or the phone app) says its
  state in the language the device shows the app in: 응답 필요, 권한 요청, 작업 완료, 터미널 종료됨, 오류로 멈춤 in
  Korean, the same words the lists use. The device names its language with its alert choices
  (`AlertPrefs.language`, shared/notify-policy.ts) and the server writes each device's push in it; a device
  that names none, and the alert webhook, read English as before. The title stays the pane's own.

One set for both themes: the card is island black wherever it shows. Values are generated in the
Alert rows of the table above from the `--droplet-*` roles in `src/styles.css`.

| Token | Usage |
|-------|-------|
| `--droplet-bg` | Drop, anchor and card |
| `--droplet-text` | Pane name |
| `--droplet-text-dim` | Ended detail, blank mark |
| `--droplet-blocked` | Needs-input detail and dot |
| `--droplet-done` | Finished detail and dot |
| `--droplet-mark-bg` | Agent mark disc |
| `--droplet-ring` | Card hairline |
| `--droplet-shadow` | Drop shadow under the liquid |

### Shell
- `.app` is a full-viewport column: `.app-header` over `.app-body`; the body is sidebar plus
  `.terminal-host`. While a phone's soft keyboard is up (`data-keyboard`), `--app-height` follows
  `visualViewport` so the keyboard does not cover input; otherwise the shell is `100dvh`, because an
  iPhone home screen app reports a visual viewport shorter than the screen without a keyboard.
- The header is one line at every width. Below `769px`, left to right: the drawer toggle; the
  flexible context, agent mark and title (it opens the workspace's tabs on a phone) then the
  PC › workspace › folder crumb; the Chat/Terminal switch; the connection chip while the bridge is
  not live, the offline pill and the More menu (`⋯`). From `769px` with one pane in view the row is
  a browser's tab strip (Chrome's, sized after the Herdr app's tab bar, THIRD_PARTY_NOTICES.md):
  the sidebar's head (`.header-side`: the Ovis wordmark, `src/assets/brand/logo-light.png`
  or `logo-dark.png` by the resolved theme, the New workspace `+` while the rows are one line —
  which takes `.palette-button`'s place in that row, while two-line rows omit `+` and show
  `.palette-button` — then the sidebar toggle, as the Herdr
  app orders them), then the workspace's tabs (`.header-tabs`), `+` right after the last tab,
  flexible space, and at the far end the Chat/Terminal switch, Files (`.header-files-button`, its
  glyph alone) and More as compact pills. The row is tinted with the accent (16% of `--accent`
  into `--bg-panel` in a light theme, 5% in a dark one, so it stays near the pane's colour); each
  tab is its agent's mark (a shell's glyph when it has none) and its name, a working agent's ring
  turning round the mark, tabs at rest parted by short `--divider` rules and sharing the width
  evenly (220px each at most, 120px at least, so a name stays readable and the close is a small part
  of the tab). Tabs that do not fit at 120px wait behind a More button after `+` (`.tab-strip-more`:
  a chevron and how many), whose list holds each with its agent's mark and state, as Firefox's
  List all tabs and VS Code's tab overflow do, rather than Chrome's tabs shrinking to their icon:
  an Ovis tab is told apart by its name, and a tab too narrow for it is a close button to
  misclick. The open tab is always in the row (the last place when it is past the others), and
  one picked from the list opens there; `lib/tabOverflow.ts` picks them. The row is the panel's surface and the
  open tab a raised pill on it (`--bg-elevated`); its close (×) shows on the open tab alone, and a
  resting tab closes from its menu or a middle click, as a browser's does. A split view keeps a
  strip per half and the title in the header; from `769px` each half draws the same browser-style
  tab row (`.tab-strip-row.browser-tabs`, following VS Code's and Zed's split editor tab bars) with
  its shell glyph, open-tab close (×), `+` and More overflow, dimming the inactive half's open tab
  to a hairline outline so the active half stays clear. The Herdr app's Changes button is not carried over:
  Files holds the changes as one of its tabs.
- Diff review layout: the Changes list is the scroll area, with a Hide test files toggle and its
  count and Show action above the list. File rows keep the trailing Viewed checkbox separate
  from the file-opening action. The check indicates completion without fading the change counts.
  In a narrow diff viewer, Viewed sits by the file title above the layout and patch tools; the
  patch scrolls below the header, and the tools never need a sideways scroll at phone width.
- The Chat/Terminal switch (`.view-switch`) shows both lenses as Apple's segmented control: a
  track with the open lens on a raised thumb that slides to it in 180ms (`--ease-out`; no motion
  under reduced motion), each lens `aria-pressed`. The chat's label is in the rounded face beside
  its bubble, the terminal's in `--font-mono` beside its prompt glyph, so the two read as
  different places. From `641px` to `768px` it draws the two glyphs alone in a bordered control, each a
  `--touch-target-header` wide. Mod+Shift+J switches too.
- A phone (`<=640px`, the sheets' width) draws no track: one outlined `--touch-target-header` icon
  button (`.lens-toggle`, `components/LensToggle.tsx`) shows the lens a press opens, the prompt glyph
  over the chat and the bubble over the terminal, and is named for it ("Switch to terminal", "Switch
  to chat", the palette item's words). It runs the shortcut's and the palette's switch, so a terminal
  peek over the chat reads as the terminal and a press ends it. A Windows PC's live terminal that is
  not there yet is said in its name ("· soon") and title. It follows the lens button a split half
  already carries, and the Codex and Claude apps' phone headers, which keep a title and a few icon
  buttons and no segmented control; the owner found the two-option track cluttered there.
- From `769px` with a fine pointer (a touch screen keeps the room for its key bar) the pane column ends in a 28px status bar (`.status-bar`, after the Herdr app's
  workspace status line) on `--bg-panel` under a `--divider` rule: the PC › workspace (› folder)
  and the branch at its start, the session's worked time, and the selected PC's load button
  (`.status-bar-load`, when enabled in Settings → PCs & devices → More settings), which toggles a
  read-only `.pc-load-popover` (`components/MachineStats.tsx`) showing the PC's name, CPU/memory/disk
  meters, memory bytes, load averages, uptime and per-mount disks; at its end View only on a watching
  device, a tinted "N waiting for you" button that opens the next session waiting (the count is the agents that go no further
  until someone looks: the ones that ask and the ones whose turn failed; it also stands first in the page's title,
  "(2) name · Ovis", and on the installed app's icon through the Badging API where the browser has it, as a mail client
  shows unread on a tab that is not in front), and the connection (Connected, or the word while it
  is not live). The header draws no session counts and no connection route; More's first item
  still jumps to the next waiting session, with a waiting dot on its button on a phone. More's
  header keeps only the path where no status bar shows it, and an omo goal's line.
  `--divider` (each theme's `--border-strong`) draws the lines between the shell's regions: the
  sidebar's seam, the status bar's rule, the tabs' rules; `--border` stays for lines inside a
  region.
- From `769px` the header is two zones. Over the sidebar, `.header-side` is the sidebar's own top
  row (the wordmark, then the palette and the toggle) on `--bg-panel`, as wide as `--sidebar-w`, and
  the sidebar's seam runs to the top of the window. Over the pane, with the tabs in the row, the
  header is the accent-tinted strip and the open tab carries the pane's surface down into it;
  without them (a split view, the setup guide, no pane), the header takes the pane's surface: under
  the chat lens `--bg` with no bottom rule, the transcript scrolling under a `--space-5` fade from
  `--bg`; under the terminal lens, with no pane, or with a pane herdr could not restore, `--term-bg`
  and the rule. A split view's strips take the panel surface (`--bg-panel`) from `769px` as the
  header's tab row does (and `--bg-panel` below `769px`) and keep their hairline, under the chat the one line over the transcript (no fade under it). The update notice, the alerts health notice, a PC's action banner and the pairing line (below) are drawn in
  the pane column, over the tab strip, never across the window: the sidebar and its top row stay
  one piece. A device pairing with this server while a window is open (`device-paired` on the
  machines event stream) is one `.update-notice.is-paired` line there: a `--accent` phone glyph
  (`--icon-size`), one sentence naming the device and the time with the warning in words ("If that
  was not you, revoke it."), a neutral **Connect devices** button that opens Settings → PCs & devices and
  takes the line down, and an X (**Dismiss**). It has no tint of its own, since the usual case is
  the owner's own phone: the words carry the other case, so no colour has to. Up to three lines
  wait, the oldest giving way, until read; on a phone the two controls sit together on a row
  under the sentence. The device that paired never sees it, not even a browser that paired itself
  with its window already open, in any tab, nor is it pushed to that browser (its stream keys,
  shared/protocol.ts "Browser stream keys"); nor does anyone see a pairing whose write failed. The
  line follows this app's own update and LAN-exposure notice lines, which it sits beside, so a new
  device reads as one more thing to look at; the Codex and Claude apps have no verified device
  alert to follow. A layout
  call the palette made that a PC's bridge from before the route answered 404 to reads there too,
  for a moment, as a `.pane-notice` line of `--status-blocked` `--fs-xs` text under a hairline
  ("This PC's bridge does not offer this yet"); the tab's menu says the same at the strip's end. With the
  sidebar collapsed the toggle and the palette sit in the one bar. Below `769px` the header is the `--bg-panel` bar with
  its rule: the installed app's `theme-color` matches it. Over the chat, when the transcript is right
  under it (no tab strip or notice between), that bar is glass, as an iPhone's is: `--bar-bg` behind
  `--glass-blur` at `--z-header`, pulled over the pane by its own height (`--header-over`), so the
  transcript scrolls on under it while its first line, the banners and anything else at the pane's
  top start below it. The xterm mount is not fitted under the chat, so this resizes no pty.
- From `769px` the sidebar's right edge is a grip (`.sidebar-resizer`, `role="separator"`): drag
  it to resize the sidebar between `240px` and `520px`, never past half the window; the arrow
  keys move the focused edge `16px`, Home and End go to the limits, and a double-click returns to
  `--sidebar-w`. The seam shows `--border-strong` under a pointer and `--accent` while held or
  focused. The chosen width is kept per device (`ovis:sidebar-width`) and written as
  `--sidebar-user-w` on `.app`; the sidebar and its top row in the header both read
  `--sidebar-shown-w`. A phone's drawer keeps `--sidebar-w`.
- The sidebar keeps its width on desktop until its edge is dragged, and is a `<=768px` drawer. The desktop collapse removes its
  column; the drawer uses a scrim and keeps safe-area insets. Settings → Appearance → **Show the sidebar on hover** (#2588;
  off by default, this device's choice) follows the Claude desktop app's collapsed sidebar, on the existing toggle rather
  than an edge strip: a mouse resting `150ms` on the toggle of a collapsed sidebar shows it as `.sidebar.is-peek`, fixed
  under the header at its open width with `--shadow-drawer` at `--z-drawer` and no scrim, so the pane keeps its width and
  no pty resizes. Nothing takes the focus. The trip into it keeps it; `300ms` after the pointer left both it goes, later
  while a menu or popover it opened is up, a field in it (the filter, a rename) has the focus, or a row is dragged in it
  (and after a drop on it, until the pointer moves). Escape puts it away and still reaches what has the focus, unless a modal
  dialog, a menu or popover the focus is in or on, or a field in it whose Escape does something (a rename, a filter with
  words), takes it first; hidden with the focus in it, it hands the focus to its toggle; a click on the toggle
  keeps the sidebar open as before. A touch never peeks (lib/sidebarPeek.ts). On touch, a mostly horizontal swipe in
  from the left `24px` edge opens the drawer and a swipe to the left closes it. Away from that
  edge, opening requires `dx >= 2 * |dy|` so diagonal scrolling stays with the page; strokes
  starting on a split divider (`role="separator"`) or its children cannot open a closed drawer,
  but still close an open drawer. Interior strokes remain uncancelled until they reach `56px`
  horizontally at that angle, letting an initially flat stroke turn into vertical scrolling.
  [Paseo phone web](https://github.com/getpaseo/paseo/blob/main/packages/app/src/mobile-panels/gesture-intent.ts)
  keeps opening edge-only to protect interior scrollers. Ovis deliberately allows a flatter interior
  stroke as agreed in [#2705](https://github.com/ovis-sh/ovis/issues/2705), retaining its existing
  horizontal-scroll, input, selection and modal exclusions. While the finger is
  down the drawer is under it and the scrim darkens with it; let go, it stays open when more than half
  shows or a flick (`0.35` px/ms, not after a `100ms` rest) went that way, and slides the rest from there.
  An interior opening released at or beyond `56px` stays open even when less than half shows,
  so a slow stroke near the right edge works; reversing below that threshold or flicking left
  can still close it. Edge-started strokes keep their original settling behavior. The opening
  yields if a scrollable origin or the page has moved, including a compositor scroll delivered
  while the finger is held, with one final movement check at lift. Once the stroke ends its
  origin is discarded: a delayed send receipt's smooth follow is no longer touch scrolling and
  cannot close the settled drawer. Instant automatic chat scrolling announces its actual writes through
  `layoutScroll` and the LegendList patch, including delayed end follows and row adjustments.
  Before a write the gesture checks for an unread native scroll; after it the gesture rebases
  its origin. Nested writes share that interval. Terminal cursor follows, fit corrections and a phone's
  native history following its output use the same layout notifications. A browser clamp to a shorter end also rebases.
  This keeps opening available while an answer streams, including near-end and two-stage follows,
  without excusing a reader's scroll. Smooth scrolling and explicit reader navigation still yield.
  A committed interior opening tells its connected origin to discard pending touch work:
  terminal remainder pixels and queued wheel reports cannot escape at the lift. If scrolling has
  not already won, that claim also locks the origin's auto/scroll axes with inline overflow:hidden.
  A later upward turn keeps the drawer under the finger instead of starting native scrolling.
  Lift, cancel, a second touch, a wide viewport, backgrounding, exceptions and cleanup restore
  each original inline value and priority; the original target also hears end/cancel if detached.
  Settled openings hold neither a lock nor scroll ownership. Programmatic streaming and cursor follows still
  work while locked. An actual movement despite the lock retains the scroll-yield fallback. Native end/cancel
  events still reach their consumers to finish pinch, reorder and other gesture cleanup.
- A phone's open drawer has no X: the drawer toggle's place holds the Ovis mark (`.drawer-toggle.is-mark`, `OvisMark`),
  still the toggle, named **Close workspace list**, as the app's mark at the head of the Codex and Claude apps'
  sidebars. Beside it the header names the PC and the workspace the list is on (`.drawer-head-title`: the PC, then
  the workspace under it, or **Reconnecting…** there, after **View only ·** on a PC this device only watches), never the pane's agent mark and name, which the
  owner's 0.5.10 test found misleading over the open list. It closes by a tap on the mark, on the dimmed pane beside
  it, a swipe, Back, Escape, or **Close workspace list** (`.drawer-close`), the modal drawer's first control: read
  by a screen reader, drawn as a button only while the keyboard is on it. The mark stands where the menu button
  was, so a tap on it within `400ms` of the tap that opened the drawer is that double tap's second half and does
  nothing (the two clicks' own times, lib/useSidebarLayout.ts `SECOND_TAP_MS`).
- The terminal stack contains a positioned terminal surface, then composer or key bar. The xterm
  mount stays alive under the chat lens; changing views never creates a second connection.
- At `<=480px` the brand name, the offline pill and desktop-only control labels go, and the
  palette's button gives its room to the title (the More menu's first item and a hardware
  keyboard still open it).
  Icons and selected context remain.

## 5. Components

Component-level implementation details live in `src/components/` and Git history (`git log -p DESIGN.md`); this document keeps the token tables, themes, spacing, motion, and depth contracts, and below, the owner's component decisions that the code alone does not say.

### Tabs and panes

- A phone (at most 640px wide) draws its tabs as Settings → Appearance → Tabs on a phone says (`phoneTabs`, #3375):
  Under the header, the default, keeps the row as at every width, as herdr's own TUI keeps its tab bar on screen.
- In the header keeps the 52px header of #3099 and draws the tabs in the title's place, one row that scrolls
  sideways; a chevron after it opens the workspace's tabs as a bottom sheet.
- A working tab's mark breathes as its sidebar row's dot does: the owner chose the dot over a ring with a gap
  (2026-12-05), as #860 took the turning arc out of the sidebar, where several at once read as flicker.
- An agent resting on a failed turn draws a warning triangle on its row, tab and alert, where it read as ready
  (#5340): the Claude app shows the error in the chat and T3 Code a banner, but Ovis has many agents in one list.
- Dragging a one-pane tab onto another workspace's sidebar row on the same PC moves it there, with Move to
  workspace…'s guards, as VS Code, Zed and Chrome drag tabs across groups and windows (#4458).
- The split view always takes rows and columns, up to four slots; the `splitGrid` setting that kept the two
  halves of #861 and #1176 is gone.

### Sidebar

- Search lives in the command palette; the roster keeps only a label filter that narrows the lists in place by
  the rows' words and holds no state, approved by the maintainer in #1043 against a palette-only design.
- Cmd/Ctrl-click and Shift-click pick Agents list rows (`.agent-item.is-picked`, the accent tint) to close together, as
  Finder and the Codex app's thread list pick (#5545). The pick draws no bar of its own: a right-click on a picked row
  puts Close N agents first in that row's own menu, and a row outside the pick keeps its menu.
- Longest wait, the default order within a state, puts the oldest `state_change_seq` first, as herdr's agent
  view does (#2015).
- The Agents list's head ends in a sort button (`.agent-sort-toggle`) that opens Settings → Agents order's choices
  plus Name and a direction for Name and Activity, as the Codex and Claude apps sort their thread lists (#5544). A
  choice applies at once, though the pointer and focus that chose it hold the list's rows in place otherwise. A
  workspace order by name is written to herdr once (Sort workspaces by name), never kept as a view of its own, so
  herdr's own sidebar shows the same order.
- Panes a launcher tags `role=background` stand under a folded Background agents heading at the list's end,
  as the Codex app keeps background and subagent work in a box at the bottom of its sidebar (#1369); an
  untagged pane stays where it is, and Background workspaces apart does the same for workspaces (#770).
- Context left on agent rows (off by default, #1305) adds the composer's context ring to each agent row.
- Agents under workspaces (off by default, #773) turns the PCs list into a PC > workspace > agent tree.
- A selected row is the `--bg-hover` fill alone: #1618's leading stroke read as a bracket on a rounded row, so
  the fill stays under the 3:1 it asked for, a trade-off the owner chose (`scripts/sidebar-selection-contrast-demo-regression.ts`).
- A state is said in one word wherever it is named, in every language: English says Needs you, Working, Done,
  Ready and Background, and Korean 작업 중 and 준비됨 (owner, 2026-12-04, over 실행, 대기 and 쉬는 중).
- On a phone, Add PC's sidebar lists every PC of the account, so a phone is never sent to a list of PCs to pick
  from (owner, 2026-12-03, as the Codex app and T3 Code keep every project in the sidebar).
- A reachable account PC not linked to this PC shows **On** in its status and one **Add to this PC** button
  beneath its name. **On** requires an answer or live session; a directory heartbeat alone says **Seen recently**.
  Lists, the sidebar tree, and the PC failure page use **Off** for the same finding. A held, unpaired PC says **New PC**
  before a successful check can label it On; Add is not offered while held. Pairing and route details are separate.
  A list on a page that holds no session to a PC words only what its check found; it does not inherit another page’s failed open.
  Only rows whose word is **Off** go under **n PCs off**. A failed PC stays visible with its reason and Check again.
  A PC away for a reason other than being off (unreachable, refused, or unresponsive) has a failed dot,
  not the muted off dot; the quiet relay row keeps the actionable reason in its tooltip and accessible status.
  On a server-managed relay PC that is off, unreachable, refused or unresponsive, **Check again** asks the server to retry its connection.
  A session that is only trying again never hides a check that found no PC: such a tree reads **Off** with its reason and
  **Check again** on every page that checks it, and the hosted page checks a PC at once when its tree's live session drops.
  The tree stays open meanwhile, so a PC that only restarted comes back on it by itself; a PC no tree is open for goes to
  its link row. (Disconnected stays the word of a session that ended, unless a check found no PC.)
  A press keeps the row's failure until the new open answers, so it never flashes **On** from the check alone.
  On desktop the first-roster wait starts when the server lists the tunnel, not when the window asks
  it to open. If the request expires before registration, the row says **Connecting…** through the
  bounded retry (about 30 seconds total for two expired requests and the intervening backoff).
  A fresh relay-confirmed absence survives an inconclusive check, not a current loss of the relay:
  that names this device's connection, with the lost-carrier mark and **Retry** on a live page.
  A disconnected session says **Disconnected**, not Off: losing a session does not establish that the PC is off. My PCs distinguishes
  same-named PCs by their short relay IDs only when the IDs are known and different. A row too narrow for the whole name
  cuts the name and keeps the tail; its way tag and its state word never draw over each other (a long word goes under
  the tag).
  If the current page loses its carrier and has not reached the relay, the mark by its PC name opens the reason,
  when it was checked, and **Retry** for that connection. If the relay says the PC did not answer, the row instead
  shows **Off** with the reason, check time, and **Check again**.
  If its carrier is still up but herdr is unavailable, **Check again** checks the PC without reopening the carrier
  or replacing herdr's specific error.
  One button word re-checks a PC that is off or could not be reached, on every surface: **Check again** (the PC's own failure page
  too; **Try again** stays for actions that are not a PC's reach). Settings → PCs & devices words a PC's state as every list does,
  its runtime and version on a muted line of its own under it. Its PC list includes the sidebar's link rows, with the same
  state, row actions and relay-ID tails. The header's PC switch lists every PC the sidebar does, its link
  rows included (a pick opens that PC's page), with the same word, Check again and the same relay-ID tails for same-named PCs.
  A PC removed with **Remove PC…** in the desktop app, or one that removed this device, stays a row on every surface (the
  sidebar's link row or tree, the header's PC switch, the map, Settings, Your PCs) and says **Removed**, after a restart or
  an update too, and after the first open of a PC that removed this device forgot its pairing; nothing opens it by itself.
  It has one way back, the same on every surface that draws an action: **Add back**. For a PC removed here it ends the
  removal; for a PC that removed this device it opens that PC's page, which asks to join it again, and the row says
  Removed until the PC lets this device in.
- Each visible PC after the first, and the folded **n PCs off** row, opens with a `--border` hairline that takes
  no space of its own, so a PC's row reads as the head of its workspaces: a folded PC still meets the next with no
  gap, and an open PC's workspaces end with a `--space-2` gap (issue 2617, #5345).
- Another PC the hosted app opens as a tree that sends no roster in time is closed like one that did not open: its
  tries wait 10, 20 and 30 seconds, then it goes back to its link row, which says why in one muted line (the failure's
  own title, its copy in the tooltip) beside **Check again**, in place of the green dot its check alone would draw.
  A middle dot separates two pieces of status text, never the status from its button.
  Only Check again offers it as a tree again: it answers its checks, so a newer check says nothing new.
  A roster whose PC's own entry is not connected (herdr down or stuck on that PC) is no roster: it waits the same, also
  when a good roster turns so. The desktop app's tunnels follow the same rule, with one 10 second wait. While its tries
  go on, its tree keeps saying **Could not reach this machine** with **Check again**, which opens it anew at once; a folded
  tree, whose session rests, says what the page's check found of its PC (On, Off), and before any check the word its link
  row says then (**Checking…**, **Unknown**), with no Check again while the page's own check is coming: a session closed
  on purpose never speaks for its PC, after a reload too.
- An account PC this device may not open by the account key (pcOpenability: no account key on this sign-in, a read of
  the account that failed, one not yet approved for this device, one that never checked in with the account, a PC new
  in the account) says why in the same muted line, ahead of any session failure, with no green dot and no Check again
  while it answers its checks. A pairing saved here is no reason: the account key opens the account's PCs first, and a
  finished pairing opens only a PC that does not take the account's way (an older Ovis).
- A connected other PC whose roster is read every few seconds rather than pushed (its PC ended or refused the event
  stream to this device) draws its dot as a `--hairline` ring of `--status-done`, with "On · updated every 5 s"
  (the poll interval) as its tooltip; a PC on the live stream draws no dot, as before.

### Work Steward task link

In JD's Ovis fork, the selected agent's pane label supplies the task ID for **Open task T-xxxxx** in More. The action is available on desktop and phone.

### The list switch atop the sidebar

- Settings → Appearance → List switch atop the sidebar (device-only, off by default, so the sidebar stays as it
  is until someone asks) adds a switch (`.sidebar-lists`) of All, Workspaces or Agents, drawn as T3 Code and
  Herdr Desktop's Better Sidebar mod draw theirs: text tabs, the chosen one filled, and a `+`
  (`.sidebar-lists-new`) for a new tab with an agent. Hide the Agents list wins over it. Each tab is a finger's
  width on a coarse pointer (#5131).

### Dialogs and Settings

- New workspace: Claude Code's dynamic workflows switch is one compact line, its sentence the switch's
  description and title, not a three-line hint (the owner's review of #2266; @fivetaku's #2282).
- A Settings page opens on its title and its rows, with no intro line (#4989, after the Codex and Claude apps'
  settings: name and control, detail on demand).
- An action on a whole list sits at the end of the line that heads the list, level with its name, never on a line of
  its own under it (owner, 2026-12-06; #3440 before it): Settings → PCs & devices' **Check now** on this PC's own
  row, after its name and **This PC** tag, and **Check now** on the title's line of a self-hosted relay's Your PCs.
  A long name wraps beside the action; the action keeps its place.
- The documents list stays read only inside Files, behind its setting, until a safe write route lands; editing,
  creating and deleting follow on it (#1196).
- Add a connection's Tailscale tab has no field of its own: a PC not in its list is typed in the SSH tab
  (owner, 2026-11-28: no input in two tabs).
- The six-digit code and the QR code stand in one tab each; the Tailscale tab keeps only the step that gives
  this PC an address (`.connect-tailscale-step`; owner, 2026-11-28).
- Where Add PC over SSH adds a PC to the account, the tab puts its phone part first (owner, 2026-11-23): the QR
  code and Pair with a code, whose digits are made only on a press, since a code drawn at once admits whoever sees it.
- An absent Windows herdr waits for the desktop sign-in; the PC's notice offers **Review startup options**, whose
  **Start without Windows sign-in** authorizes one start and keeps no preference (VS Code Workspace Trust's explicit override).
- Settings → PCs & devices opens on the connection map, above the list (owner, 2026-12-06): this PC in the middle,
  its devices and other PCs on one ring around it, eight at most (six at a phone's width) so no name lies over a
  node. Its place (`.relay-orbit-card`: a one-line head, the box the drawing fills, the legend) is taken at full
  size in the page's first frame, before the devices are read and before the drawing's own chunk is in, and is as
  tall whatever it holds, so nothing under it moves when either arrives. The map is always there (owner, 2026-12-08:
  never a missing map): with no device paired and no other PC listed it draws this PC alone and says so in one line
  at the foot of the drawing (`.relay-orbit-empty`, below every ring), in the words the list under it says of no
  paired device then: **No devices paired yet.**, or, for a browser this PC let in through its open gate (a fresh
  install), the name of that browser's own row in the list, **This device · Not paired**. One function words both
  the list and the line. The head, which counts **n of m connected**, counts nothing meanwhile; a PC that is off,
  held or removed is a node as its row in the list words it. No read takes the place back, and the line moves
  nothing in the drawing. **Open map** shows the same drawing over the app, where a wide screen has room for the
  rest.
  A block set above a list that waits on a read follows this rule: it takes its place before the read.
  The account row above the map keeps what the last read of this device's sign-in found: while the page's first read of
  the sign-in is out, the row it showed last holds its place, drawn hidden and out of reach, and a page that last found
  nobody signed in holds none. A device's first sign-in has no place held, and a sign-in that ended elsewhere since (a
  revoked token, another app's sign-out) gives the place back once.
- Its list is the account's where a device came in through the account (owner, 2026-12-06: lists must stay in sync): such a
  row's trash removes the device from the account, so every PC lets it go; a row paired with a code says **Remove from
  this PC**. Such a row is last used on the account's day (any PC), and **Connected** speaks of this PC only. The older
  sign-ins of one device (one name on one system: a reinstall, a beta) fold under its newest row as one line with a
  count and **Remove older sign-ins**; nothing is removed without that press, since two phones of one model share a name.

### Header

- From 769px the selected chat's session totals (worked time, transcript size, the omo goal) follow the crumb as
  their own item, so they wrap out of sight before the crumb does (#2017).

### Chat

- **Collapse work** (`foldWork`, Settings → Chat → Conversation) defaults to on (#5358): a live turn starts
  folded to one borderless line showing the working indicator, active tool icon and step, and elapsed time.
  It stays folded while work waits on the user, its line reading **Needs you**: the prompt card docked over
  the composer carries the question (#5476). With the setting off, a waiting block is open as any live one is.
- The mark of a turn at work is the device's **Working indicator** (`workingStyle`, Settings → Appearance →
  More settings → Chat; owner, 2026-12-06, #5481): Wool, the default, is a tuft of fleece whose four puffs
  billow one after another; Spark is a ten-ray sunburst that turns; Dot is the blinking dot the chat drew
  before; Minimal draws no mark. The words, the live counts and the elapsed time are the same in every
  choice, and the mark is hidden from assistive tech. Wool and Spark are drawn in `--accent`, Dot in
  `--status-working`. With Wool or Spark a soft band of the chat's background slides across the working
  words once a pass (`--dur-shimmer`), fading the letters it crosses and drawing nothing around them
  (owner, 2026-12-06).
- What runs beside the answer is the composer's one chip to say (`.bg-tasks-toggle`, its `data-state`): the
  working tint while the agent works, the blocked tint while it asks, a neutral fill with a still dot once the
  agent rests and tasks go on, and no fill while nothing runs and no plan step is left, whatever the agent does.
  A turn at rest that waits on background work gets no line of its own in the transcript (#5476); only a chat
  with no composer under it (an observed pane) keeps **Waiting for background tasks…** as its last line.
  The model's name in the composer is never cut or hidden (owner, 2026-12-08): where the row is short of room,
  everything else gives way to it one step at a time. First the model's level, then the chip's plan step, its
  background part (the background count is still read) and its counts, leaving the chip's icon; then the pill's own
  room, the agent's mark (the header names the agent too) and the gaps around the caret and the context ring. Only a
  name too long for the row alone wraps (between its parts where it can), and the pill grows with it. The chip gives
  way only where it shares the status row: beside a sentence on a line of its own it gives nothing.
- Live elapsed labels in chat and background work share a one-second clock that stops while the page
  is hidden. In live regions, announce state changes without repeating the elapsed label every second.
- Work blocks (`.work-block`, `.work-row`) are boxless: expanding one reveals a `1px` vertical timeline rail,
  borderless semantic tool icons, directory/basename path contrast, and compact `+N -M` diff stats
  (`.work-row-diffstat`). Command rows merge the `$` header and output into one console well (`.chat-cmd-shell`).
- A folded work block shows its tools' pictures in a strip under its line (`.work-images.is-strip`): one or two
  at their own shape, three or more as a two-column grid of cropped tiles, the newest four (three on a touch
  screen) with two or more others behind a `+N` tile (one other is shown: a `+1` tile would take its cell). A
  tile holds a screenshot's shape until its picture arrives. Opened, each row carries its own pictures. A user's attachments (`.chat-user-images`) follow their count too: one at
  its own shape, two and four or more in two columns, three as one large tile beside two small.
- The image viewer (`.image-lightbox`) lies over the page on glass: `--bg` at 82% over the page blurred by 8px
  (opaque `--bg` and no blur under `prefers-contrast: more`). With more than one picture a scrollable thumbnail
  strip under the caption marks the current one, and a thumbnail's picture is read only once it comes into the
  strip's view. A press on the backdrop closes it, as Escape and Close do; a drag pans, and a press on the
  picture leaves it open.
- Completed background tasks, notices, and teammate deliveries use frameless disclosure rows with a kind
  icon and a one-line outcome preview. Failed commands show an exit-code chip; task batches show outcome
  counts and total known duration. Expanded rows scroll with the chat, not in a separate vertical pane.
  A batch whose tasks all succeeded steps back to the dim ink (`--text-dim`, never an opacity: its small
  print would fall under 4.5:1) until it is hovered, focused or a row is opened (#5476).
- Assistant turns open with a quiet agent avatar and label header (`.chat-agent-head`, hidden from assistive
  tech and omitted on clipboard copy), and settled turns that modified files end with a collapsed changed-files
  summary bar (`.chat-turn-files`, with `.chat-turn-files-head` keeping `--touch-target` on coarse pointers)
  showing status badges and diff stats before expanding to workspace-relative file links (`.chat-turn-file-btn`).
- Minimap ticks (`.chat-minimap-tick`) show a hover/focus preview popover (`.chat-minimap-preview`) on desktop
  while exposing each turn's preview text as its accessible description (`aria-description`).
- Quote and Comment on a selected reply are a pill on a layer over the transcript, never in the flow: a
  selection in progress moves nothing (the composer row of #1845 shook the chat, #1922).
- The grey prompt suggestion never takes a tap, which is how the box is focused to type one's own reply; an
  explicit action (the Suggestion chip, Tab) takes it (#3807).
- A phone has no Tab key: the Suggestion chip is off by default, and a one-finger swipe forward across the empty
  box accepts the suggestion, starting 24px from either screen edge so Android's back gesture stays the system's.

### Markdown

- Bare GitHub PR/issue/commit and GitLab MR/issue URLs render as compact chips (`.markdown-ext-link.is-chip`)
  with host icons glued to the leading token; selecting a chip whole restores the full URL on copy via
  `data-raw-path`.
- GitHub alert blockquotes (`[!NOTE]` through `[!CAUTION]`) render as accent-bordered callouts
  (`.markdown-alert`).
- Code blocks carry a header (`.markdown-code-header`) showing fence title/language, line count from 6 lines,
  a per-block line-wrap toggle (`.markdown-code-wrap`), and copy action; tables add hover/focus `MD` and `CSV`
  copy actions (`.markdown-table-bar`).
- A long press on a rendered link in the Android app and the iPhone and iPad Home Screen web app opens the
  phone's sheet (`MarkdownLinkMenu.tsx`) with Copy link, Open link and, where the phone can share, Share link:
  those WebViews draw no usable link menu of their own, so the sheet follows Android Chrome's, cut to three.
- A local `![alt](path)` in an answer shows the image in place, as the Codex app does, through the file viewer's
  image component; images above 20 MiB offer a download, and external URLs stay links. In the chat it is bounded
  (`--chat-inline-image-w` by `--chat-inline-image-h`) and round-cornered; a Markdown file's preview keeps it
  at the document's width, or at the width its `<img width>` asks for.
- Web links open in a new tab by default; **In the app** opens only pages this PC serves, in the web panel, and
  other hosts keep the new tab, as T3 Code keeps external page links in the browser.
- Copying a selection with rendered math in a Markdown file's preview uses the chat's TeX extraction and Markdown
  delimiters, so the clipboard gets the LaTeX and not KaTeX's glyphs (#5328).

### Terminal key bar

- Show keyboard / Hide keyboard is pinned at the key bar's right end and moves the soft keyboard without changing
  the input mode (#1046); the word a tap shows is kept apart from the measured keyboard, as gmux did (its #307).
- Fold the key bar (touch screens, off by default, #1531) folds the row in Input line mode and gives the terminal
  its height back; a Terminal keys button on the line opens it.

## 6. Motion & Interaction

### Timing

The values are the ones in `src/styles.css`.

| Type | Token | Value | Usage |
|------|-------|-------|-------|
| Micro | `--dur-fast` | `120ms` | Hover, active, toggle and control state |
| Standard | `--dur-base` | `180ms` | Drawer slide; the chat's arrival fade; reserved dialog timing token |
| Pulse | `--dur-pulse` | `1600ms` | Working and reconnecting dots (trough opacity 0.35; text never pulses) |
| Spin | `--dur-spin` | `1600ms` | One turn of a stepped spinner (the command palette's busy arc); the step count sets the frame rate |
| Breathe | `--dur-breathe` | `2000ms` | The working dot of a sidebar row and of its tab, and the status badge's Working dot with it (`badge-breathe`, down to `--breathe-min-opacity`): full for 40% of the cycle, six steps down to that opacity (`0.68`), held, six steps back; every dot shares the document clock's phase, so several runs breathe together. It replaced a spinning arc that read as flicker beside the rows |
| Wool | `--dur-wool` | `1800ms` | One billow of the Wool working indicator (Chat, above): each puff takes six steps up and six back, a quarter of the cycle ahead of the puff before it, so every step of the four falls on the same moment, about seven looks a second |
| Spark | `--dur-spark` | `2400ms` | A fifth of a turn of the Spark working indicator in sixteen steps, swelling and dimming a little on the way; the sunburst looks the same again after it, so the loop never jumps |
| Shimmer | `--dur-shimmer` | `2800ms` | One pass of the band across the working words in 24 steps (60% of the cycle, about 14 looks a second), then a rest |
| Easing | `--ease-out` | `cubic-bezier(0.2, 0, 0, 1)` | Finite transitions |
| Pulse easing | `--ease-pulse` | `steps(2, jump-none)` | Endless working and reconnecting dots: two looks a cycle, about one drawn frame a second |
| Spring easing | `--ease-spring` | `cubic-bezier(0.32, 0.72, 0, 1)` | Voice recording pill enter (180ms, scale 0.96->1 + opacity, from the mic button) and exit (120ms); a phone's sheet rising and springing back |
| Sheet in | `--dur-sheet` | `360ms` | A phone's sheet rising, and springing back after a short drag |
| Sheet out | `--dur-sheet-out` | `240ms` | A phone's sheet dropping, however it closed |

### Rules
- What arrives while a chat is open fades in once: a block of a reply as it streams, and an answer,
  a task result, a notice or a teammate's message that lands whole. Opacity only over `--dur-base`
  (`--ease-out`), in the room the content already takes, so nothing moves and the chat stays at its
  end. Only what is new to the reader fades, as it is first drawn (`@starting-style`): a reply that
  ends fades nothing, and what was there when the chat opened, a pane switched to and a row the
  list draws again as the reader scrolls back stay still. A browser without `@starting-style` shows
  the content at once.
- From `641px` dialogs and their scrims snap open and closed; they have no entrance or exit
  animation. At `<=640px` they are bottom sheets and move as an iPhone's do (Modal, above): what a
  finger drags follows the finger, and the rest rises and drops.
- The voice recording waveform draws every frame only while
  recording, driven by the live microphone level, transform-only (`scaleY` on 7 bars). The pill
  comes and goes with recording and is not a dialog, so the snap rule above does not apply to it.
- `prefers-reduced-motion: reduce` removes pulses, drawer/control transitions, the chat's arrival fade,
  sheet rise and drop, smooth chat scrolling and settings toggle motion; a drag still follows the finger. State remains legible without animation.
  One exception: the sidebar's working dot keeps its stepped breath, opacity only and nothing moving,
  so a running agent does not look frozen.
- Under reduced motion the voice pill swaps its bars for one level bar updated at 4 Hz and drops
  the ring and the morph; the **Recording** label and the timer stay.
- Performance note, measured (#5481, #5445; MacBook Air M1, Chrome 158, 300 s per run): Chrome on macOS
  does not composite a `transform` animation on an SVG element at a pixel ratio above 1, so it runs the
  main thread at every frame (the Wool's puffs as SVG elements: 65 main-thread frames/s and 33% Chrome
  CPU, against 6/s and 24% for the dot); the same stepped Wool on HTML boxes ran 6/s, as the dot does.
  An animation that repaints, such as #5445's `background-position` sweep over text, paints every frame;
  that sweep with the smooth SVG Wool cost about +2 W for the whole Mac over the dot. So an endless
  animation is measured before it ships, and moves an HTML box by `transform` or `opacity` where it can.
- The chat's working indicator moves on `transform` and `opacity`, and the words beside it
  never move: the shimmer is an `::after` box the words clip (`overflow: clip`), and only its
  `transform` moves. The mark stops while it is off screen or its pane is hidden (`src/lib/visibleAnimation.ts`),
  and under reduced motion every choice is its still drawing.
- What moves in a mark is an HTML box with its drawing standing still inside: the span around each puff of
  the Wool, the span around the Spark. Chrome moves a box by itself, on a layer of its own, but not an SVG
  element, the outer `<svg>` included, once the page is zoomed, and every screen with a pixel ratio above 1
  zooms it: there a `transform` animation on an SVG element runs on the main thread at every frame.
- The parts of one endless mark end their iterations together: a part that leads another does so through
  its keyframes, never through `animation-delay`. The page listens for animation events, so the browser
  wakes the main thread at every iteration's end, and the Wool's four puffs, a quarter of a cycle apart by
  delay, woke it four times as often as one animation does.
- Until the app's script runs, `index.html` draws one loading status in `#root` (`.boot`, #2329): a
  28px ring stepped round once per `--dur-spin` on the saved theme's surface, centred, with "Loading Ovis"
  drawn under it in `--text-dim` at `--fs-sm` in a generic sans-serif no `@font-face` backs (the ring
  `aria-hidden`, the words the status read out), shown only after 400ms so a fast start does not flash it, and
  still under reduced motion. React's first frame replaces it. It follows T3 Code's `index.html`
  boot shell, which React also replaces; Ovis draws a spinner rather than a still logo, because
  on a slow link a still picture is what looked frozen.
- The connection map (Settings → PCs & devices, on the page and over the app) shows packet flow on
  live direct, relay and SSH paths only while the page is visible and reduced motion is off; the relay
  hub's beat starts and stops with those flows.
  A dragged node follows the pointer and springs back when let go; under reduced motion it returns
  at once. On the page a finger moving up or down on the map scrolls the page, from a node too;
  over the app one finger drags a node whichever way it moves.

## 7. Depth & Surface

### Strategy

**Tonal shift + hairline, with shadow reserved for overlays.** Resting shell surfaces have no shadow.

| Type | Value | Usage |
|------|-------|-------|
| Hairline | `var(--hairline) solid var(--border)` | Shell, fields, controls |
| Strong edge | `var(--border-strong)` | Hover/focus separation |
| Dashed edge | `var(--hairline) dashed var(--border)` | Unknown/empty states |
| Tonal lift | `--bg-elevated` on `--bg-panel` | Selection, chips, tracks |
| Tinted lift | Named tint over an opaque surface | Primary and agent states |
| Drawer shadow | `--shadow-drawer` | Mobile drawer |
| Overlay shadow | `--shadow-pop` | Menus, palette and modal cards |
| Card shadow | `--shadow-card` | The composer's input box — the one resting card in chat mode |

The surface roles (`--surface-canvas` < `--surface-chrome` < `--surface-raised` < `--surface-overlay`,
section 2) climb monotonically in both modes by aliasing the palette, not by new colours. A sheet
(`.modal`, the bottom sheet) paints `--bg-panel`, and a card inside it reads `--surface-raised`: a
step up in dark, and in light a hairline group on the sheet's own paper, because the light palettes
keep their raised step at the panel (amber, charcoal and codex), and six of the herdr ports
(tokyo-night-day, gruvbox-light, one-light, solarized-light, kanagawa-lotus, rose-pine-dawn) have no
step above the panel at all: their `--bg-input` and `--bg-elevated` sit below it. A lighter inner
step would be a new palette colour in every light theme block, an owner's palette call, not a remap;
until then the card's hairline is its edge in light.

## 8. Accessibility

- Global shortcuts default to **Mod+Shift+key** (Mod is Command on Apple platforms, Ctrl elsewhere), so a plain
  Ctrl+key still reaches the terminal.
- Close pane (#3286) and Close tab (#3751) have no default key: ⌘W and Ctrl+W close the browser tab, and Record
  refuses them.
- Reopen closed panel is offered in the Files header and command palette only when a closed file,
  diff, or web panel is available. It has no default key: Mod+Shift+T is the browser's restore-tab key.
  Users can assign their own shortcut in Settings.
- A Markdown task box (`.markdown-task-box`) is a read-only indicator, not a control: the agent's text owns the
  task, so the box is exempt from the target-size floors and a design-gate `target` hit on it is allowlisted.
- On a touch screen the app's chrome is not selectable and opens no link callout, while the transcript, code,
  files and fields stay selectable.

### Accepted debt

| Item | Location | Why accepted | Exit |
|------|----------|--------------|------|
| Terminal content accessibility relies on xterm defaults | `PaneTerminal.tsx` | Screen-reader mode changes terminal DOM and input behavior | Decide with herdr TUI owners |
