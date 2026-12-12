'use strict';

const { MIN_QUERY_LENGTH, MAX_QUERY_LENGTH } = require('./global-search');

let configured = false;
let params = {};
let overlay = null;
let requestToken = 0;
let searchTimer = null;
let returnFocus = null;

function appendText(parent, tagName, className, value) {
  const node = document.createElement(tagName);
  if (className) node.className = className;
  node.textContent = value;
  parent.appendChild(node);
  return node;
}

function close() {
  requestToken++;
  clearTimeout(searchTimer);
  searchTimer = null;
  if (overlay && overlay.parentNode) overlay.parentNode.removeChild(overlay);
  overlay = null;
  const target = returnFocus;
  returnFocus = null;
  if (target && target.isConnected) target.focus();
}

function resultIcon(type) {
  return type === 'profile' ? 'fa-folder-o' : type === 'wallet' ? 'fa-credit-card' : 'fa-circle-o';
}

function resultKind(type) {
  return type === 'wallet' ? 'VAULT ITEM' : String(type || '').toUpperCase();
}

function renderResults(host, results, query, page = {}, retry) {
  host.innerHTML = '';
  const unavailable = page.profileReadErrors || 0;
  if (unavailable || page.hasMore) {
    const notice = appendText(host, 'div', 'global-search-notice', '');
    if (unavailable) {
      appendText(notice, 'span', '', `Incomplete results. SafeLedger could not read ${unavailable} Profile${unavailable === 1 ? '' : 's'}.`);
      if (retry) {
        const button = appendText(notice, 'button', 'global-search-retry', 'Retry search');
        button.type = 'button';
        button.addEventListener('click', retry);
      }
    }
    if (page.hasMore) appendText(notice, 'span', '', `Showing the first ${results.length} matches. Refine your search to see others.`);
  }
  if (!results.length) {
    const empty = document.createElement('div');
    empty.className = 'global-search-empty';
    appendText(empty, 'i', 'fa fa-search', '');
    appendText(empty, 'strong', '', query.length < MIN_QUERY_LENGTH ? `Type at least ${MIN_QUERY_LENGTH} characters`
      : unavailable ? 'No matches in readable Profiles' : 'No matching items');
    appendText(empty, 'span', '', 'Global Search excludes secret and recovery-detail values.');
    host.appendChild(empty);
    return;
  }

  results.forEach((result) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'global-search-result';
    const icon = document.createElement('span');
    icon.className = 'global-search-result-icon';
    const iconNode = document.createElement('i');
    iconNode.className = `fa ${resultIcon(result.type)}`;
    iconNode.setAttribute('aria-hidden', 'true');
    icon.appendChild(iconNode);
    button.appendChild(icon);

    const body = document.createElement('span');
    body.className = 'global-search-result-body';
    const titleRow = document.createElement('span');
    titleRow.className = 'global-search-result-title';
    if (result.pinned) {
      const pin = document.createElement('i');
      pin.className = 'fa fa-star global-search-result-star';
      pin.setAttribute('aria-label', 'Pinned');
      titleRow.appendChild(pin);
    }
    titleRow.appendChild(document.createTextNode(result.title || 'Item'));
    body.appendChild(titleRow);
    appendText(body, 'span', 'global-search-result-meta', result.subtitle || result.type || '');
    button.appendChild(body);

    const kind = appendText(button, 'span', 'global-search-result-kind', resultKind(result.type));
    kind.setAttribute('aria-hidden', 'true');
    button.addEventListener('click', () => {
      close();
      if (typeof params.onSelect === 'function') params.onSelect(result);
    });
    host.appendChild(button);
  });
}

async function runSearch(input, host) {
  const query = String(input.value || '').trim();
  const token = ++requestToken;
  if (query.length < MIN_QUERY_LENGTH) return renderResults(host, [], query);
  if (query.length > MAX_QUERY_LENGTH) {
    host.innerHTML = '';
    return appendText(host, 'div', 'global-search-error', `Shorten your search to ${MAX_QUERY_LENGTH} characters or fewer.`);
  }
  host.innerHTML = '<div class="global-search-loading"><i class="fa fa-refresh fa-spin"></i> Searching encrypted vaults locally…</div>';
  try {
    const response = await window.safeLedgerApi.globalSearch(query);
    if (token !== requestToken || !overlay) return;
    if (!response || response.ok !== true) throw new Error(response && response.message || 'Search unavailable.');
    renderResults(host, Array.isArray(response.results) ? response.results : [], query, response, () => {
      input.focus();
      runSearch(input, host);
    });
  } catch (err) {
    if (token !== requestToken || !overlay) return;
    host.innerHTML = '';
    const error = document.createElement('div');
    error.className = 'global-search-error';
    error.textContent = err && err.message ? err.message : 'Unable to search SafeLedger.';
    host.appendChild(error);
  }
}

function open() {
  if (overlay) return;
  if (typeof params.isUnlocked === 'function' && !params.isUnlocked()) return;
  returnFocus = document.activeElement;
  overlay = document.createElement('div');
  overlay.className = 'global-search-overlay';
  overlay.setAttribute('role', 'dialog');
  overlay.setAttribute('aria-modal', 'true');
  overlay.setAttribute('aria-label', 'Global Search');

  const panel = document.createElement('section');
  panel.className = 'global-search-panel';
  overlay.appendChild(panel);

  const header = document.createElement('div');
  header.className = 'global-search-header';
  const heading = document.createElement('div');
  appendText(heading, 'h2', '', 'Global Search');
  const hint = appendText(heading, 'p', '', `Search Profiles, Vault Items, and Assets without indexing secret values. Use ${MIN_QUERY_LENGTH} to ${MAX_QUERY_LENGTH} characters.`);
  hint.id = 'global-search-hint';
  header.appendChild(heading);
  const dismiss = appendText(header, 'button', 'global-search-close', 'Close');
  dismiss.type = 'button';
  dismiss.setAttribute('aria-label', 'Close Global Search');
  dismiss.addEventListener('click', close);
  panel.appendChild(header);

  const searchWrap = document.createElement('div');
  searchWrap.className = 'global-search-input-wrap';
  const icon = document.createElement('i');
  icon.className = 'fa fa-search';
  icon.setAttribute('aria-hidden', 'true');
  searchWrap.appendChild(icon);
  const input = document.createElement('input');
  input.type = 'search';
  input.setAttribute('aria-label', 'Search Profiles, Vault Items, and Assets');
  input.setAttribute('aria-describedby', hint.id);
  input.className = 'form-control global-search-input';
  input.placeholder = 'Search names, tags, symbols, models, public addresses…';
  input.autocomplete = 'off';
  input.spellcheck = false;
  searchWrap.appendChild(input);
  panel.appendChild(searchWrap);

  const privacy = document.createElement('div');
  privacy.className = 'global-search-privacy';
  const privacyIcon = document.createElement('i');
  privacyIcon.className = 'fa fa-shield';
  privacyIcon.setAttribute('aria-hidden', 'true');
  privacy.appendChild(privacyIcon);
  appendText(privacy, 'span', '', 'Not indexed: balances, notes, recovery locations/instructions, passwords, PINs, seeds, private keys, or sensitive custom fields.');
  panel.appendChild(privacy);

  const results = document.createElement('div');
  results.className = 'global-search-results';
  results.setAttribute('aria-live', 'polite');
  results.setAttribute('aria-relevant', 'additions text');
  panel.appendChild(results);
  renderResults(results, [], '');

  input.addEventListener('input', () => {
    clearTimeout(searchTimer);
    // Invalidate in-flight replies immediately, including the debounce gap.
    requestToken++;
    results.innerHTML = '';
    searchTimer = setTimeout(() => runSearch(input, results), 100);
  });
  overlay.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab') return;
    const controls = Array.from(overlay.querySelectorAll('button, input'));
    const first = controls[0];
    const last = controls[controls.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  });
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      const first = results.querySelector('.global-search-result');
      if (first) {
        event.preventDefault();
        first.click();
      }
    }
  });
  overlay.addEventListener('mousedown', (event) => { if (event.target === overlay) close(); });
  document.body.appendChild(overlay);
  input.focus();
}

function configure(options = {}) {
  params = options;
  if (configured || typeof document === 'undefined') return;
  configured = true;
  window.addEventListener('DOMContentLoaded', () => {
    const button = document.getElementById('globalSearchButton');
    if (button) button.addEventListener('click', open);
  });
  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && String(event.key).toLowerCase() === 'k') {
      event.preventDefault();
      if (overlay) close(); else open();
    } else if (event.key === 'Escape' && overlay) close();
  });
}

exports.configure = configure;
exports.open = open;
exports.close = close;
exports._test = { resultIcon, resultKind, renderResults };
