'use strict';

const securityUi = require('./security-ui');
const customFields = require('./custom-fields');

const TYPE_OPTIONS = [
  ['text', 'Text'],
  ['sensitive', 'Sensitive text'],
  ['multiline', 'Multiline'],
  ['date', 'Date'],
  ['number', 'Number'],
  ['url', 'URL']
];

const DEFAULT_TITLE = 'Custom Fields';
const DEFAULT_NOTE = 'Add optional information that does not fit the standard wallet or coin fields. Sensitive values stay encrypted and are excluded from search.';
const normalizeLabel = (value) => String(value || '').trim().toLowerCase();
let nextControlId = 0;

function associateLabel(label, control) {
  control.id = 'custom-field-' + (++nextControlId);
  label.htmlFor = control.id;
}

function makeValueControl(host, type, value, label) {
  host.innerHTML = '';

  if (type === 'multiline') {
    const input = document.createElement('textarea');
    input.className = 'form-control';
    input.rows = 3;
    input.maxLength = customFields.MAX_VALUE_LENGTH;
    input.value = value || '';
    host.appendChild(input);
    return input;
  }

  const input = document.createElement('input');
  input.className = 'form-control';
  input.type = type === 'sensitive' ? 'password' : type === 'date' ? 'date' : type === 'number' ? 'number' : 'text';
  if (type === 'number') input.step = 'any';
  input.maxLength = customFields.MAX_VALUE_LENGTH;
  input.value = value == null ? '' : value;
  if (type === 'sensitive') securityUi.addEditSensitiveInputControl(input, host, label || 'custom field');
  else host.appendChild(input);
  return input;
}

/*
 * Retained for callers that need a fixed-only custom-field presentation.
 * The current Asset editor uses the generic editor plus lockFixedField() so
 * Network and Contract address remain standard identity controls while user
 * custom fields are visible and editable again.
 */
function createFixedFieldsEditor(grid, initialFields, fixedFields) {
  const existing = customFields.normalize(initialFields);
  const definitions = customFields.normalize(fixedFields).map((field) => ({
    label: field.label,
    type: field.type
  }));
  const definitionByKey = new Map(definitions.map((field) => [normalizeLabel(field.label), field]));
  const controls = new Map();

  for (const definition of definitions) {
    const key = normalizeLabel(definition.label);
    const prior = existing.find((field) => normalizeLabel(field.label) === key);
    const field = document.createElement('div');
    field.className = 'form-group edit-info-grid-field asset-identity-field';
    field.dataset.assetIdentityField = definition.label;

    const label = document.createElement('label');
    label.textContent = definition.label;
    field.appendChild(label);

    const valueHost = document.createElement('div');
    const input = makeValueControl(valueHost, definition.type, prior && prior.value, definition.label);
    associateLabel(label, input);
    field.appendChild(valueHost);
    grid.appendChild(field);

    controls.set(key, {
      input,
      getValue: () => input.value
    });
  }

  function getFields() {
    const result = [];
    const writtenFixed = new Set();

    for (const field of existing) {
      const key = normalizeLabel(field.label);
      const definition = definitionByKey.get(key);
      const control = controls.get(key);
      if (!definition || !control || writtenFixed.has(key)) {
        result.push(field);
        continue;
      }
      result.push({ label: definition.label, type: definition.type, value: control.getValue() });
      writtenFixed.add(key);
    }

    for (const definition of definitions) {
      const key = normalizeLabel(definition.label);
      if (writtenFixed.has(key) || result.length >= customFields.MAX_FIELDS) continue;
      const control = controls.get(key);
      result.push({ label: definition.label, type: definition.type, value: control ? control.getValue() : '' });
      writtenFixed.add(key);
    }

    return customFields.normalize(result);
  }

  return {
    ensureField(field = {}) {
      const normalized = customFields.normalize([field])[0];
      return normalized ? controls.get(normalizeLabel(normalized.label)) || null : null;
    },
    getFields
  };
}

function createEditor(grid, initialFields, options = {}) {
  const fixedFields = customFields.normalize(options.fixedFields);
  if (fixedFields.length) return createFixedFieldsEditor(grid, initialFields, fixedFields);

  const section = document.createElement('section');
  section.className = 'edit-info-grid-full custom-fields-editor';
  const heading = document.createElement('h3');
  heading.className = 'product-section-title';
  heading.textContent = options.title || DEFAULT_TITLE;
  section.appendChild(heading);
  const note = document.createElement('p');
  note.className = 'custom-fields-note';
  note.textContent = options.note || DEFAULT_NOTE;
  section.appendChild(note);

  const rowsHost = document.createElement('div');
  rowsHost.className = 'custom-fields-rows';
  section.appendChild(rowsHost);
  grid.appendChild(section);

  const rows = [];
  const missingFixed = [];
  const add = document.createElement('button');
  const limit = document.createElement('p');
  limit.setAttribute('role', 'status');
  limit.className = 'custom-fields-note';

  function syncCapacity() {
    add.disabled = rows.length >= customFields.MAX_FIELDS;
    limit.hidden = !add.disabled;
    limit.textContent = add.disabled
      ? `The limit is ${customFields.MAX_FIELDS} fields. Remove a field to ${missingFixed.length ? 'show ' + missingFixed[0].label : 'add another'}.`
      : '';
  }

  function removeRow(rowState) {
    const index = rows.indexOf(rowState);
    if (index < 0) return;
    rows.splice(index, 1);
    rowState.row.remove();
    if (missingFixed.length) lockFixedField(missingFixed.shift());
    syncCapacity();
  }

  function addRow(field = {}) {
    if (rows.length >= customFields.MAX_FIELDS) return null;
    const normalized = customFields.normalize([field])[0] || { label: '', type: 'text', value: '' };
    const row = document.createElement('div');
    row.className = 'custom-field-edit-row';

    const labelWrap = document.createElement('div');
    labelWrap.className = 'custom-field-label-control';
    const labelCaption = document.createElement('label');
    labelCaption.textContent = 'Label';
    const labelInput = document.createElement('input');
    labelInput.type = 'text';
    labelInput.className = 'form-control';
    labelInput.maxLength = customFields.MAX_LABEL_LENGTH;
    labelInput.value = normalized.label;
    associateLabel(labelCaption, labelInput);
    labelWrap.appendChild(labelCaption);
    labelWrap.appendChild(labelInput);

    const typeWrap = document.createElement('div');
    typeWrap.className = 'custom-field-type-control';
    const typeCaption = document.createElement('label');
    typeCaption.textContent = 'Type';
    const typeSelect = document.createElement('select');
    typeSelect.className = 'form-control';
    for (const [value, text] of TYPE_OPTIONS) {
      const option = document.createElement('option');
      option.value = value;
      option.textContent = text;
      typeSelect.appendChild(option);
    }
    typeSelect.value = normalized.type;
    associateLabel(typeCaption, typeSelect);
    typeWrap.appendChild(typeCaption);
    typeWrap.appendChild(typeSelect);

    const valueWrap = document.createElement('div');
    valueWrap.className = 'custom-field-value-control';
    const valueCaption = document.createElement('label');
    valueCaption.textContent = 'Value';
    const valueHost = document.createElement('div');
    valueWrap.appendChild(valueCaption);
    valueWrap.appendChild(valueHost);
    let valueControl = makeValueControl(valueHost, normalized.type, normalized.value, normalized.label || 'custom field');
    associateLabel(valueCaption, valueControl);
    let currentType = normalized.type;
    const conversionNote = document.createElement('div');
    conversionNote.setAttribute('role', 'status');
    typeWrap.appendChild(conversionNote);

    function validateLabel() {
      labelInput.setCustomValidity(valueControl.value && !labelInput.value.trim() ? 'Enter a label for this value.' : '');
    }
    labelInput.addEventListener('input', validateLabel);
    valueHost.addEventListener('input', () => {
      conversionNote.textContent = '';
      validateLabel();
    });

    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'btn btn-default custom-field-remove';
    remove.innerHTML = '<i class="fa fa-times" aria-hidden="true"></i>';
    remove.title = 'Remove custom field';
    remove.setAttribute('aria-label', 'Remove custom field');
    remove.style.display = 'inline-flex';
    remove.style.alignItems = 'center';
    remove.style.justifyContent = 'center';
    remove.style.padding = '0';

    row.appendChild(labelWrap);
    row.appendChild(typeWrap);
    row.appendChild(valueWrap);
    row.appendChild(remove);
    rowsHost.appendChild(row);

    const rowState = {
      row,
      labelWrap,
      labelInput,
      typeWrap,
      typeSelect,
      valueCaption,
      valueHost,
      remove,
      getValue: () => valueControl.value,
      validate() {
        validateLabel();
        return labelInput.reportValidity() && valueControl.reportValidity();
      },
      rebuildValueControl(type) {
        // A native date/number input may silently discard an incompatible draft.
        const staged = document.createElement('div');
        const next = makeValueControl(staged, type, valueControl.value, labelInput.value || 'custom field');
        if (next.value !== valueControl.value || valueControl.validity.badInput) {
          typeSelect.value = currentType;
          conversionNote.textContent = 'Type unchanged. Edit the value first to prevent losing text.';
          return;
        }
        conversionNote.textContent = '';
        currentType = type;
        valueControl = next;
        associateLabel(valueCaption, valueControl);
        valueHost.replaceChildren(...staged.childNodes);
      }
    };
    rows.push(rowState);
    syncCapacity();

    typeSelect.addEventListener('change', () => rowState.rebuildValueControl(typeSelect.value));
    remove.addEventListener('click', () => removeRow(rowState));
    return rowState;
  }

  function ensureField(field = {}) {
    const normalized = customFields.normalize([field])[0];
    if (!normalized || !normalized.label) return null;
    const key = normalized.label.trim().toLowerCase();
    const existing = rows.find((row) => String(row.labelInput.value || '').trim().toLowerCase() === key);
    return existing || addRow(normalized);
  }

  // Preset fields have changed over time. This helper lets the canonical Vault
  // Item presentation retire an obsolete auto-created row only when it is
  // still blank. A populated legacy value is intentionally preserved.
  function removeEmptyField(label) {
    const key = normalizeLabel(label);
    const index = rows.findIndex((row) => normalizeLabel(row.labelInput.value) === key);
    if (index < 0) return false;
    const rowState = rows[index];
    const value = rowState.getValue();
    const isEmpty = value == null || (typeof value === 'string' && value.trim() === '');
    if (!isEmpty) return false;
    removeRow(rowState);
    return true;
  }

  // Keep standard identity fields inside the same editor without exposing
  // their label/type/remove controls. This lets Assets show Network and
  // Contract address as ordinary fixed values while still allowing additional
  // user-defined custom fields below them.
  function lockFixedField(field = {}) {
    const normalized = customFields.normalize([field])[0];
    if (!normalized || !normalized.label) return null;
    const rowState = ensureField(normalized);
    if (!rowState) {
      missingFixed.push(normalized);
      syncCapacity();
      return null;
    }
    // Keep pre-existing user fields of another type editable as originally saved.
    if (rowState.typeSelect.value !== normalized.type) return rowState;
    rowState.labelInput.value = normalized.label;
    rowState.labelInput.readOnly = true;
    rowState.typeSelect.tabIndex = -1;
    rowState.valueCaption.textContent = normalized.label;
    rowState.remove.style.display = 'none';
    rowState.labelWrap.style.display = 'none';
    rowState.typeWrap.style.display = 'none';
    rowState.row.dataset.assetIdentityField = normalized.label;
    rowState.row.classList.add('asset-identity-field');
    return rowState;
  }

  for (const field of customFields.normalize(initialFields)) addRow(field);

  add.type = 'button';
  add.className = 'btn btn-default custom-field-add';
  add.innerHTML = '<i class="fa fa-plus" aria-hidden="true"></i> Add custom field';
  add.addEventListener('click', () => addRow()?.labelInput.focus());
  section.appendChild(add);
  section.appendChild(limit);
  syncCapacity();

  return {
    ensureField,
    removeEmptyField,
    lockFixedField,
    validate: () => rows.every(row => row.validate()),
    getFields: () => customFields.normalize(rows.map((row) => ({
      label: row.labelInput.value,
      type: row.typeSelect.value,
      value: row.getValue()
    })))
  };
}

function appendDetail(parent, fields, addLine) {
  const normalized = customFields.normalize(fields);
  if (!normalized.length) return;
  const heading = document.createElement('h3');
  heading.className = 'product-section-title';
  heading.textContent = 'Custom Fields';
  parent.appendChild(heading);

  for (const field of normalized) {
    if (field.type === 'sensitive') {
      securityUi.appendSensitiveField(parent, field.label, field.value, { allowQr: false });
      continue;
    }
    if (field.type === 'multiline') {
      const wrap = document.createElement('div');
      wrap.className = 'detail-notes-section custom-field-multiline';
      const label = document.createElement('b');
      label.textContent = `${field.label}:`;
      const value = document.createElement('div');
      value.className = 'outData detail-notes-value';
      value.textContent = customFields.displayValue(field);
      wrap.appendChild(label);
      wrap.appendChild(value);
      parent.appendChild(wrap);
      continue;
    }
    addLine(field.label, customFields.displayValue(field));
  }
}

module.exports = { createEditor, appendDetail, _test: { createFixedFieldsEditor } };
