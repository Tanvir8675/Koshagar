const { test } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('../qa_output/node_modules/@playwright/test');
const fs = require('node:fs');
const path = require('node:path');
const base = process.env.KOSH_TEST_URL || 'http://localhost:3100';
const bootstrap = fs.readFileSync(path.join(__dirname, '..', process.env.KOSH_TEST_ARTIFACT || 'frontend', 'app.js'), 'utf8');
const launch = () => chromium.launch({ headless: true, executablePath: process.env.KOSH_TEST_BROWSER || undefined });

test('anonymous startup displays login instead of a blank page', { timeout: 30000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => new URL(route.request().url()).origin === base ? route.continue() : route.abort());
    await page.goto(base);
    await page.waitForFunction(() => window.__appBooted === true);
    assert.equal(await page.locator('#loginPage').isVisible(), true);
    assert.equal(await page.locator('#bootStatus').isVisible(), false);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); }
});

test('slow startup loads records once and background totals do not block the dashboard', { timeout: 40000 }, async () => {
  const browser = await launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', err => errors.push(err.message));
    await page.route('**/*', async route => {
      const url = new URL(route.request().url());
      if(url.origin !== base) return route.abort();
      if(url.pathname !== '/app.js') return route.continue();
      // Replace only external boundaries in this fresh browser context. The
      // real bootstrap, loadData, reconciliation, calculations and UI execute.
      const fixture = `
        KoshAuth.restore = () => ({ access_token: 'synthetic-test-session' });
        KoshAuth.refreshIfNeeded = async session => session;
        KoshAuth.sessionFromUrl = () => null;
        KoshApi.rpc = async () => { await new Promise(r => setTimeout(r, 15000)); return []; };
        KoshApi.selectAll = async () => [];
        loadFromServer = async () => {
          window.__testLoadCount = (window.__testLoadCount || 0) + 1;
          await new Promise(r => setTimeout(r, 8500));
          window.ACTIVE_SHOP_ID = 'synthetic-shop';
          data = { products: [], transactions: [], credits: [], supplierCredits: [], payments: [], supplierPayments: [], loanPayments: [], openingCashByDate: {}, units: [...DEFAULT_UNITS] };
          return true;
        };
      `;
      return route.fulfill({ contentType: 'application/javascript', body: fixture + bootstrap });
    });
    await page.goto(base);
    await page.waitForFunction(() => window.__appLoadingData === true);
    assert.equal(await page.locator('#bootStatus').isVisible(), true);
    await page.waitForFunction(() => window.__appBooted === true, null, { timeout: 20000 });
    assert.equal(await page.evaluate(() => window.__testLoadCount), 1);
    assert.equal(await page.locator('#page-dashboard').isVisible(), true);
    assert.equal(await page.locator('#loginPage').isVisible(), false);
    assert.deepEqual(errors, []);
    assert.equal(await page.locator('#loginError').textContent(), '');
  } finally { await browser.close(); }
});
