'use strict';

const assert = require('assert');
const globalSearch = require('../src/main/global-search');

const secrets = {
  password: 'PASSWORD-SECRET-XYZ',
  pin: 'PIN-884422',
  seed: 'SEED WORDS MUST NEVER BE SEARCHED',
  note: 'PRIVATE NOTE VALUE 12345',
  recoveryLocation: 'HIDDEN SAFE LOCATION',
  recoveryInstructions: 'CONFIDENTIAL RECOVERY INSTRUCTIONS',
  balance: '999999.123456',
  privateKey: 'PRIVATE-KEY-SEARCH-BLOCKED',
  customSecret: 'CUSTOM-SENSITIVE-SEARCH-BLOCKED'
};

const entries = [{
  profile: { name: 'Family Crypto', file: 'zvault-7.json', pinned: true },
  vaultData: {
    groups: [{
      name: 'Ledger Nano X',
      category: 'Hardware Wallet',
      manufacturer: 'Ledger',
      model: 'Nano X',
      recoveryFormat: 'BIP39',
      tags: 'cold storage, bitcoin',
      pinned: true,
      password: secrets.password,
      pin: secrets.pin,
      seedPhrase: secrets.seed,
      notes: secrets.note,
      recoveryLocation: secrets.recoveryLocation,
      recoveryInstructions: secrets.recoveryInstructions,
      customFields: [
        { label: 'Public nickname', type: 'text', value: 'Blue device' },
        { label: 'Hidden code', type: 'sensitive', value: secrets.customSecret }
      ],
      records: [{
        name: 'Bitcoin',
        symbol: 'BTC',
        publicAddress: 'bc1q-public-address',
        tags: 'long term',
        manualBalance: secrets.balance,
        privateAddress: secrets.privateKey,
        notes: secrets.note,
        pinned: true,
        customFields: [
          { label: 'Tax lot label', type: 'text', value: '2026 reserve' },
          { label: 'Secret memo', type: 'sensitive', value: secrets.customSecret }
        ]
      }]
    }]
  }
}];

const index = globalSearch.buildIndex(entries);
const fieldPair = level => [
  {label: 'Department', type: 'text', value: level + '-sample'},
  {label: 'Code', type: 'sensitive', value: level + '-hidden'}
];
const levels = [{ profile: {name: 'Test', file: 'example.json', customFields: fieldPair('profile')},
  vaultData: {groups: [{customFields: fieldPair('wallet'), records: [{ customFields: fieldPair('asset') }]}]} }];
for (const level of ['profile', 'wallet', 'asset']) {
  const matches = globalSearch.search(levels, level + '-sample');
  assert.deepStrictEqual(matches.map(item => item.type), [level]);
  assert(!JSON.stringify(matches).includes('-sample'));
  assert.deepStrictEqual(globalSearch.search(levels, level + '-hidden'), []);
}
assert.strictEqual(index.length, 3);
const serializedIndex = JSON.stringify(index);
for (const value of Object.values(secrets)) {
  assert(!serializedIndex.includes(value), `secret leaked into global index: ${value}`);
  assert.deepStrictEqual(globalSearch.search(entries, value), []);
}

assert.strictEqual(globalSearch.search(entries, 'family')[0].type, 'profile');
assert.strictEqual(globalSearch.search(entries, 'ledger')[0].type, 'wallet');
assert.strictEqual(globalSearch.search(entries, 'nano x')[0].type, 'wallet');
assert.strictEqual(globalSearch.search(entries, 'bitcoin')[0].pinned, true);
assert.strictEqual(globalSearch.search(entries, 'btc')[0].type, 'asset');
assert.strictEqual(globalSearch.search(entries, 'bc1q-public-address')[0].type, 'asset');
assert.strictEqual(globalSearch.search(entries, 'blue device')[0].type, 'wallet');
assert.strictEqual(globalSearch.search(entries, '2026 reserve')[0].type, 'asset');
assert.deepStrictEqual(globalSearch.search(entries, 'x'), []);

const multichain = [{
  profile: { name: 'Test', file: 'test.json' },
  vaultData: { groups: [{ name: 'Demo', records: [
    { name: 'Token', symbol: 'TKN', customFields: [{ label: ' Network ', type: 'text', value: ' Ethereum ' }] },
    { name: 'Token', symbol: 'TKN', customFields: [{ label: 'network', type: 'text', value: 'Polygon' }] },
    { name: 'Token', symbol: 'TKN', customFields: [{ label: 'Network', type: 'sensitive', value: secrets.customSecret }] },
    { name: 'Token', symbol: 'TKN' }
  ] }] }
}];
const matches = globalSearch.search(multichain, 'TKN');
assert.deepStrictEqual(matches.map(item => [item.recordIndex, item.subtitle]), [
  [0, 'TKN · Ethereum · Demo · Test'],
  [1, 'TKN · Polygon · Demo · Test'],
  [2, 'Asset 1 of 2 · TKN · Demo · Test'],
  [3, 'Asset 2 of 2 · TKN · Demo · Test']
]);
assert.strictEqual(globalSearch.search(multichain, 'polygon')[0].recordIndex, 1);
assert.deepStrictEqual(globalSearch.search(multichain, secrets.customSecret), []);

const unavailable = { profile: {name: 'Unavailable', file: 'unavailable.json'}, readError: true };
for (const length of [49, 50, 51]) {
  const records = Array.from({length}, (_, i) => ({name: 'Match ' + i, symbol: 'EX'}));
  const page = globalSearch.searchPage([unavailable, ...entries, {
    profile: {file: 'available.json'}, vaultData: {groups: [{records}]}
  }], 'match ');
  assert.strictEqual(page.results.length, Math.min(50, length));
  assert.strictEqual(page.hasMore, length > 50);
  assert.strictEqual(page.profileReadErrors, 1);
}
assert.deepStrictEqual(globalSearch.searchPage([...entries, unavailable], 'Unavailable'),
  { results: [], hasMore: false, profileReadErrors: 1 });
assert.doesNotThrow(() => globalSearch.searchPage(entries, 'x'.repeat(120)));
assert.throws(() => globalSearch.searchPage(entries, 'x'.repeat(121)), /120 characters/);

for (const result of globalSearch.search(entries, 'ledger')) {
  assert(!Object.prototype.hasOwnProperty.call(result, 'searchText'));
  assert(!Object.prototype.hasOwnProperty.call(result, 'vaultData'));
}

console.log('PASS global search indexes only approved non-secret fields and returns sanitized navigation targets.');
