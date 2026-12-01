// The look two mods share: claude-mod-local-server and claude-mod-heroku-pipeline each hold a copy.
// Keep them identical.
import type { ElementChildren, Elements } from 'claude-code'

type Desktop = Elements['desktop']
export type UI = Pick<Desktop, 'Box' | 'Text' | 'Button'> & {
  /** Absent on the terminal, which draws a glyph instead. */
  Svg?: Desktop['Svg']
}

export type RenderChildren = ElementChildren['children']

// Translucent, so that they read on the light and the dark theme.
export const CARD = '#8080800d'
export const LINE = '#80808038'
export const ALERT = '#e0484822'
export const PAINT = { ok: '#22a35a', running: '#d98700', failed: '#e04848', waiting: '#80808040' }

// Columns every card shares, so that both mods line up.
export const LABEL = 13
export const NAME = 20
// Every card keeps this room on its right, so that a corner button moves no column.
export const CORNER = 4

export const svg = (width: number, height: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}">${body}</svg>`

export type Step = 'ok' | 'running' | 'failed' | 'waiting'
/** A step of a deployment, or something that works but asks for a look. */
export type Status = Step | 'warning'
export type Tone = 'success' | 'warning' | 'error'

// A native button takes text alone, so its icon is a character; U+FE0E keeps
// macOS from drawing it as an emoji. The app collapses plain spaces, so the gap
// after the icon is an en space (U+2002).
const glyph = (code: string) => `${code}︎ `
export const OPEN = glyph('↗')
export const PROMOTE = glyph('⇧')
export const START = glyph('▶')
export const STOP = glyph('■')
export const GIVE = glyph('→')
export const TAKE = glyph('⏏')
export const CHECKS = glyph('\u25CE')
export const LOGS = glyph('≡')
export const DIFF = glyph('⇄')
export const FIX = glyph('✦')
// A button that is its icon alone.
export const COLLAPSE = '\u25B4\uFE0E'
export const EXPAND = '\u25BE\uFE0E'

export const plural = (count: number, one: string, many: string) =>
  `${count} ${count > 1 ? many : one}`

export function icon({ Svg, Text }: UI, step: Status) {
  const label = { ok: 'done', running: 'in progress', failed: 'failed', waiting: 'to come', warning: 'to check' }[step]
  if (!Svg)
    return <Text>{{ ok: '✓', running: '●', failed: '✗', waiting: '○', warning: '!' }[step]}</Text>
  const paint = step === 'warning' ? PAINT.running : PAINT[step]
  const body = {
    warning: `<path d="M8 1.5 15 14H1Z" fill="${paint}" stroke="${paint}" stroke-width="1.5" stroke-linejoin="round"/><path d="M8 6v3.5M8 11.8v.1" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>`,
    ok: `<circle cx="8" cy="8" r="7" fill="${paint}"/><path d="M4.8 8.3l2.2 2.2 4.2-4.6" fill="none" stroke="#fff" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>`,
    running: `<circle cx="8" cy="8" r="6" fill="none" stroke="#80808040" stroke-width="2"/><path d="M8 2a6 6 0 0 1 6 6" fill="none" stroke="${paint}" stroke-width="2" stroke-linecap="round"><animateTransform attributeName="transform" type="rotate" from="0 8 8" to="360 8 8" dur="0.9s" repeatCount="indefinite"/></path>`,
    failed: `<circle cx="8" cy="8" r="7" fill="${paint}"/><path d="M5.5 5.5l5 5m0-5l-5 5" stroke="#fff" stroke-width="1.7" stroke-linecap="round"/>`,
    waiting: `<circle cx="8" cy="8" r="6" fill="none" stroke="#808080" stroke-width="1.5" stroke-dasharray="3 3"/>`,
  }[step]

  return <Svg source={svg(16, 16, body)} alt={label} width={16} height={16} />
}

export type Fact = false | null | undefined | { text: string; tone?: Tone }

export type Row = {
  key: string
  state: Status
  name: string
  /** Every name is a button: the app insets a button's text, and the names must line up. */
  onName: () => unknown
  /** In order: the plain ones dim, the others in their color. */
  facts: Fact[]
  actions?: RenderChildren
  /** What ends the line, against the right edge. */
  end?: RenderChildren
  below?: RenderChildren
}

/** One line, cut at its end: the facts that matter come first. */
export function factsLine({ Text }: UI, facts: Fact[]) {
  return (
    <Text size="caption" wrap="truncate-end">
      {facts
        .filter(fact => !!fact)
        .map((fact, index) => (
          <Text size="caption" dimColor={!fact.tone} color={fact.tone}>
            {index ? ` · ${fact.text}` : fact.text}
          </Text>
        ))}
    </Text>
  )
}

/** One environment: state, name, facts, actions. */
export function line(ui: UI, row: Row, nameWidth = NAME) {
  const { Box, Text, Button } = ui

  return (
    <Box key={row.key} flexDirection="column">
      <Box alignItems="center" gap={1}>
        {icon(ui, row.state)}
        <Box width={nameWidth} flexShrink={0}>
          <Button key={`name-${row.key}`} plain label={row.name} onPress={row.onName} />
        </Box>
        <Box flexGrow={1} flexShrink={1} width={0}>
          {factsLine(ui, row.facts)}
        </Box>
        <Box flexShrink={0} gap={1} alignItems="center">
          {row.actions}
        </Box>
        {row.end}
      </Box>
      {row.below}
    </Box>
  )
}

/** A framed set of rows, named on its left, with room for a button in its top right corner. */
export function group({ Box, Text }: UI, key: string, label: string, body: RenderChildren, corner?: RenderChildren) {
  return (
    <Box key={key} borderStyle="round" borderColor={LINE} backgroundColor={CARD} paddingX={1} gap={1}>
      <Box width={LABEL} flexShrink={0}>
        <Text size="caption" weight="semibold" dimColor>{label}</Text>
      </Box>
      <Box flexDirection="column" flexGrow={1} flexShrink={1} rowGap="xs">
        {body}
      </Box>
      <Box width={CORNER} flexShrink={0} flexDirection="column" alignItems="flex-end">
        {corner}
      </Box>
    </Box>
  )
}
