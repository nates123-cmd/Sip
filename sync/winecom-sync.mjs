#!/usr/bin/env node
/**
 * wine.com <-> Sip, run on Nate's Mac (launchd com.nate.sip-winecom: at login
 * and hourly, a missed run fires on wake).
 *
 *   node winecom-sync.mjs             one pass
 *   node winecom-sync.mjs --dry-run   print what it would do, write nothing anywhere
 *
 * Why the Mac and a real Chrome window: wine.com sits behind DataDome. Press
 * learned the hard way (fetcher/fetch.mjs) that it blocks headless Chrome and
 * Playwright's own Chromium, and flags plain cookie-bearing HTTP after a few
 * requests. Real Google Chrome, headed, window parked offscreen, passes. Nate
 * signs into wine.com with Apple, which only a person can do, so this profile
 * is signed in once by hand (winecom-login.mjs) and then reused.
 *
 * One page load per run. Everything after it (the MyWine pages, product pages,
 * the rating reads and writes) is fetch() from inside that page, the way the
 * site's own code does it, so the bot checker sees one visit, not fifty.
 *
 * What a pass does:
 *   1. Reads every MyWine page: subscription picks ("Picked for you") and the
 *      bottles Nate rated on wine.com.
 *   2. Links existing Sip wine rows to wine.com ids by name (the 23 imported
 *      in October have no id yet).
 *   3. Adds MyWine bottles Sip has never seen. Picks land in To try, rated
 *      ones in Tried. A bottle deleted in Sip is remembered in state.json and
 *      not re-added.
 *   4. Settles ratings, three-way against `winecom_rating` (what both sides
 *      agreed on last pass): only Sip moved -> push to wine.com; only wine.com
 *      moved -> pull into Sip; both moved -> the later change wins. A rating
 *      cleared in Sip is NOT cleared on wine.com.
 *   5. Copies picture, critic reviews, community average, somm note and
 *      winemaker notes onto rows that do not have them yet, a few per pass.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'

const HOME = os.homedir()
const APP = path.join(HOME, 'Library/Application Support/sip-winecom')
const PROFILE = path.join(APP, 'chrome-profile')
const STATE = path.join(APP, 'state.json')
const LOGDIR = path.join(HOME, '.local/state/sip-winecom')
const DRY = process.argv.includes('--dry-run')
const DETAILS_PER_PASS = 20
const ORIGIN = 'https://www.wine.com'

fs.mkdirSync(LOGDIR, { recursive: true })
const log = (...a) => {
  const line = `${new Date().toISOString()} ${DRY ? '[dry] ' : ''}${a.join(' ')}`
  console.log(line)
  fs.appendFileSync(path.join(LOGDIR, 'sync.log'), line + '\n')
}

function readEnv() {
  const f = path.join(APP, '.env')
  if (!fs.existsSync(f)) throw new Error(`no ${f}; run sync/setup.sh`)
  const env = {}
  for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
    const m = line.match(/^([A-Z_]+)=(.*)$/)
    if (m) env[m[1]] = m[2].trim()
  }
  for (const k of ['SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'SIP_OWNER_ID']) {
    if (!env[k]) throw new Error(`${k} missing from ${f}; re-run sync/setup.sh`)
  }
  return env
}

const ENV = readEnv()

async function sb(method, p, body) {
  const res = await fetch(`${ENV.SUPABASE_URL}/rest/v1/${p}`, {
    method,
    headers: {
      apikey: ENV.SUPABASE_SERVICE_KEY,
      Authorization: `Bearer ${ENV.SUPABASE_SERVICE_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`supabase ${method} ${p.split('?')[0]} ${res.status}: ${text.slice(0, 200)}`)
  return text ? JSON.parse(text) : null
}

const readState = () => {
  try { return JSON.parse(fs.readFileSync(STATE, 'utf8')) } catch { return { seen: [] } }
}
const writeState = (s) => { if (!DRY) fs.writeFileSync(STATE, JSON.stringify(s, null, 1)) }

/* Names match across the two sides after this. wine.com's names are what the
 * October import copied, so exact-after-normalising is enough; a fuzzy match
 * here could hang one bottle's rating on another. */
const norm = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
  .toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, ' ').trim()

/* "12/2/26" -> "2026-12-02" */
function usDate(s) {
  const m = String(s || '').match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})/)
  if (!m) return null
  const y = m[3].length === 2 ? `20${m[3]}` : m[3]
  return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`
}

/* wine.com stores half-stars, 2..10 (one star is its floor). Sip stores 0.5-5. */
const toHalf = (r) => Math.min(10, Math.max(2, Math.round(Number(r) * 2)))
const fromHalf = (h) => (h ? h / 2 : null)
const same = (a, b) => (a == null && b == null) || (a != null && b != null && Number(a) === Number(b))

/* ---------------- in-page functions (run inside wine.com) ---------------- */

function pageSession() {
  const html = document.documentElement.outerHTML
  const cid = Number((html.match(/"customerId"\s*:\s*(\d{3,})/) || [])[1] || 0)
  const csrf = (html.match(/"csrf"\s*:\s*"([^"]+)"/) || [])[1] || ''
  return { cid, hasCsrf: !!csrf }
}

async function pageMyWine() {
  const out = []
  for (let n = 1; n <= 40; n++) {
    const html = await fetch('/activity/mywine' + (n > 1 ? '/' + n : '')).then((r) => r.text())
    const d = new DOMParser().parseFromString(html, 'text/html')
    const items = [...d.querySelectorAll('.prodItem')]
    if (!items.length) break
    for (const it of items) {
      const T = (s) => { const x = it.querySelector(s); return x ? x.textContent.replace(/\s+/g, ' ').trim() : null }
      const href = it.querySelector('.prodItemInfo_link')?.getAttribute('href') || ''
      const id = (href.match(/\/(\d+)\/?$/) || [])[1]
      if (!id) continue
      const star = it.querySelector('.starRating_star.js-hasRating')
      const half = star ? Number((star.className.match(/starRating_star-(\d+)/) || [])[1]) || null : null
      const img = it.querySelector('.prodItemImage_image-default')
      const imgSrc = img ? (img.getAttribute('src') || img.getAttribute('data-src') || '') : ''
      const avg = T('.averageRating') || ''
      out.push({
        id, path: href, name: T('.prodItemInfo_name'),
        varietal: T('.prodItemInfo_varietal'), origin: T('.prodItemInfo_originText'),
        half, activity: T('.userRatingsComp_date'),
        imageId: (imgSrc.match(/\/([a-z0-9]+)\.(?:jpg|png)/i) || [])[1] || null,
        // On sale the regular price is struck through; the sale one is what it costs.
        price: Number((T('.productPrice_price-saleWhole') || T('.productPrice_price-regWhole') || '').replace(/\D/g, '')) || null,
        // "3.8 (All Vintages • 1,232)" or "3.9 Very Good (7)": count is the last number in the parens.
        communityAvg: Number((avg.match(/^([\d.]+)/) || [])[1]) || null,
        communityCount: Number(((avg.match(/([\d,]+)\)\s*$/) || [])[1] || '').replace(/,/g, '')) || null,
      })
    }
  }
  return out
}

async function pageProduct(href) {
  const res = await fetch(href)
  if (!res.ok) return { error: `HTTP ${res.status}` }
  const d = new DOMParser().parseFromString(await res.text(), 'text/html')
  const T = (root, s) => { const x = root.querySelector(s); return x ? x.textContent.replace(/\s+/g, ' ').trim() : null }
  const og = d.querySelector('meta[property="og:image"]')?.content || ''
  return {
    imageId: (og.match(/\/([a-z0-9]+)\.(?:jpg|png)/i) || [])[1] || null,
    somm: T(d, '.sommLineItemNote_note') ? { name: T(d, '.sommLineItemNote_name'), note: T(d, '.sommLineItemNote_note') } : null,
    winemaker: T(d, '.pipProdMakerNote_copy'),
    critics: [...d.querySelectorAll('.pipProdProReviews_item')].map((li) => ({
      score: Number(T(li, '.pipProdProReviews_rating')) || null,
      source: T(li, '.pipProdProReviews_name'),
      review: T(li, '.pipProdProReviews_review'),
    })).filter((c) => c.score || c.review),
  }
}

/* The site's own userRatings model, called the way its jQuery sync calls it:
 * /api/<clientPath> + csrf, X-Requested-With, JSON. Without those headers the
 * endpoint answers with the HTML shell. The PUT carries back what the GET
 * returned (note, privacy, product line, vintage) so only the rating moves. */
async function pageRating({ id, half }) {
  const html = document.documentElement.outerHTML
  const cid = (html.match(/"customerId"\s*:\s*(\d{3,})/) || [])[1]
  const csrf = (html.match(/"csrf"\s*:\s*"([^"]+)"/) || [])[1]
  const url = `/api/product/userRatings/${id}?customerId=${cid}&csrf=${encodeURIComponent(csrf)}`
  const headers = { Accept: 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' }
  const get = async () => {
    const r = await fetch(url, { headers, credentials: 'same-origin' })
    const t = await r.text()
    try { return JSON.parse(t) } catch { throw new Error(`rating GET ${r.status} not JSON`) }
  }
  const before = await get()
  if (half == null) return { before: before.ratingValue ?? null }
  const body = {
    customerId: Number(cid), bestRating: 10, worstRating: 0,
    ratingValue: half, crossVintageRatingValue: half,
    reviewBody: before.reviewBody || '', isPrivate: !!before.isPrivate,
    productLineId: before.productLineId, vintage: before.vintage,
  }
  const r = await fetch(url, {
    method: 'PUT', credentials: 'same-origin',
    headers: { ...headers, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`rating PUT ${r.status}`)
  const after = await get()
  return { before: before.ratingValue ?? null, after: after.ratingValue ?? null }
}

/* ------------------------------- the pass -------------------------------- */

const imageUrl = (imageId) => imageId
  ? `https://assets.wine.com/winecom/image/upload/h_600,c_fit,f_auto,q_auto:good/${imageId}.jpg`
  : null

async function main() {
  if (!fs.existsSync(PROFILE)) {
    log('no chrome profile; run: node winecom-login.mjs')
    process.exit(3)
  }

  let ctx
  try {
    ctx = await chromium.launchPersistentContext(PROFILE, {
      channel: 'chrome',
      headless: false,
      viewport: { width: 1280, height: 900 },
      ignoreDefaultArgs: ['--enable-automation'],
      args: ['--disable-blink-features=AutomationControlled', '--no-first-run',
        '--no-default-browser-check', '--window-position=-32000,-32000'],
    })
  } catch (e) {
    log('could not open Chrome on the profile (login window still open, or a pass mid-run?):', e.message.split('\n')[0])
    process.exit(4)
  }

  try {
    const page = ctx.pages()[0] || (await ctx.newPage())
    page.setDefaultTimeout(45000)
    await page.goto(`${ORIGIN}/activity/mywine`, { waitUntil: 'domcontentloaded' })
    await page.waitForTimeout(1500)

    const title = await page.title()
    if (/blocked|robot|access denied|captcha/i.test(title) || await page.$('iframe[src*="captcha-delivery"]')) {
      log(`bot wall (title: ${title.slice(0, 60)}); dropping the datadome cookie, trying again next pass`)
      await ctx.clearCookies({ name: 'datadome' }).catch(() => {})
      process.exitCode = 5
      return
    }

    const sess = await page.evaluate(pageSession)
    const mywine = sess.cid > 0 ? await page.evaluate(pageMyWine) : []
    if (!sess.cid || !sess.hasCsrf || mywine.length === 0) {
      log('not signed in to wine.com in the sync profile; run: node winecom-login.mjs')
      process.exitCode = 3
      return
    }
    log(`MyWine: ${mywine.length} bottles, ${mywine.filter((w) => w.half).length} rated`)

    const state = readState()
    const seen = new Set(state.seen || [])

    // Every wine row either of them can see. Service key, so filter by hand:
    // the owner's rows plus any already linked (Amanda's, once she adds some).
    const rows = await sb('GET', `sip_tastings?select=id,user_id,name,rating,tasted_on,winecom_id,winecom_rating,winecom,rating_changed_at,created_at&category=eq.wine&or=(user_id.eq.${ENV.SIP_OWNER_ID},winecom_id.not.is.null)&limit=1000`)
    const byWc = new Map(rows.filter((r) => r.winecom_id).map((r) => [r.winecom_id, r]))
    const byName = new Map()
    for (const r of rows) if (!r.winecom_id) byName.set(norm(r.name), r)

    const counts = { linked: 0, added: 0, pushed: 0, pulled: 0, details: 0, skipped: 0 }

    for (const w of mywine) {
      const wcRating = fromHalf(w.half)
      let row = byWc.get(w.id)

      // 2. link by name
      if (!row) {
        const hit = byName.get(norm(w.name))
        if (hit) {
          byName.delete(norm(w.name))
          // First sight: whatever wine.com holds now is the agreed baseline,
          // so a Sip rating that differs from it reads as a Sip change.
          const patch = { winecom_id: w.id, winecom_rating: wcRating }
          log(`link "${w.name}" -> ${w.id}`)
          if (!DRY) Object.assign(hit, (await sb('PATCH', `sip_tastings?id=eq.${hit.id}`, patch))[0])
          else Object.assign(hit, patch)
          row = hit
          byWc.set(w.id, row)
          counts.linked++
        }
      }

      // 3. add what Sip has never had
      if (!row) {
        if (seen.has(w.id)) { counts.skipped++; continue } // deleted in Sip on purpose
        const insert = {
          user_id: ENV.SIP_OWNER_ID, category: 'wine', name: w.name,
          style: w.varietal, origin: w.origin, rating: wcRating,
          tasted_on: wcRating != null ? usDate(w.activity) : null,
          source: 'import+winecom', lookup_basis: 'wine.com MyWine',
          winecom_id: w.id, winecom_rating: wcRating,
          winecom: { url: ORIGIN + w.path, image: imageUrl(w.imageId), price: w.price,
            community: w.communityAvg ? { avg: w.communityAvg, count: w.communityCount } : null },
        }
        log(`add "${w.name}" (${wcRating != null ? `rated ${wcRating}` : 'to try'})`)
        if (!DRY) row = (await sb('POST', 'sip_tastings', insert))[0]
        else row = { ...insert, id: `dry-${w.id}` }
        byWc.set(w.id, row)
        seen.add(w.id)
        counts.added++
        continue
      }
      seen.add(w.id)

      // 4. settle the rating
      const base = row.winecom_rating
      const sipMoved = !same(row.rating, base)
      const wcMoved = !same(wcRating, base)
      let action = null
      if (same(row.rating, wcRating)) {
        if (!same(base, wcRating)) action = 'agree'
      } else if (sipMoved && !wcMoved) action = 'push'
      else if (wcMoved && !sipMoved) action = 'pull'
      else {
        // Both moved. wine.com only gives a day; Sip wins a same-day tie.
        const sipDay = (row.rating_changed_at || row.created_at || '').slice(0, 10)
        action = sipDay >= (usDate(w.activity) || '') ? 'push' : 'pull'
      }
      if (action === 'push' && row.rating == null) action = null // never clear wine.com from Sip

      if (action === 'agree') {
        if (!DRY) await sb('PATCH', `sip_tastings?id=eq.${row.id}`, { winecom_rating: wcRating })
      } else if (action === 'push') {
        const half = toHalf(row.rating)
        log(`push "${w.name}": wine.com ${wcRating ?? '-'} -> ${half / 2}`)
        if (!DRY) {
          const r = await page.evaluate(pageRating, { id: w.id, half })
          if (r.after !== half) throw new Error(`wine.com kept ${r.after} after PUT ${half} for ${w.id}`)
          await sb('PATCH', `sip_tastings?id=eq.${row.id}`, { winecom_rating: half / 2 })
          await page.waitForTimeout(800 + Math.random() * 700)
        }
        counts.pushed++
      } else if (action === 'pull') {
        log(`pull "${w.name}": Sip ${row.rating ?? '-'} -> ${wcRating ?? '-'}`)
        if (!DRY) {
          await sb('PATCH', `sip_tastings?id=eq.${row.id}`, {
            rating: wcRating, winecom_rating: wcRating,
            tasted_on: wcRating != null ? (usDate(w.activity) || row.tasted_on) : null,
          })
        }
        counts.pulled++
      }

      // keep list-level facts fresh on rows that have details already
      if (row.winecom && !DRY && (row.winecom.community?.avg !== w.communityAvg)) {
        await sb('PATCH', `sip_tastings?id=eq.${row.id}`, {
          winecom: { ...row.winecom, community: w.communityAvg ? { avg: w.communityAvg, count: w.communityCount } : null },
        })
      }
    }

    // 5. product details, a few per pass so one run never hammers the site
    const need = mywine.filter((w) => { const r = byWc.get(w.id); return r && !r.winecom?.fetched_at })
    for (const w of need.slice(0, DETAILS_PER_PASS)) {
      const row = byWc.get(w.id)
      const p = await page.evaluate(pageProduct, w.path)
      if (p.error) { log(`details "${w.name}": ${p.error}`); continue }
      const winecom = {
        url: ORIGIN + w.path,
        image: imageUrl(p.imageId || w.imageId),
        price: w.price,
        community: w.communityAvg ? { avg: w.communityAvg, count: w.communityCount } : null,
        critics: p.critics,
        somm: p.somm,
        winemaker: p.winemaker,
        fetched_at: new Date().toISOString(),
      }
      if (!DRY) await sb('PATCH', `sip_tastings?id=eq.${row.id}`, { winecom })
      counts.details++
      await page.waitForTimeout(1200 + Math.random() * 1500)
    }
    if (need.length > DETAILS_PER_PASS) log(`details: ${need.length - DETAILS_PER_PASS} left for later passes`)

    state.seen = [...seen]
    state.lastOk = new Date().toISOString()
    writeState(state)
    log(`done: ${Object.entries(counts).map(([k, v]) => `${k} ${v}`).join(', ')}`)
  } finally {
    await ctx.close().catch(() => {})
  }
}

main().catch((e) => { log('FAILED:', e.message); process.exit(1) })
