#!/usr/bin/env node
/**
 * Sign the sync's own Chrome profile in to wine.com, once.
 *
 *   node winecom-login.mjs
 *
 * Opens real Google Chrome on wine.com's sign-in page using the profile the
 * sync uses (~/Library/Application Support/sip-winecom/chrome-profile). Sign in
 * with Apple there, check that MyWine shows your bottles, then close the
 * window. The session lives in the profile; every later sync reuses it. Run it
 * again if the sync log ever says "not signed in".
 *
 * Chrome locks a profile while it is open, so a sync that starts while this
 * window is up skips its pass. Close the window when you are done.
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium } from 'playwright'

const PROFILE = path.join(os.homedir(), 'Library/Application Support/sip-winecom/chrome-profile')
fs.mkdirSync(PROFILE, { recursive: true })

let ctx
try {
  ctx = await chromium.launchPersistentContext(PROFILE, {
    channel: 'chrome',
    headless: false,
    viewport: null,
    ignoreDefaultArgs: ['--enable-automation'],
    args: ['--disable-blink-features=AutomationControlled', '--no-first-run', '--no-default-browser-check'],
  })
} catch (e) {
  console.error('Could not open Chrome on the sync profile (a sync may be mid-run; wait a minute):', e.message.split('\n')[0])
  process.exit(1)
}
const page = ctx.pages()[0] || (await ctx.newPage())
await page.goto('https://www.wine.com/auth/signin?nextUrl=%2Factivity%2Fmywine', { waitUntil: 'domcontentloaded' }).catch(() => {})
console.log('Chrome is open on wine.com. Sign in with Apple, check MyWine shows your bottles, then close the window.')

// On macOS closing the last window leaves Chrome running and the profile
// locked, so finish when the last tab goes (same fix as Press site-login.mjs).
await new Promise((resolve) => {
  ctx.on('close', resolve)
  const check = () => { if (ctx.pages().length === 0) resolve() }
  const watch = (p) => p.on('close', () => setTimeout(check, 500))
  ctx.pages().forEach(watch)
  ctx.on('page', watch)
})
await ctx.close().catch(() => {})
console.log('Saved. The sync now reads wine.com as you.')
