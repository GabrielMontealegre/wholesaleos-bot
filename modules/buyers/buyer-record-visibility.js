'use strict';
const boundary = require('../security/production-data-boundary');
function own(row, key) {
  if (!row || typeof row !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(row, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}
function isTestRecord(row) {
  return own(row, 'test') === true || own(row, 'synthetic_test_data') === true || boundary.hasExplicitTestData(row);
}
function partition(rows) {
  const visible = [], withheld = [];
  for (const row of Array.isArray(rows) ? rows : []) (isTestRecord(row) ? withheld : visible).push(row);
  return { visible, withheld_test_records: withheld.length };
}
module.exports = { isTestRecord, partition };
