'use strict';

const customFields = require('./custom-fields');

const MAX_RESULTS = 50;
const MIN_QUERY_LENGTH = 2;
const MAX_QUERY_LENGTH = 120;

function text(value) {
  return String(value == null ? '' : value).trim();
}

function normalize(value) {
  return text(value).toLowerCase();
}

function buildIndex(entries = []) {
  const index = [];
  const assetLabels = new Map();
  for (const entry of entries) {
    if (entry && entry.readError) continue;
    const profile = entry && entry.profile || {};
    const vaultData = entry && entry.vaultData || {};
    const profileName = text(profile.name) || 'Profile';
    const profileFile = text(profile.file);
    if (!profileFile) continue;

    index.push({
      type: 'profile',
      title: profileName,
      subtitle: 'Profile',
      profileName,
      profileFile,
      pinned: profile.pinned === true,
      searchText: [profileName, ...customFields.searchableValues(profile.customFields)].map(normalize).filter(Boolean).join(' ')
    });

    const groups = Array.isArray(vaultData.groups) ? vaultData.groups : [];
    groups.forEach((wallet, walletIndex) => {
      const walletName = text(wallet && wallet.name) || 'Wallet';
      const category = text(wallet && wallet.category);
      const walletSearch = [
        profileName,
        walletName,
        category,
        wallet && wallet.manufacturer,
        wallet && wallet.model,
        wallet && wallet.recoveryFormat,
        wallet && wallet.tags,
        ...customFields.searchableValues(wallet && wallet.customFields)
      ];
      index.push({
        type: 'wallet',
        title: walletName,
        subtitle: [profileName, category].filter(Boolean).join(' · '),
        profileName,
        profileFile,
        walletIndex,
        pinned: wallet && wallet.pinned === true,
        searchText: walletSearch.map(normalize).filter(Boolean).join(' ')
      });

      const records = Array.isArray(wallet && wallet.records) ? wallet.records : [];
      records.forEach((asset, recordIndex) => {
        const assetName = text(asset && asset.name) || 'Asset';
        const symbol = text(asset && asset.symbol).toUpperCase();
        // Only the standard text field belongs in the visible result label.
        const network = customFields.normalize(asset && asset.customFields)
          .find(field => normalize(field.label) === 'network');
        const networkName = network && network.type === 'text' ? text(network.value) : '';
        const assetSearch = [
          profileName,
          walletName,
          assetName,
          symbol,
          asset && asset.publicAddress,
          asset && asset.tags,
          ...customFields.searchableValues(asset && asset.customFields)
        ];
        const item = {
          type: 'asset',
          title: assetName,
          subtitle: [symbol, networkName, walletName, profileName].filter(Boolean).join(' · '),
          profileName,
          profileFile,
          walletIndex,
          recordIndex,
          pinned: asset && asset.pinned === true,
          searchText: assetSearch.map(normalize).filter(Boolean).join(' ')
        };
        index.push(item);
        const label = JSON.stringify([normalize(item.title), normalize(item.subtitle)]);
        if (!assetLabels.has(label)) assetLabels.set(label, []);
        assetLabels.get(label).push(item);
      });
    });
  }
  // Assign ordinals in inventory order, before filtering or pinned sorting.
  for (const matches of assetLabels.values()) {
    if (matches.length < 2) continue;
    matches.forEach((item, i) => {
      item.subtitle = `Asset ${i + 1} of ${matches.length} · ${item.subtitle}`;
    });
  }
  return index;
}

function resultView(item) {
  const result = {
    type: item.type,
    title: item.title,
    subtitle: item.subtitle,
    profileName: item.profileName,
    profileFile: item.profileFile,
    pinned: item.pinned === true
  };
  if (Number.isInteger(item.walletIndex)) result.walletIndex = item.walletIndex;
  if (Number.isInteger(item.recordIndex)) result.recordIndex = item.recordIndex;
  return result;
}

function searchPage(entries = [], query, limit = MAX_RESULTS) {
  const term = text(query);
  if (term.length > MAX_QUERY_LENGTH) throw new RangeError(`Use at most ${MAX_QUERY_LENGTH} characters for Global Search.`);
  const profileReadErrors = entries.filter(entry => entry && entry.readError).length;
  if (term.length < MIN_QUERY_LENGTH) return { results: [], hasMore: false, profileReadErrors };
  const needle = normalize(term);
  const safeLimit = Math.max(1, Math.min(MAX_RESULTS, Number.parseInt(limit, 10) || MAX_RESULTS));
  const matches = buildIndex(entries)
    .filter((item) => item.searchText.includes(needle))
    .sort((a, b) => {
      if (a.pinned !== b.pinned) return a.pinned ? -1 : 1;
      const aStarts = normalize(a.title).startsWith(needle);
      const bStarts = normalize(b.title).startsWith(needle);
      if (aStarts !== bStarts) return aStarts ? -1 : 1;
      const typeOrder = { profile: 0, wallet: 1, asset: 2 };
      if (typeOrder[a.type] !== typeOrder[b.type]) return typeOrder[a.type] - typeOrder[b.type];
      return normalize(a.title).localeCompare(normalize(b.title));
    });
  return { results: matches.slice(0, safeLimit).map(resultView), hasMore: matches.length > safeLimit, profileReadErrors };
}

function search(entries, query, limit) {
  return searchPage(entries, query, limit).results;
}

module.exports = {
  MAX_RESULTS,
  MIN_QUERY_LENGTH,
  MAX_QUERY_LENGTH,
  buildIndex,
  search,
  searchPage,
  _test: { normalize, resultView }
};
