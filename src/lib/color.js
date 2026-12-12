/**
 * Wine colour, shared by the list reader and the single-bottle reader.
 *
 * Shown as a caps word, never as a colour: every circle in this app means
 * palate fit (DESIGN.md), and no colour outside that table enters the app. A
 * pink dot for rosé would read as a fit score.
 *
 * palate-v1 was fitted on 23 reds, so every colour but red is an extrapolation.
 * Sparkling wins over rosé and orange (a sparkling rosé is "sparkling"), because
 * the bubbles change what you are drinking more than the tint does.
 */
export const COLORS = ['red', 'white', 'orange', 'rose', 'sparkling', 'sweet', 'fortified', 'unknown']

export const COLOR_LABEL = {
  red: 'Red',
  white: 'White',
  orange: 'Orange',
  rose: 'Rosé',
  sparkling: 'Sparkling',
  sweet: 'Sweet',
  fortified: 'Fortified',
}

export const normColor = (c) => {
  const v = String(c ?? '').toLowerCase().trim().replace('é', 'e')
  if (v === 'skin contact' || v === 'skin-contact' || v === 'amber') return 'orange'
  if (v === 'rosato' || v === 'rosado') return 'rose'
  return COLORS.includes(v) ? v : 'unknown'
}

/** Prompt text for the field, so both readers infer it the same way. */
export const COLOR_RULE = `- "color" is red|white|orange|rose|sparkling|sweet|fortified|unknown. Unlike the other
  fields this one MAY be inferred: from the section heading (Bianco/Blanc/Weiss = white,
  Rosso/Rouge/Tinto = red, Skin contact/Macerated/Amber/Ramato = orange, Rosato/Rosé = rose,
  Bubbles/Bulles/Pet-nat/Champagne/Cava/Cremant/Franciacorta/Lambrusco = sparkling,
  Dessert/Sticky = sweet, Sherry/Port/Madeira = fortified), then from the grape or appellation
  (Chablis = white, Barolo = red). Natural-wine lists often have no headings: a white grape
  with skin contact, "macerated" or "orange" on the line is orange. "unknown" when the line
  gives no real signal, e.g. a fantasy cuvee name with no grape and no heading.`
