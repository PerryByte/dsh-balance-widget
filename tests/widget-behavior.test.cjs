const fs = require('node:fs');
const vm = require('node:vm');
const assert = require('node:assert/strict');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'client.js'), 'utf8');
const instrumented = source.replace('return {\n      inject:', 'return { createBalanceWidget, LOCALES, inject:');
assert.notEqual(instrumented, source, 'test instrumentation point not found');

const timers = new Map();
let timerId = 0;
const loaderWindow = {
  __ModuleLoader__: { load(definition) { loaded = definition; } },
  setInterval(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms, repeat: true }); return id; },
  clearInterval(id) { timers.delete(id); },
  setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, ms, repeat: false }); return id; },
  clearTimeout(id) { timers.delete(id); },
  addEventListener() {},
  removeEventListener() {},
};
const loaderDocument = {
  visibilityState: 'visible',
  hasFocus() { return true; },
  addEventListener() {},
  removeEventListener() {},
};
let loaded;
const sandbox = {
  window: loaderWindow,
  document: loaderDocument,
  console,
  Intl,
  Date,
  process: { env: { DSH_CLIENT_VERSION: 'test' } },
  queueMicrotask,
};
vm.createContext(sandbox);
vm.runInContext(instrumented, sandbox, { filename: 'client.js' });

// Minimal React hook runtime: enough to mount, rerender and unmount this widget.
let cursor = 0;
const hooks = [];
const pendingEffects = [];
let scheduled = false;
let renderedTree;
let currentProps;
let mounted = false;

function depsChanged(previous, next) {
  if (previous === undefined || next === undefined) return true;
  return previous.length !== next.length || previous.some((value, i) => !Object.is(value, next[i]));
}
function scheduleRender() {
  if (scheduled) return;
  scheduled = true;
  queueMicrotask(() => {
    scheduled = false;
    if (mounted) render();
  });
}
const React = {
  Fragment: Symbol('Fragment'),
  createElement(type, props, ...children) {
    return { type, props: { ...(props || {}), children: children.flat(Infinity) } };
  },
  useState(initial) {
    const i = cursor++;
    if (!(i in hooks)) hooks[i] = { value: initial };
    const set = update => {
      const previous = hooks[i].value;
      const next = typeof update === 'function' ? update(previous) : update;
      if (Object.is(previous, next)) return;
      hooks[i].value = next;
      scheduleRender();
    };
    return [hooks[i].value, set];
  },
  useRef(initial) {
    const i = cursor++;
    if (!(i in hooks)) hooks[i] = { current: initial };
    return hooks[i];
  },
  useCallback(fn, deps) {
    const i = cursor++;
    if (!(i in hooks) || depsChanged(hooks[i].deps, deps)) hooks[i] = { fn, deps };
    return hooks[i].fn;
  },
  useEffect(fn, deps) {
    const i = cursor++;
    pendingEffects.push({ i, fn, deps });
  },
};
const api = loaded.factory(name => { if (name === 'react') return React; throw new Error(name); });
const translate = (key, vars = {}) => api.LOCALES.zh[key].replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));

function render() {
  cursor = 0;
  pendingEffects.length = 0;
  renderedTree = Component(currentProps);
  for (const effect of pendingEffects) {
    const previous = hooks[effect.i];
    if (!previous || depsChanged(previous.deps, effect.deps)) {
      if (previous && typeof previous.cleanup === 'function') previous.cleanup();
      const cleanup = effect.fn();
      hooks[effect.i] = { deps: effect.deps, cleanup };
    }
  }
}
function mount(props) {
  currentProps = props;
  mounted = true;
  render();
}
function unmount() {
  mounted = false;
  for (const hook of [...hooks].reverse()) {
    if (hook && typeof hook.cleanup === 'function') hook.cleanup();
  }
}
function nodeWithClass(node, className) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) {
    for (const child of node) { const hit = nodeWithClass(child, className); if (hit) return hit; }
    return null;
  }
  if (node.props && String(node.props.className || '').split(/\s+/).includes(className)) return node;
  return nodeWithClass(node.props?.children, className);
}
function nodeById(node, id) {
  if (!node || typeof node !== 'object') return null;
  if (Array.isArray(node)) { for (const child of node) { const hit = nodeById(child, id); if (hit) return hit; } return null; }
  if (node.props && node.props.id === id) return node;
  return nodeById(node.props?.children, id);
}
function treeText(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(treeText).join('');
  return treeText(node.props?.children);
}
function button() { return nodeWithClass(renderedTree, 'dshbw-card'); }
function refreshMark() { return nodeWithClass(button(), 'dshbw-refresh'); }
function amountText() { return treeText(nodeWithClass(button(), 'dshbw-amount')); }
function liveText() { return treeText(nodeWithClass(renderedTree, 'dshbw-sr')); }
async function settle(rounds = 12) { for (let i = 0; i < rounds; i++) await Promise.resolve(); }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }
const ready = (cny, bonus) => ({ ok: true, value: {
  status: 'ready',
  value: [{ currency: 'CNY', balance: cny }],
  bonusWallets: bonus === undefined ? [] : [{ currency: 'CNY', balance: bonus }],
} });

let calls = [];
let refreshRef;
let Component;
let ctx;
function setup(configure) {
  for (const id of [...timers.keys()]) timers.delete(id);
  hooks.length = 0;
  calls = [];
  refreshRef = { current: null };
  ctx = {
    get() { return undefined; },
    locale: { getSnapshot: () => ({ active: 'zh' }) },
    remote: {
      events: new Map(),
      $on(name, cb) {
        this.events.set(name, cb);
        return () => this.events.delete(name);
      },
      account: { getBalance() { const d = deferred(); calls.push(d); return d.promise; } },
    },
  };
  configure?.(ctx);
  Component = api.createBalanceWidget(ctx, refreshRef);
  mount({ wide: true, t: translate });
}
function fireTimeouts() {
  for (const [id, timer] of [...timers]) {
    if (!timer.repeat) {
      timers.delete(id);
      timer.fn();
    }
  }
}

const watchdog = setTimeout(() => {
  console.error('widget behavior test timed out', { calls: calls.length, state: button()?.props?.['data-state'] });
  process.exit(1);
}, 3000);

(async () => {
  // A click during an in-flight poll must fetch again, discard the superseded
  // response, keep spinning, then confirm the fresh successful response.
  setup();
  await settle();
  assert.equal(calls.length, 1);
  assert.equal(button().props['data-state'], 'loading');
  button().props.onClick();
  await settle();
  assert.equal(calls.length, 1, 'manual click coalesces only until the first response');
  assert.equal(refreshMark().props['data-busy'], 'true');
  calls[0].resolve(ready('10.00'));
  await settle();
  assert.equal(calls.length, 2, 'a fresh request starts after the superseded poll');
  assert.equal(button().props['data-state'], 'loading');
  assert.equal(amountText(), '', 'superseded balance is never shown');
  assert.equal(refreshMark().props['data-busy'], 'true');
  calls[1].resolve(ready('20.00', '1.25'));
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(button().props['data-state'], 'ready');
  assert.equal(amountText(), '¥21.25');
  assert.match(button().props['aria-label'], /¥21\.25/);
  assert.match(button().props['aria-label'], /余额已更新/);
  assert.match(liveText(), /^余额已更新：¥21\.25，含赠金 ¥1\.25/);
  assert.match(button().props['aria-label'], /含赠金 ¥1\.25/);
  assert.match(button().props.title, /含赠金 ¥1\.25/);
  assert.equal(refreshMark().props['data-done'], 'true');
  assert.equal(refreshMark().props['data-busy'], undefined);
  fireTimeouts();
  await settle();
  assert.equal(refreshMark().props['data-done'], undefined, 'confirmation resets after a short moment');
  assert.match(button().props['aria-label'], /^账户余额：/);
  assert.match(liveText(), /^余额已更新：¥21\.25/, 'the timer reset does not re-announce the ready label');
  const sameAmountPoll = refreshRef.current('auto');
  await settle();
  assert.equal(calls.length, 3);
  calls[2].resolve(ready('20.00', '1.25'));
  await settle();
  await sameAmountPoll;
  assert.match(liveText(), /^余额已更新：¥21\.25/, 'an unchanged auto poll stays silent');
  const changedPoll = refreshRef.current('auto');
  await settle();
  assert.equal(calls.length, 4);
  calls[3].resolve(ready('25.00', '1.25'));
  await settle();
  await changedPoll;
  assert.match(liveText(), /^账户余额：¥26\.25，含赠金 ¥1\.25/);
  unmount();

  // account-ui/refresh is awaited through the trailing fetch and an unchanged
  // balance still produces the visual confirmation for a manual refresh.
  setup();
  await settle();
  calls[0].resolve(ready('30.00'));
  await settle();
  assert.equal(button().props['data-state'], 'ready');
  assert.equal(refreshMark().props['data-done'], undefined);
  let awaited = false;
  const refreshPromise = refreshRef.current('fresh').then(() => { awaited = true; });
  await settle();
  assert.equal(calls.length, 2);
  calls[1].resolve(ready('30.00'));
  await settle();
  await refreshPromise;
  assert.equal(awaited, true);
  assert.equal(calls.length, 2);
  button().props.onClick();
  await settle();
  assert.equal(calls.length, 3);
  assert.equal(refreshMark().props['data-busy'], 'true');
  calls[2].resolve(ready('30.00'));
  await settle();
  assert.equal(amountText(), '¥30.00');
  assert.equal(refreshMark().props['data-done'], 'true');
  assert.match(button().props['aria-label'], /余额已更新：¥30\.00/);
  assert.match(liveText(), /^余额已更新：¥30\.00/);
  fireTimeouts();
  await settle();
  assert.match(liveText(), /^余额已更新：¥30\.00/, 'success stays after the check fades');
  button().props.onClick();
  await settle();
  assert.equal(calls.length, 4);
  assert.equal(liveText(), '', 'a new manual attempt clears the live region before repeating success');
  calls[3].resolve(ready('30.00'));
  await settle();
  assert.match(liveText(), /^余额已更新：¥30\.00/, 'an identical repeated success is announced again');
  assert.equal(refreshMark().props['data-done'], 'true');
  unmount();

  // A sign-out refresh that arrives while an auto poll is pending must shadow
  // the old ready response and clear the balance rather than restoring it.
  setup();
  await settle();
  assert.equal(calls.length, 1);
  const signOutPromise = refreshRef.current('fresh');
  await settle();
  calls[0].resolve(ready('40.00'));
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(button().props['data-state'], 'loading');
  assert.equal(amountText(), '');
  calls[1].resolve({ ok: true, value: null });
  await settle();
  await signOutPromise;
  assert.equal(button().props['data-state'], 'signed-out');
  assert.equal(amountText(), '');
  assert.match(button().props['aria-label'], /未登录/);
  assert.equal(liveText(), '未登录');
  unmount();

  // The first automatic failure retries quietly at 2s. A second consecutive
  // failure shows the warning while keeping the last confirmed value; the
  // retry then backs off to 4s, recovers, and resets the failure count.
  setup();
  await settle();
  calls[0].resolve(ready('50.00'));
  await settle();
  const failedRefresh = refreshRef.current('fresh');
  calls[1].resolve({ ok: true, value: { status: 'failed' } });
  await settle();
  await failedRefresh;
  assert.equal(button().props['data-state'], 'ready', 'one transient miss is not shown as an error');
  assert.equal(amountText(), '¥50.00');
  assert.ok([...timers.values()].some(timer => !timer.repeat && timer.ms === 2000), 'first retry uses 2s backoff');
  fireTimeouts();
  await settle();
  assert.equal(calls.length, 3);
  calls[2].resolve({ ok: true, value: { status: 'failed' } });
  await settle();
  assert.equal(button().props['data-state'], 'stale');
  assert.equal(amountText(), '¥50.00');
  assert.match(button().props['aria-label'], /余额可能不是最新：¥50\.00/);
  assert.match(liveText(), /^余额可能不是最新：¥50\.00/);
  assert.match(button().props.title, /余额可能不是最新/);
  assert.equal(refreshMark().props['data-busy'], undefined);
  assert.ok([...timers.values()].some(timer => !timer.repeat && timer.ms === 4000), 'second retry backs off to 4s');
  fireTimeouts();
  await settle();
  assert.equal(calls.length, 4);
  calls[3].resolve(ready('55.00'));
  await settle();
  assert.equal(button().props['data-state'], 'ready');
  assert.equal(amountText(), '¥55.00');
  assert.match(liveText(), /^账户余额：¥55\.00/);
  assert.match(button().props.title, /已自动重试恢复/);
  assert.equal([...timers.values()].filter(timer => !timer.repeat && timer.ms >= 2000 && timer.ms <= 60000).length, 0);
  const healthyPoll = refreshRef.current('auto');
  await settle();
  assert.equal(calls.length, 5);
  calls[4].resolve(ready('55.00'));
  await settle();
  await healthyPoll;
  assert.doesNotMatch(button().props.title, /已自动重试恢复/);
  unmount();

  // A malformed ready wallet from an explicit click is reported immediately
  // as stale, not omitted or rendered as zero.
  setup();
  await settle();
  calls[0].resolve(ready('50.00'));
  await settle();
  button().props.onClick();
  await settle();
  assert.equal(calls.length, 2);
  calls[1].resolve({ ok: true, value: { status: 'ready', value: [{ currency: 'CNY', balance: 'bad' }], bonusWallets: [] } });
  await settle();
  assert.equal(button().props['data-state'], 'stale');
  assert.equal(amountText(), '¥50.00');
  unmount();

  setup();
  await settle();
  calls[0].resolve(ready('128.36'));
  await settle();
  const switching = refreshRef.current('reset');
  await settle();
  assert.equal(amountText(), '');
  assert.doesNotMatch(button().props.title, /128/);
  calls[1].resolve({ok:true,value:null});
  await switching;
  await settle();
  assert.equal(button().props['data-state'], 'signed-out');
  unmount();

  setup();
  await settle();
  const status = ctx.remote.events.get('api-session/status');
  const poll = [...timers.values()].find(t => t.repeat && t.ms === 15000);
  assert.ok(poll);
  status('one', true);
  assert.equal(calls.length, 1);
  status('one', false);
  calls[0].resolve(ready('20.00'));
  await settle();
  assert.equal(calls.length, 2);
  assert.equal(amountText(), '');
  calls[1].resolve(ready('12.65'));
  await settle();
  assert.equal(amountText(), '¥12.65');
  status('one', false);
  assert.equal(calls.length, 2);
  status('one', true);
  status('one', false);
  assert.equal(calls.length, 3);
  calls[2].resolve(ready('12.60'));
  await settle();
  poll.fn();
  assert.equal(calls.length, 4);
  calls[3].resolve(ready('12.59'));
  await settle();
  assert.equal(amountText(), '¥12.59');
  unmount();
  assert.equal(ctx.remote.events.size, 0);
  for (const unavailable of [undefined, () => { throw new Error('unsupported'); }]) {
    setup(host => { host.remote.$on = unavailable; });
    calls[0].resolve(ready('3.50'));
    await settle();
    assert.doesNotMatch(button().props.title, /回复结束/);
    [...timers.values()].find(timer => timer.repeat && timer.ms === 15000).fn();
    calls[1].resolve(ready('3.40'));
    await settle();
    assert.equal(amountText(), '¥3.40');
    unmount();
    assert.equal(timers.size, 0);
  }

  setup();
  calls[0].resolve(ready('7.20'));
  await settle();
  button().props.onClick();
  fireTimeouts();
  await settle();
  assert.equal(button().props['data-state'], 'stale');
  assert.match(button().props.title, /更新于/);
  fireTimeouts();
  calls[2].resolve(ready('6.85'));
  await settle();
  calls[1].resolve(ready('7.10'));
  await settle();
  assert.equal(amountText(), '¥6.85', 'ignore late response after timeout');
  const service = ctx.remote.account;
  ctx.remote.account = {};
  button().props.onClick();
  await settle();
  assert.equal(button().props['data-state'], 'stale');
  assert.equal(amountText(), '¥6.85');
  ctx.remote.account = service;
  button().props.onClick();
  calls[3].resolve({ ok: true, renamedValue: {} });
  await settle();
  assert.equal(button().props['data-state'], 'stale');
  button().props.onClick();
  calls[4].resolve(ready('6.80'));
  await settle();
  assert.equal(amountText(), '¥6.80');
  unmount();
  assert.equal(timers.size, 0);
  clearTimeout(watchdog);
  console.log('widget loading, coalescing, confirmation and error-state tests passed');
})().catch(error => { console.error(error); process.exitCode = 1; });
