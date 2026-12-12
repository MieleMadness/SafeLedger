'use strict';

// Isolated Chromium fixture: exercises the real search module without opening
// an encrypted vault or connecting to the production main-process API.
const path = require('path');
if (!process.versions.electron) {
  const { spawnSync } = require('child_process');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const result = spawnSync(require('electron'), [__filename, '--disable-gpu'], {
    env, stdio: 'inherit', timeout: 30000, windowsHide: true
  });
  if (result.error) console.error(result.error.message);
  process.exit(result.status == null ? 1 : result.status);
} else {
  const { app, BrowserWindow } = require('electron');
  app.whenReady().then(async () => {
    const win = new BrowserWindow({ width: 1100, height: 760, show: false,
      webPreferences: { nodeIntegration: true, contextIsolation: false } });
    try {
      await win.loadFile(path.join(__dirname, 'global-search-fixture.html'));
      for (const width of [1100, 640]) {
        win.setContentSize(width, 760);
        const result = await win.webContents.executeJavaScript(`(async () => {
          const assert = require('assert');
          const ui = require(${JSON.stringify(path.join(__dirname, '../src/main/global-search-ui.js'))});
          const search = require(${JSON.stringify(path.join(__dirname, '../src/main/global-search.js'))});
          document.body.innerHTML = '<button id="opener">Open search</button>';
          const opener = document.getElementById('opener');
          opener.focus();
          window.selected = null;
          ui.configure({ isUnlocked: () => true, onSelect: result => { window.selected = result; } });
          const pending = [];
          window.safeLedgerApi = { globalSearch: query => new Promise(resolve => pending.push({query, resolve})) };
          const until = async predicate => {
            const start = performance.now();
            while (!predicate()) {
              if (performance.now() - start > 3000) throw new Error('Timed out waiting for ' + predicate);
              await new Promise(resolve => setTimeout(resolve, 10));
            }
          };
          const input = () => document.querySelector('.global-search-input');
          const enter = value => { input().value = value; input().dispatchEvent(new Event('input')); };
          ui.open();
          assert.strictEqual(getComputedStyle(document.querySelector('.global-search-overlay')).position, 'fixed', 'production CSS must load');
          assert.strictEqual(document.activeElement, input());
          assert(input().getAttribute('aria-label'));
          const close = document.querySelector('.global-search-close');
          input().dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true}));
          assert.strictEqual(document.activeElement, close, 'Tab wraps to close when no results');
          close.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', shiftKey: true, bubbles: true, cancelable: true}));
          assert.strictEqual(document.activeElement, input(), 'Shift+Tab wraps back');
          enter('old');
          await until(() => pending.length === 1);
          assert.strictEqual(pending.length, 1);
          enter('new');
          pending[0].resolve({ok: true, results: [{type: 'profile', title: 'Stale result'}]});
          await Promise.resolve();
          assert(!document.querySelector('.global-search-result'), 'old reply must not render during debounce');
          await until(() => pending.length === 2);
          pending[1].resolve({ok: true, results: [{type: 'profile', title: 'Current result', subtitle: 'Profile'}]});
          await until(() => document.querySelector('.global-search-result'));
          assert(document.querySelector('.global-search-result').textContent.includes('Current result'));
          assert.strictEqual(document.querySelector('.global-search-results').getAttribute('aria-live'), 'polite');
          close.click();
          assert.strictEqual(document.activeElement, opener, 'close restores invoking focus');
          ui.open();
          // Keep the pending debounce under test control until close cancels it.
          const timers = new Set();
          const originalTimeout = window.setTimeout;
          const originalClear = window.clearTimeout;
          try {
            window.setTimeout = callback => { timers.add(callback); return callback; };
            window.clearTimeout = callback => timers.delete(callback);
            enter('cancel');
            assert.strictEqual(timers.size, 1);
            ui.close();
            assert.strictEqual(timers.size, 0, 'close must cancel the queued search');
          } finally {
            window.setTimeout = originalTimeout;
            window.clearTimeout = originalClear;
          }
          ui.open();
          enter('x'.repeat(121));
          await until(() => document.querySelector('.global-search-error'));
          assert(document.querySelector('.global-search-error').textContent.includes('120'));
          assert.strictEqual(pending.length, 2, 'closed dialogs and oversized queries must not run searches');
          enter('TKN');
          await until(() => pending.length === 3);
          pending[2].resolve({ok: true, results: [], profileReadErrors: 1});
          await until(() => document.querySelector('.global-search-retry'));
          assert(document.querySelector('.global-search-empty').textContent.includes('readable Profiles'));
          document.querySelector('.global-search-retry').click();
          assert.strictEqual(document.activeElement, input());
          await until(() => pending.length === 4);
          assert.strictEqual(pending[3].query, 'TKN');
          const records = ['contract-alpha', 'contract-beta'].map(value => ({
            name: 'Token', symbol: 'TKN', customFields: [
              { label: 'Network', type: 'text', value: 'Polygon' },
              { label: 'Contract Address', type: 'text', value }
            ]
          }));
          const entries = [{ profile: {file: 'test.json', name: 'Test'}, vaultData: {groups: [{name: 'Demo', records}]}}];
          const page = search.searchPage(entries, 'TKN', 1);
          pending[3].resolve({ok: true, ...page});
          await until(() => document.querySelector('.global-search-notice'));
          assert(document.querySelector('.global-search-notice').textContent.includes('Refine'));
          enter('TKN');
          await until(() => pending.length === 5);
          const full = search.searchPage(entries, 'TKN');
          const assets = full.results;
          assert(!JSON.stringify(assets).includes('contract-'));
          assert.notStrictEqual(assets[0].subtitle, assets[1].subtitle);
          pending[4].resolve({ok: true, ...full});
          await until(() => document.querySelectorAll('.global-search-result').length === 2);
          const rows = document.querySelectorAll('.global-search-result');
          assert.strictEqual(rows.length, 2);
          for (const [index, row] of rows.entries()) {
            const meta = row.querySelector('.global-search-result-meta');
            assert.strictEqual(meta.innerText, assets[index].subtitle);
            assert(meta.clientWidth > 0 && meta.scrollWidth <= meta.clientWidth);
          }
          const reopenedClose = document.querySelector('.global-search-close');
          reopenedClose.focus();
          reopenedClose.dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', shiftKey: true, bubbles: true, cancelable: true}));
          assert.strictEqual(document.activeElement, rows[1]);
          rows[1].dispatchEvent(new KeyboardEvent('keydown', {key: 'Tab', bubbles: true, cancelable: true}));
          assert.strictEqual(document.activeElement, reopenedClose);
          rows[1].focus();
          return innerWidth;
        })().catch(error => ({error: error.stack}))`);
        if (result.error) throw new Error(result.error);
        // Hidden windows cannot receive OS focus. Dispatch Enter through Chromium
        // so the focused button receives its native keyboard activation.
        const input = win.webContents.debugger;
        input.attach();
        try {
          const key = {key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13};
          await input.sendCommand('Input.dispatchKeyEvent', {...key, type: 'keyDown', text: '\r'});
          await input.sendCommand('Input.dispatchKeyEvent', {...key, type: 'keyUp'});
        } finally {
          input.detach();
        }
        const selection = await win.webContents.executeJavaScript('({ index: window.selected?.recordIndex, focus: document.activeElement.id })');
        require('assert').deepStrictEqual(selection, { index: 1, focus: 'opener' });
        console.log('PASS Chromium search at width ' + result + ': partial results, query limits, duplicate selection, focus and stale replies.');
      }
      if (process.env.SAFELEDGER_UI_CAPTURE_DIR) {
        const fs = require('fs');
        fs.mkdirSync(process.env.SAFELEDGER_UI_CAPTURE_DIR, { recursive: true });
        for (const width of [1100, 640]) {
          win.setContentSize(width, 760);
          for (const theme of ['light', 'dark', 'colorful']) {
            await win.webContents.executeJavaScript(`(() => {
              document.documentElement.dataset.theme = ${JSON.stringify(theme)};
              document.documentElement.dataset.appearance = ${JSON.stringify(theme)};
              const ui = require(${JSON.stringify(path.join(__dirname, '../src/main/global-search-ui.js'))});
              ui.close(); ui.open();
              ui._test.renderResults(document.querySelector('.global-search-results'), [{
                type: 'profile', title: 'Family recovery profile — ' + 'Long name '.repeat(18),
                subtitle: 'Disposable demonstration record', pinned: true
              }], 'family');
            })()`);
            await new Promise(resolve => setTimeout(resolve, 100));
            const bounds = await win.webContents.executeJavaScript(`(() => {
              const box = document.querySelector('.global-search-panel').getBoundingClientRect();
              return { left: box.left, right: box.right, bottom: box.bottom, width: innerWidth, height: innerHeight };
            })()`);
            if (bounds.left < 0 || bounds.right > bounds.width || bounds.bottom > bounds.height) throw new Error('Search panel overflows viewport');
            fs.writeFileSync(path.join(process.env.SAFELEDGER_UI_CAPTURE_DIR, `search-${theme}-${width}.png`), (await win.webContents.capturePage()).toPNG());
          }
        }
        console.log('PASS search panel fits both viewport widths across three appearances.');
      }
      app.exit(0);
    } catch (err) { console.error(err.stack); app.exit(1); }
  });
}
