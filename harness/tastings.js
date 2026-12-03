/**
 * In-memory stand-in for src/lib/tastings.js, aliased in only when
 * VITE_HARNESS=1 (see vite.config.js). Never bundled by a real build.
 *
 * It exists because everything in Sip sits behind an email one-time code, so
 * the saved lists cannot be looked at during development without a code from a
 * live inbox -- and the To try / Tried split is a screen you have to SEE to
 * judge. Same exported surface as the real module, seeded with enough rows to
 * show both lists non-empty and the ranking actually ordering something.
 */
const wait = (ms = 120) => new Promise((r) => setTimeout(r, ms))

let seq = 0
const id = () => `dev-${++seq}`
const at = (n) => new Date(Date.now() - n * 3600e3).toISOString()

const store = {
  wine: [
    { id: id(), name: 'Produttori del Barbaresco 2019', producer: 'Produttori del Barbaresco', style: 'Nebbiolo', origin: 'Barbaresco, Piedmont, Italy', rating: 4.5, created_at: at(50) },
    { id: id(), name: 'Sassarello 2016', producer: 'Poggio Argentiera', style: 'Sangiovese', origin: 'Maremma, Tuscany, Italy', rating: 5, created_at: at(70) },
    { id: id(), name: 'Chianti Classico 2021', producer: 'Fontodi', style: 'Sangiovese', origin: 'Chianti Classico, Italy', rating: 2.5, created_at: at(90) },
    { id: id(), name: 'Bernard Baudry Chinon "Les Granges" 2022', producer: 'Bernard Baudry', style: 'Cabernet Franc', origin: 'Chinon, Loire, France', rating: null, created_at: at(4) },
    { id: id(), name: 'Tornatore Etna Rosso 2022', producer: 'Tornatore', style: 'Nerello Mascalese', origin: 'Etna, Sicily, Italy', rating: null, created_at: at(2) },
    // Shaped like rows the wine.com sync writes (sync/winecom-sync.mjs).
    { id: id(), name: 'Vinos de Arganza Alvarez de Toledo Mencia 2021', style: 'Mencia', origin: 'Bierzo, Spain', rating: null, created_at: at(1),
      winecom_id: '1288870', winecom_rating: null, source: 'import+winecom',
      winecom: {
        url: 'https://www.wine.com/product/vinos-de-arganza-alvarez-de-toledo-mencia-2021/1288870',
        image: 'https://assets.wine.com/winecom/image/upload/h_600,c_fit,f_auto,q_auto:good/wzd8fwwsszadhxwqiwe6.jpg',
        price: 22, community: { avg: 3.9, count: 288 },
        somm: { name: 'Josefina', note: 'For this holiday season, try this Mencia with your Thanksgiving dinner. Soft and smooth, it plays well with everything on the table.' },
        critics: [
          { score: 93, source: 'Wine Enthusiast', review: 'Dark cherry and violet on the nose, with a supple, juicy palate and a peppery finish.' },
          { score: 92, source: 'James Suckling', review: 'Bright and crunchy, with red berries and a slate edge. Drink now.' },
        ],
        winemaker: 'This wine stands out because of its marked fruity character, with notes of red fruit, a fresh acidity and soft tannins.',
        fetched_at: '2026-12-03T16:00:00Z',
      } },
    { id: id(), name: 'Delas Cotes-du-Rhone Saint-Esprit Rouge 2024', style: 'Rhône Blends', origin: 'Cotes du Rhone, Rhone, France', rating: 5, created_at: at(6),
      winecom_id: '4125342', winecom_rating: 4, source: 'import+winecom',
      winecom: {
        url: 'https://www.wine.com/product/delas-cotes-du-rhone-saint-esprit-rouge-2024/4125342',
        image: 'https://assets.wine.com/winecom/image/upload/h_600,c_fit,f_auto,q_auto:good/nh17w4ev4lnq8m61a2q6.jpg',
        community: { avg: 3.8, count: 1232 },
        critics: [{ score: 93, source: 'James Suckling', review: 'Plums, black olives and violets. Medium-bodied with fine tannins.' }],
        winemaker: 'Deep, plum-like colour. The nose is classic Syrah, with blackberry and spice.',
        fetched_at: '2026-12-03T16:00:00Z',
      } },
  ],
  beer: [
    { id: id(), name: 'Guinness Draught', producer: 'St. James’s Gate', style: 'Irish dry stout', origin: 'Dublin, Ireland', abv: 4.2, rating: 4, created_at: at(30) },
    { id: id(), name: 'Pliny the Elder', producer: 'Russian River', style: 'Double IPA', origin: 'Santa Rosa, CA', abv: 8, rating: null, created_at: at(3) },
  ],
  spirit: [
    { id: id(), name: 'Lagavulin 16', producer: 'Lagavulin', style: 'Islay single malt', origin: 'Islay, Scotland', abv: 43, rating: 5, created_at: at(120) },
  ],
}

const fill = (r) => ({
  producer: null, style: null, origin: null, abv: null, notes: null,
  axes: null, axes_confidence: null, lookup_basis: null, source: 'lookup',
  tasted_on: r.rating == null ? null : '2026-09-02', user_id: 'dev', photo_path: null,
  winecom_id: null, winecom_rating: null, winecom: null,
  ...r,
})

Object.keys(store).forEach((k) => { store[k] = store[k].map(fill) })

const find = (rowId) => {
  for (const cat of Object.keys(store)) {
    const hit = store[cat].find((r) => r.id === rowId)
    if (hit) return { cat, hit }
  }
  throw new Error('no such row')
}

export async function listTastings(category) {
  await wait()
  return store[category].slice()
}

export const sourceTag = (viaLabel, confirmed) =>
  `${viaLabel ? 'label' : 'lookup'}${confirmed ? '+obdb' : ''}`

export async function addTasting({ category, rating = null, lookup, query, notes, source, extra }) {
  await wait()
  const row = fill({
    id: id(),
    category,
    name: lookup?.name || query,
    producer: lookup?.producer ?? null,
    style: lookup?.style ?? null,
    origin: lookup?.origin ?? null,
    abv: lookup?.abv ?? null,
    rating,
    notes: notes || null,
    source: source || 'lookup',
    created_at: new Date().toISOString(),
    ...extra,
  })
  store[category] = [row, ...store[category]]
  return row
}

export async function rateTasting(rowId, rating) {
  await wait()
  const { hit } = find(rowId)
  hit.rating = rating
  hit.tasted_on = '2026-09-02'
  return { ...hit }
}

export async function unrateTasting(rowId) {
  await wait()
  const { hit } = find(rowId)
  hit.rating = null
  hit.tasted_on = null
  return { ...hit }
}

export async function setTastingPhoto(rowId, path) {
  await wait()
  const { hit } = find(rowId)
  hit.photo_path = path
  return { ...hit }
}

export async function deleteTasting(rowId) {
  await wait()
  const { cat } = find(rowId)
  store[cat] = store[cat].filter((r) => r.id !== rowId)
}
