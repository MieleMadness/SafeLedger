'use strict';

const path = require('path');

// Run the real renderer actions in Chromium. Only the native print dialog and
// data service are replaced so CI never sends anything to a printer.
async function checkRecoveryPrinting(root) {
  const assert = require('assert');
  const binder = require(root + '/recovery-binder');
  const ui = require(root + '/recovery-binder-ui');
  const emergency = require(root + '/emergency-package-ui');
  const profile = { name: 'Example', file: 'fixture.json', notes: '  Line one\nLine two  ' };
  const data = { groups: [{ name: 'Demo', records: [{ name: 'Example', publicAddress: 'Example address' }] }] };
  const jobs = [];
  const errors = [];
  let fail = false;
  const append = document.body.appendChild;
  const original = { alert: window.alert, confirm: window.confirm, api: window.safeLedgerApi };
  document.body.appendChild = function (child) {
    append.call(this, child);
    if (child.tagName === 'IFRAME') child.contentWindow.print = () => {
      if (fail) throw new Error('Simulated printing failure');
      const doc = child.contentDocument;
      jobs.push({ title: doc.title, text: doc.body.textContent, images: [...doc.images].filter(img => img.naturalWidth).length });
    };
    return child;
  };
  const result = options => ({ ok: true, binder: binder.buildBinder(profile, data, options) });
  window.alert = message => errors.push(message);
  window.safeLedgerApi = { getRecoveryBinder: async (_, options) => result(options) };
  try {
    for (const flow of [ui, emergency]) {
      await flow.show({ profile });
      const button = document.querySelector('.detail-action-print');
      const run = async () => {
        button.click();
        for (let i = 0; button.disabled && i < 100; i++) await new Promise(resolve => setTimeout(resolve, 10));
        assert(!button.disabled && !document.querySelector('iframe'));
      };
      const before = jobs.length;
      await run();
      assert.strictEqual(jobs.length, before + 1);
      assert(!jobs.at(-1).text.includes('Line one'));
      assert(jobs.at(-1).title.includes(flow === ui ? 'Recovery Binder' : 'Emergency Recovery Package'));
      for (const key of ['includeNotes', 'includePublicAddresses', 'includeQrCodes']) {
        document.querySelector('[data-option="' + key + '"]').checked = true;
      }
      window.confirm = () => false;
      await run();
      assert.strictEqual(jobs.length, before + 1);
      window.confirm = () => true;
      fail = true;
      await run();
      assert.strictEqual(errors.pop(), 'Simulated printing failure');
      fail = false;
      await run();
      assert.strictEqual(jobs.length, before + 2);
      assert(jobs.at(-1).text.includes(profile.notes));
      assert.strictEqual(jobs.at(-1).images, 1);
      button.remove();
      await ui.printBinder(result({}).binder, button);
      assert.strictEqual(jobs.length, before + 2);
    }
    assert.strictEqual(errors.length, 0);
    const profileUi = require(root + '/profile');
    const sample = {...profile, customFields: [{label: 'Private example', type: 'sensitive', value: 'Example value'}]};
    profileUi.showProfileDetail({profile: sample});
    const count = jobs.length;
    window.confirm = () => false;
    document.querySelector('.detail-action-print').click();
    assert.strictEqual(jobs.length, count);
    window.confirm = () => true;
    document.querySelector('.detail-action-print').click();
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.strictEqual(jobs.length, count + 1);
    assert(jobs.at(-1).text.includes('Example value'));
  } finally {
    document.body.appendChild = append;
    window.confirm = original.confirm;
    window.alert = original.alert;
    window.safeLedgerApi = original.api;
  }
}

function checkCustomFields(root) {
  const assert = require('assert');
  const { createEditor } = require(root + '/custom-fields-ui');
  const area = document.getElementById('detailArea');
  area.replaceChildren();
  const editor = createEditor(area, [{ label: 'Example', value: 'Demo' }]);
  const select = area.querySelector('select');
  const change = type => {
    select.value = type;
    select.dispatchEvent(new Event('change'));
  };
  for (const type of ['number', 'date']) {
    change(type);
    assert.strictEqual(select.value, 'text');
    assert.strictEqual(editor.getFields()[0].value, 'Demo');
  }
  change('multiline');
  area.querySelector('textarea').value = 'Example\nExample';
  change('text');
  assert.strictEqual(select.value, 'multiline');
  assert.strictEqual(editor.getFields()[0].value, 'Example\nExample');
  const label = area.querySelector('.custom-field-label-control input');
  label.value = '  ';
  assert.strictEqual(editor.validate(), false);
  label.value = 'Description';
  assert(editor.validate());
  for (const control of area.querySelectorAll('input,select,textarea')) assert(control.labels.length);
  for (const count of [48, 49, 50]) {
    area.replaceChildren();
    const fields = Array.from({length: count}, (_, i) => ({label: 'Field ' + i, value: 'Example'}));
    const full = createEditor(area, fields);
    for (const name of ['Network', 'Contract address']) full.lockFixedField({label: name, type: 'text'});
    assert.strictEqual(full.getFields().filter(field => field.value).length, count);
    const add = area.querySelector('.custom-field-add');
    assert(add.disabled);
    for (let i = 48; i < count; i++) area.querySelector('.custom-field-remove').click();
    assert.strictEqual(area.querySelectorAll('.asset-identity-field').length, 2);
    area.querySelector('.custom-field-remove').click();
    assert(!add.disabled);
  }
}

async function checkBackupOverview(root) {
  const assert = require('assert');
  const dashboard = require(root + '/dashboard-ui');
  const health = require(root + '/backup-health');
  const now = new Date().toISOString();
  const backupHealth = health.summarize({
    lastBackupAt: now, lastVerifiedBackupAt: now, lastVerifiedBackupCreatedAt: now,
    lastBackupVerificationMode: 'legacy-current-session'
  });
  const summary = require(root + '/dashboard-summary').summarize([], {backupHealth});
  let fallbackReads = 0;
  window.safeLedgerApi = {
    getRecoveryIntelligence: async () => ({ok: true, summary, backupHealth}),
    getDashboardSummary: async () => {
      fallbackReads++;
      return {ok: true, summary, backupHealth};
    }
  };
  await dashboard.show();
  assert.strictEqual(fallbackReads, 0);
  assert(document.getElementById('detailArea').textContent.includes('Legacy compatibility check only'));
  window.safeLedgerApi.getRecoveryIntelligence = async () => { throw new Error('Unavailable'); };
  await dashboard.show();
  assert.strictEqual(fallbackReads, 1);
  assert(document.getElementById('detailArea').textContent.includes('Legacy compatibility check only'));

  const {summarize} = require(root + '/dashboard-summary');
  const area = document.getElementById('detailArea');
  const readable = {vaultData: {groups: [{
    name: 'Disposable', recoveryFormat: 'Example', recoveryLocation: 'Example',
    recoveryInstructions: 'Example', lastRecoveryDrill: now,
    lastVerified: new Date(Date.parse(now) - 200 * 86400000).toISOString()
  }]}};
  const failed = {readError: true};
  for (const profiles of [[], [failed], [failed, readable]]) {
    dashboard.render(summarize(profiles), {}, {});
    assert(!area.querySelector('.dashboard-readiness-ring'));
    assert(!area.textContent.includes('Everything documented is currently ready'));
    assert(!area.textContent.includes('No supported validation errors'));
    const rows = area.querySelectorAll('.vault-maintenance-section .dashboard-list-row');
    for (const row of [rows[0], rows[1]]) {
      assert(row.textContent.includes(profiles.length ? 'Partial' : 'No Items'));
      assert(!row.querySelector('.is-ready'));
    }
    assert.strictEqual(area.querySelectorAll('.recovery-simulator-accordion').length, 1);
    assert(area.querySelector('.recovery-simulator-accordion').textContent.includes('SafeLedgerData'));
  }
  dashboard.render(summarize([readable]));
  assert(area.querySelector('.dashboard-readiness-ring'));
  assert(area.textContent.includes('Everything documented is currently ready'));
  assert(area.textContent.includes('after 180 days'));
  assert(area.textContent.includes('after 365 days'));
  assert(area.textContent.includes('1 Vault Item needs a verification review'));
  assert.strictEqual(area.querySelectorAll('.recovery-simulator-accordion').length, 5);
}

async function checkWorkspaceChanges(root) {
  const assert = require('assert');
  const find = selector => document.querySelector(selector);
  document.body.insertAdjacentHTML('beforeend', '<div class="content-middle"><div id="vaultArea"></div><div id="groupArea"></div>' +
    '<div id="recordArea"></div></div><div id="statusArea"></div><input id="recordSearch"><button id="recordSearchClear"></button>' +
    '<input id="profileSearch"><button id="profileSearchClear"></button><input id="groupSearch"><button id="groupSearchClear"></button>');
  const list = { vaults: [{name: 'A', file: 'zvault-0.json'}, {name: 'B', file: 'zvault-1.json'}] };
  const data = {file: list.vaults[0].file, groups: [{name: 'Demo', category: 'Other Wallet',
    records: [{name: 'Example', symbol: 'AAA'}]}]};
  const failure = {status: 'ERROR', statusMsg: 'Simulated failure'};
  const ok = {type: 'vault-read', status: 'SUCCESS', vaultData: data};
  const writes = [];
  let reply = failure;
  const write = async command => { writes.push(command); return reply; };
  window.safeLedgerApi = {
    onLockoutDestroy() {}, onSecuritySessionLocked() {}, onShowSettings() {},
    readVault: async () => failure, processGroup: write, processRecord: write,
    processVaultList: write, deleteVault: write
  };
  const renderer = require(root + '/renderer')._test;
  const dock = require(root + '/detail-actions');
  const detail = find('#detailArea');
  const renamed = {icon: 'fa-pencil', title: 'Change details'};
  dock.set([renamed, {icon: 'fa-save', title: 'Save profile'}], 'view');
  assert(detail.classList.contains('wallet-coin-view'));
  assert(find('#detailActionArea button').getAttribute('aria-label') === renamed.title);
  dock.set([renamed], 'edit');
  assert(detail.classList.contains('wallet-coin-edit'));
  dock.clear();
  assert(!detail.classList.contains('wallet-coin-detail') && !find('#detailActionArea button'));
  dock.set([{icon: 'fa-save', title: 'Save profile'}]);
  assert(!detail.classList.contains('wallet-coin-detail'));
  const state = require(root + '/renderer-state').state;
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  const target = {type: 'asset', profileFile: list.vaults[1].file, walletIndex: 0, recordIndex: 0};
  await renderer.handleResult({type: 'vaultlist-init', vaultList: list});
  assert.strictEqual(renderer.selectedProfile(), null);
  assert.strictEqual(find('#vaultArea').querySelectorAll('a').length, 2);
  window.safeLedgerApi.readVault = async () => ok;
  find('#vaultArea a').click();
  await tick();
  assert.strictEqual(renderer.selectedProfile().file, data.file);
  window.safeLedgerApi.readVault = async () => failure;
  await renderer.navigateGlobalResult(target);
  assert.strictEqual(state.vaultData, null);
  assert.strictEqual(renderer.selectedProfile(), null);
  assert(!find('#groupArea a') && !find('#recordArea a'));
  let finish;
  window.safeLedgerApi.readVault = () => new Promise(resolve => { finish = resolve; });
  const old = renderer.navigateGlobalResult(target);
  window.safeLedgerApi.readVault = async () => ok;
  find('#recordSearch').value = 'hidden';
  await renderer.navigateGlobalResult({type: 'profile', profileFile: data.file});
  finish({...ok, vaultData: {...data, file: target.profileFile}});
  await old;
  assert.strictEqual(state.vaultData.file, data.file);
  assert.strictEqual(state.vaultData.groupSelected, null);
  assert.strictEqual(find('#recordSearch').value, '');
  for (const area of ['groupArea', 'recordArea']) {
    const row = find('#' + area + ' a');
    row.focus();
    assert.strictEqual(document.activeElement, row);
    row.click();
    assert.strictEqual(document.activeElement, find('#' + area + ' a[aria-current]'));
  }
  renderer.setupSearchClear('recordSearch', 'recordSearchClear', 'asset');
  find('#recordSearch').value = 'absent';
  find('#recordSearch').dispatchEvent(new Event('input'));
  assert(!find('#recordArea a'));
  find('#recordSearchClear').click();
  assert(find('#recordArea a'));

  const snapshot = JSON.stringify([list, data]);
  const params = {saving: state.saving, onResult: renderer.handleResult, vaultData: data, vaultList: list};
  const checkFailure = async button => {
    const before = writes.length;
    button.click();
    button.click();
    await tick();
    assert.strictEqual(writes.length, before + 1);
    assert(button.isConnected && !button.disabled && !state.saving.state);
    assert(JSON.stringify([list, data]) === snapshot, 'Rejected write changed workspace');
  };
  const group = require(root + '/group');
  const record = require(root + '/record');
  const profile = require(root + '/profile');
  group.createGroup(params);
  find('#inputName').value = 'New item';
  await checkFailure(find('.detail-action-save'));
  assert.strictEqual(find('#inputName').value, 'New item');
  for (const show of [
    () => profile.showProfileDetail({...params, profile: list.vaults[0]}),
    () => group.showGroupDetail({...params, group: data.groups[0]}),
    () => record.showRecordDetail({...params, record: data.groups[0].records[0]})
  ]) {
    show();
    assert(detail.classList.contains('wallet-coin-view'));
    await checkFailure(find('.detail-action-pin'));
    find('#detailActionArea button[title^="Edit "]').click();
    assert(detail.classList.contains('wallet-coin-edit'));
    find('#inputName').value = 'Edited';
    await checkFailure(find('.detail-action-save'));
    show();
    find('.detail-action-delete').click();
    await checkFailure(find('.detail-action-delete'));
  }
  reply = {status: 'DELETED', type: 'record', vaultData: {...data, recordSelected: null,
    groups: [{...data.groups[0], records: []}]}};
  find('.detail-action-delete').focus();
  find('.detail-action-delete').click();
  await tick();
  assert.strictEqual(state.vaultData.groups[0].records.length, 0);
  assert(find('[title="Edit vault item"]'));
  assert.strictEqual(document.activeElement, find('#recordSearch'));

  const records = ['first-contract', 'second-contract'].map(value => ({
    name: 'Example', symbol: 'AAA', customFields: [
      {label: 'Network', type: 'text', value: 'Polygon'}, {label: 'Contract Address', type: 'text', value}
    ]
  }));
  const vaultData = {...data, groups: [{...data.groups[0], records}]};
  const matches = require(root + '/global-search').search([{profile: list.vaults[0], vaultData}], 'AAA');
  window.safeLedgerApi.readVault = async () => ({...ok, vaultData});
  await renderer.navigateGlobalResult(matches[1]);
  assert.strictEqual(state.vaultData.recordSelected, 1);
  assert(find('#detailArea').textContent.includes('second-contract'));
  renderer.setupSearchClear('profileSearch', 'profileSearchClear', 'profile');
  renderer.setupSearchClear('groupSearch', 'groupSearchClear', 'vault');
}

async function checkKeyboardColumns(win, source) {
  const browser = win.webContents;
  const run = code => browser.executeJavaScript(code);
  const input = browser.debugger;
  input.attach();
  try {
    for (const theme of ['light', 'colorful', 'dark']) {
      await run(`(async () => {
        document.documentElement.dataset.theme = document.documentElement.dataset.appearance = '${theme}';
        const renderer = require(${JSON.stringify(path.join(source, 'renderer'))})._test;
        const rows = ['Alpha', 'Zulu', 'Beta'].map((name, i) => ({name, pinned: i === 1}));
        const vaults = rows.map((row, i) => ({...row, file: 'zvault-' + i + '.json'}));
        const groups = rows.map(row => ({...row, category: 'Other Wallet', records: rows.map(r => ({...r, symbol: 'ABC'}))}));
        window.safeLedgerApi.readVault = async file => ({type: 'vault-read', status: 'SUCCESS', vaultData: {file: vaults[1].file, groups}});
        for (const id of ['profileSearch','groupSearch','recordSearch']) document.getElementById(id).value = '';
        await renderer.handleResult({type: 'vaultlist-init', vaultList:{vaults}});
      })()`);
      for (const [area, filter] of [['vaultArea','profileSearch'], ['groupArea','groupSearch'], ['recordArea','recordSearch']]) {
        const sorted = await run(`(() => {
          const rows = () => Array.from(document.querySelectorAll('#${area} a'));
          const names = rows().map(r => r.textContent);
          const field = document.getElementById('${filter}');
          field.value = 'Zulu';
          field.dispatchEvent(new Event('input'));
          if (rows().length !== 1) return false;
          rows()[0].focus();
          return names.length === 3 && ['Zulu','Alpha','Beta'].every((n,i) => names[i].includes(n));
        })()`);
        if (!sorted) throw new Error('Unexpected pinned order or filter in ' + area);
        const enter = {key:'Enter', code:'Enter', windowsVirtualKeyCode:13};
        await input.sendCommand('Input.dispatchKeyEvent', {...enter, type:'keyDown', text:'\r'});
        await input.sendCommand('Input.dispatchKeyEvent', {...enter, type:'keyUp'});
        const focused = await run(`(() => {
          const row = document.querySelector('#${area} a[aria-current]');
          return !!row && document.activeElement === row && getComputedStyle(row).outlineStyle !== 'none';
        })()`);
        if (!focused) throw new Error('Missing selection or keyboard focus in ' + area + ' for ' + theme);
      }
      const deleted = await run(`(() => {
        const renderer = require(${JSON.stringify(path.join(source, 'renderer'))})._test;
        const state = require(${JSON.stringify(path.join(source, 'renderer-state'))}).state;
        for (const [area, type, filter] of [['recordArea','record','recordSearch'], ['groupArea','group-delete','groupSearch'], ['vaultArea','vault-delete','profileSearch']]) {
          const field = document.getElementById(filter);
          if (type !== 'group-delete') {
            field.value = '';
            field.dispatchEvent(new Event('input'));
          }
          document.querySelector('.detail-action-delete').focus();
          const result = {status: 'DELETED', type};
          if (type === 'vault-delete') result.vaultList = {vaults: state.vaultList.vaults.filter(v => !v.pinned)};
          else {
            result.vaultData = structuredClone(state.vaultData);
            const data = result.vaultData;
            if (type === 'record') {
              const group = data.groups[data.groupSelected];
              group.records = group.records.filter(r => !r.pinned);
              data.recordSelected = null;
            } else data.groups = data.groups.filter(g => !g.pinned);
          }
          renderer.handleResult(result);
          const next = type === 'group-delete' ? field : document.querySelector('#' + area + ' a');
          if (!next || next !== document.activeElement || (next !== field && !next.textContent.includes('Alpha'))) return area;
        }
        return '';
      })()`);
      if (deleted) throw new Error('Unexpected focus after deletion in ' + deleted);
      console.log('PASS Chromium keyboard navigation, sorting, filtering and deletion in ' + theme);
    }
  } finally { input.detach(); }
}

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const args = [__filename, '--disable-gpu'];
  if (process.argv.includes('--packaged-win')) args.push('--packaged-win');
  const result = require('child_process').spawnSync(require('electron'), args, {
    env, stdio: 'inherit', timeout: 30000, windowsHide: true
  });
  if (result.error) console.error(result.error.message);
  process.exit(result.status == null ? 1 : result.status);
} else {
  const { app, BrowserWindow } = require('electron');
  app.whenReady().then(async () => {
    const win = new BrowserWindow({width: 1100, height: 760, show: false,
      webPreferences: {nodeIntegration: true, contextIsolation: false}});
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    try {
      const packaged = process.argv.includes('--packaged-win');
      const source = path.resolve(__dirname, packaged ? '../dist/win-unpacked/resources/app.asar/src/main' : '../src/main');
      if (packaged) console.log('Checking renderer modules from the Windows app.asar.');
      await win.loadFile(path.join(__dirname, 'global-search-fixture.html'));
      if (!packaged) {
        const {waitForRenderer} = require('../src/main/gui-smoke-layout');
        await require('assert').rejects(waitForRenderer(win.webContents, 50), /did not report ready/);
        await win.webContents.executeJavaScript(`void setTimeout(() => {
          document.documentElement.dataset.safeLedgerRendererReady = 'true';
        }, 750)`);
        await waitForRenderer(win.webContents, 5000);
        console.log('PASS Chromium startup probe handles missing and delayed readiness.');
      }
      console.log(await win.webContents.executeJavaScript(`(async () => {
        const assert = require('assert');
        const root = ${JSON.stringify(source)};
        const activity = require(root + '/activity-history-ui');
        const dashboard = require(root + '/dashboard-ui');
        const binder = require(root + '/recovery-binder-ui');
        document.body.innerHTML = '<div id="detailArea"></div><div id="detailActionArea"></div>';
        const area = document.getElementById('detailArea');
        const dock = document.getElementById('detailActionArea');
        const entries = [{timestamp: new Date().toISOString(), event: 'wallet-updated'}];
        for (const [module, method, response, options] of [
          [activity, 'getActivityHistory', {ok: true, entries}, undefined],
          [dashboard, 'getDashboardSummary', {ok: true, summary: {}}, undefined],
          [binder, 'getRecoveryBinder', {ok: true, binder: {walletCount: 0, assetCount: 0}}, {profile: {file: 'fixture.json', name: 'Disposable'}}]
        ]) {
          for (const outcome of ['resolve', 'reject']) {
            let finish;
            window.safeLedgerApi = {[method]: () => new Promise((resolve, reject) => { finish = outcome === 'resolve' ? () => resolve(response) : () => reject(new Error('Late failure')); })};
            const pending = module.show(options);
            area.innerHTML = '<h1>Login or another view</h1>';
            dock.innerHTML = '<button>Current actions</button>';
            finish(); await pending;
            assert.strictEqual(area.textContent, 'Login or another view', method + ' must not overwrite another view on ' + outcome);
            assert.strictEqual(dock.textContent, 'Current actions', method + ' must not replace another view actions');
          }
        }
        let first, second;
        window.safeLedgerApi = {getActivityHistory: () => new Promise(resolve => { if (!first) first = resolve; else second = resolve; })};
        const older = activity.show(); const newer = activity.show();
        second({ok: true, entries}); await newer;
        first({ok: true, entries: []}); await older;
        assert(area.textContent.includes('Wallet updated'), 'older history request must not replace latest response');
        const buttons = [...area.querySelectorAll('.activity-filter')];
        assert.strictEqual(buttons[0].getAttribute('aria-pressed'), 'true');
        buttons.find(button => button.dataset.filter === 'security').click();
        assert.strictEqual(buttons.filter(button => button.getAttribute('aria-pressed') === 'true').length, 1);
        assert.strictEqual(buttons.find(button => button.dataset.filter === 'security').getAttribute('aria-pressed'), 'true');
        assert(area.textContent.includes('No security activity'));
        return 'PASS Chromium detail views: delayed success/failure cannot replace navigation or lock screens; latest history wins; filters expose their state.';
      })()`));
      for (const check of [checkRecoveryPrinting, checkCustomFields, checkBackupOverview, checkWorkspaceChanges]) {
        const root = JSON.stringify(source);
        await win.webContents.executeJavaScript(`(${check})(${root})`);
        console.log('PASS Chromium ' + check.name);
      }
      await checkKeyboardColumns(win, source);
      // Use Chromium's actual print layout with a large fictional binder.
      // Keep PDF bytes in memory and leave the interaction fixture intact.
      const preview = new BrowserWindow({show: false, webPreferences: {nodeIntegration: true, contextIsolation: false}});
      try {
        await preview.loadFile(path.join(__dirname, 'global-search-fixture.html'));
        await preview.webContents.executeJavaScript(`(async () => {
          const root = ${JSON.stringify(source)};
          document.body.replaceChildren();
          document.querySelector('link').remove();
          const instructions = '  First line\\n' + 'A'.repeat(1900) + '\\nLast line  ';
          const groups = Array.from({length: 8}, (_, index) => ({
            name: 'Sample ' + index, recoveryInstructions: instructions,
            records: [{name: 'Asset', manualBalance: ' ', balanceUpdated: 'obsolete'}]
          }));
          const binder = require(root + '/recovery-binder').buildBinder({}, {groups}, {includeBalances: true});
          await require(root + '/recovery-binder-ui').renderBinder(document, binder);
          const values = [...document.querySelectorAll('td')].filter(cell => cell.textContent === instructions);
          if (values.length !== 8 || values.some(cell => getComputedStyle(cell).whiteSpace !== 'pre-wrap'
              || cell.scrollWidth > cell.clientWidth + 1) || document.body.textContent.includes('obsolete')) {
            throw new Error('Recovery print content or wrapping failed');
          }
        })()`);
        const pdf = await preview.webContents.printToPDF({pageSize: 'A4'});
        const pages = (pdf.toString('latin1').match(/\/Type\s*\/Page\b/g) || []).length;
        if (pages < 2 || pages > 12) throw new Error('Unexpected recovery binder page count: ' + pages);
        console.log('PASS Chromium recovery binder pagination on ' + pages + ' A4 pages.');
      } finally { preview.destroy(); }
      if (process.env.SAFELEDGER_UI_CAPTURE_DIR) {
        const fs = require('fs');
        fs.mkdirSync(process.env.SAFELEDGER_UI_CAPTURE_DIR, {recursive: true});
        win.webContents.debugger.attach('1.3');
        await win.webContents.debugger.sendCommand('DOM.enable');
        await win.webContents.debugger.sendCommand('CSS.enable');
        for (const width of [1100, 640]) {
          win.setContentSize(width, 760);
          for (const theme of ['light', 'dark', 'colorful']) {
            const geometry = await win.webContents.executeJavaScript(`(() => {
              document.documentElement.style.setProperty('transition', 'none', 'important');
              document.body.style.setProperty('transition', 'none', 'important');
              document.documentElement.dataset.theme = ${JSON.stringify(theme)};
              document.documentElement.dataset.appearance = ${JSON.stringify(theme)};
              document.body.style.background = 'var(--sl-bg)';
              const area = document.getElementById('detailArea');
              area.style.cssText = 'width:min(540px,calc(100% - 32px));margin:16px auto;';
              require(${JSON.stringify(path.join(source, 'activity-history-ui'))}).render([
                {timestamp: new Date().toISOString(), event: 'wallet-updated'},
                {timestamp: new Date().toISOString(), event: 'recovery-drill-completed'}
              ]);
              const filter = area.querySelector('.activity-filter');
              filter.focus();
              return {scroll: area.scrollWidth, width: area.clientWidth};
            })()`);
            // Hidden fixtures do not own OS focus. Force keyboard pseudo-states
            // through Chromium to inspect the production cascade deterministically.
            const {root} = await win.webContents.debugger.sendCommand('DOM.getDocument');
            const {nodeId} = await win.webContents.debugger.sendCommand('DOM.querySelector', {nodeId: root.nodeId, selector: '.activity-filter'});
            await win.webContents.debugger.sendCommand('CSS.forcePseudoState', {nodeId, forcedPseudoClasses: ['focus', 'focus-visible']});
            await new Promise(resolve => setTimeout(resolve, 100));
            fs.writeFileSync(path.join(process.env.SAFELEDGER_UI_CAPTURE_DIR, `activity-${theme}-${width}.png`), (await win.webContents.capturePage()).toPNG());
            const outline = await win.webContents.executeJavaScript(`getComputedStyle(document.querySelector('.activity-filter')).outlineStyle`);
            if (geometry.scroll > geometry.width + 1 || outline === 'none') throw new Error('Activity overflow or missing keyboard focus indicator: ' + JSON.stringify({...geometry, outline}));
          }
        }
        console.log('PASS activity geometry and focus outline at two widths in all three themes.');
      }
      app.exit(0);
    } catch (err) { console.error(err.stack); app.exit(1); }
  });
}
