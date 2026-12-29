const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
const instrumented = source.replace('return {\n      inject:', 'return { parseDecimal, formatAmount, summarizeBalance, inject:');
assert.notEqual(instrumented, source, 'test instrumentation point not found');

let loaded;
const sandbox = {
  window: { __ModuleLoader__: { load(definition) { loaded = definition; } } },
  console,
  Intl,
  Date,
  setTimeout,
  clearTimeout,
};
vm.runInNewContext(instrumented, sandbox, { filename: 'client.js' });
const fakeReact = { createElement() {}, useState() {}, useEffect() {}, useRef() {}, useCallback() {} };
const api = loaded.factory(name => { if (name === 'react') return fakeReact; throw new Error(name); });

const money = (amount, currency = 'CNY') => api.formatAmount(api.parseDecimal(amount), currency);
const summarize = balance => {
  const result = api.summarizeBalance(balance);
  return result === null ? null : { text: result.text, bonus: result.bonus };
};

assert.equal(money('0E-16'), '¥0.00');
assert.equal(money('5.0000000000000000'), '¥5.00');
assert.equal(money('1234567.899'), '¥1,234,567.89');
assert.equal(money('0.009'), '<¥0.01');
assert.equal(money('0.01'), '¥0.01');
assert.equal(money('0.019'), '¥0.01');
assert.equal(money('1e-2'), '¥0.01');
assert.equal(money('1.2E+3'), '¥1,200.00');
assert.equal(money('0.00999e2'), '¥0.99');
assert.equal(money('-0.0001'), '-¥0.01');
assert.equal(money('-0.004'), '-¥0.01');
assert.equal(money('-0.005'), '-¥0.01');
assert.equal(money('-0.019'), '-¥0.02');
assert.equal(money('-1234.565'), '-¥1,234.57');
assert.equal(money('999999999999999999999999999.999'), '¥999,999,999,999,999,999,999,999,999.99');
assert.equal(money('3.5', 'USD'), '$3.50');
assert.equal(money('.5'), '¥0.50');
assert.equal(money('5.'), '¥5.00');
assert.equal(api.parseDecimal('NaN'), null);
assert.equal(api.parseDecimal('Infinity'), null);
assert.equal(api.parseDecimal('1.2.3'), null);
assert.equal(api.parseDecimal('1e10001'), null);

assert.deepEqual(
  summarize({
    value: [{ currency: 'CNY', balance: '10.50' }, { currency: 'USD', balance: '3.5' }],
    bonusWallets: [{ currency: 'CNY', balance: '2.25' }],
  }),
  { text: '¥12.75 · $3.50', bonus: '¥2.25' },
);
assert.deepEqual(
  summarize({
    value: [{ currency: 'CNY', balance: '0.00' }],
    bonusWallets: [{ currency: 'CNY', balance: '5' }],
  }),
  { text: '¥5.00', bonus: '¥5.00' },
);
assert.deepEqual(
  summarize({
    value: [{ currency: 'USD', balance: '3.5' }],
    bonusWallets: [],
  }),
  { text: '$3.50', bonus: null },
);
assert.deepEqual(
  summarize({
    value: [{ currency: 'USD', balance: '3.5' }, { currency: 'CNY', balance: '1' }],
    bonusWallets: [{ currency: 'USD', balance: '0.5' }, { currency: 'CNY', balance: '0.25' }],
  }),
  { text: '¥1.25 · $4.00', bonus: '¥0.25 · $0.50' },
);
assert.deepEqual(
  summarize({ value: [], bonusWallets: [] }),
  { text: '¥0.00', bonus: null },
);
assert.deepEqual(
  summarize({
    value: [{ currency: 'CNY', balance: '0.10' }, { currency: 'CNY', balance: '0.20' }],
    bonusWallets: [{ currency: 'CNY', balance: '0' }, { currency: 'CNY', balance: '0.004' }],
  }),
  { text: '¥0.30', bonus: '<¥0.01' },
);
assert.equal(money('1e-1001'), '<¥0.01');
assert.deepEqual(
  JSON.parse(JSON.stringify(api.summarizeBalance({
    value: [{ currency: 'CNY', balance: '10.50' }, { currency: 'USD', balance: '3.5' }],
    bonusWallets: [{ currency: 'CNY', balance: '2.25' }],
  }).amounts)),
  [{ currency: 'CNY', text: '¥12.75' }, { currency: 'USD', text: '$3.50' }],
);
const tiny = api.summarizeBalance({
  value: [{ currency: 'CNY', balance: '1e-1001' }],
  bonusWallets: [],
});
assert.equal(tiny.text, '<¥0.01');
assert.equal(tiny.bonus, null);

// A malformed ready wallet is an error, never a silent omission or zero.
assert.equal(api.summarizeBalance({ value: [{ currency: 'CNY', balance: 'bad' }], bonusWallets: [] }), null);
assert.equal(api.summarizeBalance({ value: [{ currency: 'EUR', balance: '1' }], bonusWallets: [] }), null);
assert.equal(api.summarizeBalance({ value: [], bonusWallets: undefined }), null);

console.log('balance formatting and aggregation tests passed');
