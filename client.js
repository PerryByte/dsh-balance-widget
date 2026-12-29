window.__ModuleLoader__.load({
  id: '@local/dsh-balance-widget',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useRef, useState } = React;

    const NS = 'balance-widget';
    const REFRESH_INTERVAL_MS = 15000;
    const REFRESH_SECONDS = REFRESH_INTERVAL_MS / 1000;
    const RETRY_BASE_MS = 2000;
    const RETRY_MAX_MS = 60000;
    const FAILURES_BEFORE_WARNING = 2;
    const warnings = new Set();
    let hostVersion = 'unknown';
    function warnOnce(code) {
      if (warnings.has(code)) return;
      warnings.add(code);
      console.warn('[balance-widget] DSH', hostVersion, code);
    }

    function subscribe(remote, event, handler) {
      try {
        const dispose = remote.$on(event, handler);
        return () => {
          try { if (typeof dispose === 'function') dispose(); }
          catch { warnOnce('cleanup: ' + event); }
        };
      } catch {
        warnOnce('unavailable: ' + event);
        return null;
      }
    }

    const LOCALES = {
      en: {
        label: 'Account balance',
        loading: 'Loading balance…',
        signedOut: 'Not signed in',
        unavailable: 'Balance unavailable',
        stale: 'Update failed · tap to retry',
        bonus: 'Includes bonus',
        ariaLoading: 'Loading account balance',
        ariaReady: 'Account balance: {amount}. Tap to refresh.',
        ariaReadyBonus: 'Account balance: {amount}. Includes bonus {bonus}. Tap to refresh.',
        refreshSuccess: 'Balance updated: {amount}. Tap to refresh again.',
        refreshSuccessBonus: 'Balance updated: {amount}, including bonus {bonus}. Tap to refresh again.',
        ariaError: 'Balance unavailable. Tap to retry.',
        ariaStale: 'Balance may be out of date: {amount}. Tap to retry.',
        ariaSignedOut: 'Not signed in. Tap to check again.',
        recoveredHint: 'Recovered after an automatic retry',
        lastUpdated: 'Updated at {time}',
        refreshHint: 'Click to refresh · updates after replies and every {seconds} seconds while active',
        pollHint: 'Click to refresh · updates every {seconds} seconds while active',
      },
      zh: {
        label: '账户余额',
        loading: '读取余额…',
        signedOut: '未登录',
        unavailable: '暂时无法获取',
        stale: '更新失败 · 点击重试',
        bonus: '含赠金',
        ariaLoading: '正在读取账户余额',
        ariaReady: '账户余额：{amount}。点击刷新。',
        ariaReadyBonus: '账户余额：{amount}，含赠金 {bonus}。点击刷新。',
        refreshSuccess: '余额已更新：{amount}。再次点击可刷新。',
        refreshSuccessBonus: '余额已更新：{amount}，含赠金 {bonus}。再次点击可刷新。',
        ariaError: '暂时无法获取余额，点击重试。',
        ariaStale: '余额可能不是最新：{amount}。点击重试。',
        ariaSignedOut: '未登录，点击重新检查。',
        recoveredHint: '已自动重试恢复',
        lastUpdated: '更新于 {time}',
        refreshHint: '回复结束时立即刷新 · 前台每 {seconds} 秒更新 · 可点击刷新',
        pollHint: '前台每 {seconds} 秒更新 · 可点击刷新',
      },
    };

    const CSS = `
/* The account launcher and the balance share the host's flex row. */
.dshbw-root[data-inline] { flex: 0 1 auto; max-width: 52%; align-self: center; }
:has(> .dshbw-root[data-inline]) > :first-child { min-width: 0; flex: 1 1 0; }
.dshbw-root {
  display: flex; min-width: 0; max-width: 100%; margin-inline-start: auto;
  align-items: center; padding-inline-end: var(--dsh-sidebar-paint-inset, 6px);
  box-sizing: border-box;
}
.dshbw-root[data-wide="false"] { padding: 0; margin: 0 auto; }
.dshbw-card, .dshbw-rail {
  --accent: var(--dsw-alias-brand-primary, #416eff);
  display: flex; align-items: center; justify-content: center; gap: 5px;
  min-width: 0; max-width: 100%; height: 32px; padding: 0 9px;
  border: 0; border-radius: var(--dsw-radius-md, 8px); cursor: pointer;
  background: transparent; color: var(--dsw-alias-label-secondary, inherit);
  line-height: 18px; font-family: inherit; font-size: 13px;
  font-weight: 500; font-variant-numeric: tabular-nums;
  transition: color .16s, background-color .16s;
}
.dshbw-rail { width: 36px; height: 36px; padding: 0; }
:is(.dshbw-card,.dshbw-rail):hover {
  background-color: color-mix(in srgb, var(--accent) 8%, transparent); color: var(--accent);
}
:is(.dshbw-card,.dshbw-rail):focus-visible { outline: 2px solid var(--accent); }
:is(.dshbw-card,.dshbw-rail):is([data-state="stale"],[data-state="error"]) {
  color: var(--dsw-alias-state-error-primary, #c34e32);
}
.dshbw-refresh { display: flex; flex: none; }
.dshbw-refresh[data-done] { color: var(--accent); }
.dshbw-amount, .dshbw-message { white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.dshbw-amount[data-stale] { text-decoration: underline dotted; text-underline-offset: 3px; }
.dshbw-amountPart + .dshbw-amountPart::before { content: ' · '; }
.dshbw-skeleton { display: block; width: 40px; height: 6px; border-radius: 4px; background: currentColor; opacity: .15; }
.dshbw-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); }
@media (prefers-reduced-motion: no-preference) {
  .dshbw-refresh[data-busy] { animation: dshbw-spin 1s linear infinite; }
  @keyframes dshbw-spin { to { transform: rotate(360deg); } }
}
`;

    const DECIMAL_PATTERN = /^([+-]?)(\d*)(?:\.(\d*))?(?:[eE]([+-]?\d+))?$/;
    const MAX_DECIMAL_EXPONENT = 10000;

    /** Parse a server-validated decimal without ever passing money through Number. */
    function parseDecimal(text) {
      if (typeof text !== 'string') return null;
      const match = DECIMAL_PATTERN.exec(text.trim());
      if (!match) return null;
      const whole = match[2] || '';
      const fraction = match[3] || '';
      if (whole === '' && fraction === '') return null;
      const exponent = Number(match[4] || '0') - fraction.length;
      if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > MAX_DECIMAL_EXPONENT) return null;
      let digits = (whole + fraction).replace(/^0+(?=\d)/, '');
      if (digits === '') digits = '0';
      let integer = BigInt(digits);
      if (match[1] === '-') integer = -integer;
      return { integer, exponent };
    }

    function powerOfTen(exponent) {
      return 10n ** BigInt(exponent);
    }

    function addDecimals(left, right) {
      const exponent = Math.min(left.exponent, right.exponent);
      return {
        integer: left.integer * powerOfTen(left.exponent - exponent)
          + right.integer * powerOfTen(right.exponent - exponent),
        exponent,
      };
    }

    function sumWallets(wallets) {
      const totals = new Map();
      if (!Array.isArray(wallets)) return null;
      for (const wallet of wallets) {
        if (!wallet || (wallet.currency !== 'CNY' && wallet.currency !== 'USD')) return null;
        const value = parseDecimal(wallet.balance);
        if (value === null) return null;
        const previous = totals.get(wallet.currency);
        totals.set(wallet.currency, previous === undefined ? value : addDecimals(previous, value));
      }
      return totals;
    }

    function formatAmount(decimal, currency) {
      if (decimal === null) return '';
      const symbol = currency === 'USD' ? '$' : currency === 'CNY' ? '¥' : `${currency} `;
      if (decimal.integer === 0n) return `${symbol}0.00`;

      const negative = decimal.integer < 0n;
      const magnitude = negative ? -decimal.integer : decimal.integer;
      const shift = decimal.exponent + 2;
      let cents;
      if (shift >= 0) {
        cents = magnitude * powerOfTen(shift);
      } else {
        const divisor = powerOfTen(-shift);
        const quotient = magnitude / divisor;
        const remainder = magnitude % divisor;
        // Platform Web truncates positive cents and rounds negative cents away
        // from zero; a negative sub-cent balance never displays as zero.
        cents = negative && remainder * 2n >= divisor ? quotient + 1n : quotient;
      }
      if (negative && cents === 0n) cents = 1n;
      if (!negative && cents === 0n) return `<${symbol}0.01`;

      const major = (cents / 100n).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',');
      const minor = (cents % 100n).toString().padStart(2, '0');
      return `${negative ? '-' : ''}${symbol}${major}.${minor}`;
    }

    /** Turn one ready balance payload into compact display strings. */
    function summarizeBalance(balance) {
      const normal = sumWallets(balance.value);
      const bonus = sumWallets(balance.bonusWallets);
      if (normal === null || bonus === null) return null;
      const totals = new Map(normal);
      for (const [currency, value] of bonus) {
        const previous = totals.get(currency);
        totals.set(currency, previous === undefined ? value : addDecimals(previous, value));
      }
      if (totals.size === 0) totals.set('CNY', { integer: 0n, exponent: -2 });
      const rank = currency => currency === 'CNY' ? 0 : currency === 'USD' ? 1 : 2;
      const entries = Array.from(totals.entries()).sort((a, b) => rank(a[0]) - rank(b[0]));
      const amounts = entries.map(([currency, value]) => ({
        currency,
        text: formatAmount(value, currency),
      }));
      const bonusText = Array.from(bonus.entries())
        .filter(([, value]) => value.integer > 0n)
        .sort((a, b) => rank(a[0]) - rank(b[0]))
        .map(([currency, value]) => formatAmount(value, currency))
        .join(' · ');
      return {
        amounts,
        text: amounts.map(part => part.text).join(' · '),
        bonus: bonusText === '' ? null : bonusText,
      };
    }

    function localTime(updatedAt, locale) {
      if (!updatedAt) return '';
      try {
        return new Intl.DateTimeFormat(locale, {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        }).format(new Date(updatedAt));
      } catch (_error) {
        return '';
      }
    }

    function readMetadata(ctx) {
      const locale = ctx.locale.getSnapshot().active;
      try {
        const metadata = ctx.get('accountUi')?.clientMetadata?.(locale);
        if (metadata) return metadata;
      } catch { warnOnce('metadata fallback'); }
      const env = typeof globalThis.process === 'object' && globalThis.process !== null
        ? globalThis.process.env
        : undefined;
      return {
        version: (env && env.DSH_CLIENT_VERSION) || '0.0.0',
        locale,
        timezoneOffsetSeconds: -new Date().getTimezoneOffset() * 60,
      };
    }

    function WalletGlyph({ size = 19 }) {
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M5.2 8.6V7.8a2.6 2.6 0 0 1 2.6-2.6h8.4a2.6 2.6 0 0 1 2.6 2.6v.8' }),
      h('rect', { x: 4.4, y: 8.6, width: 15.2, height: 11, rx: 3 }),
      h('path', { d: 'M19.6 11.6h-3.8a2.2 2.2 0 0 0 0 4.4h3.8' }),
      h('circle', { cx: 15.9, cy: 13.8, r: 0.85, fill: 'currentColor', stroke: 'none' }));
    }

    function RefreshGlyph() {
      return h('svg', {
        width: 15,
        height: 15,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.9,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M20.4 12a8.4 8.4 0 1 1-2.46-5.94' }),
      h('path', { d: 'M20.4 3.8v5.8h-5.8' }));
    }

    function CheckGlyph() {
      return h('svg', {
        width: 15,
        height: 15,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2.1,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
      },
      h('path', { d: 'M5 12.5l4.3 4.3L19 7' }));
    }

    function createBalanceWidget(ctx, refreshRef) {
      return function BalanceWidget({ wide, t, inline }) {
        const [pollOnly, setPollOnly] = useState(false);
        const cancelWait = useRef(null);
        const [phase, setPhase] = useState('loading');
        const [data, setData] = useState(null);
        const [updatedAt, setUpdatedAt] = useState(0);
        const [spinning, setSpinning] = useState(false);
        const [confirmed, setConfirmed] = useState(false);
        const [liveMessage, setLiveMessage] = useState('');
        const [recovered, setRecovered] = useState(false);
        const mounted = useRef(false);
        const pending = useRef(null);
        const queued = useRef(false);
        const confirmNext = useRef(false);
        const confirmTimer = useRef(null);
        const lastReadyAnnouncement = useRef(null);
        const failures = useRef(0);
        const retryTimer = useRef(null);

        const load = useCallback((trigger = 'auto') => {
          if (trigger === 'reset') {
            setData(null);
            setUpdatedAt(0);
            setPhase('loading');
            setLiveMessage('');
            setConfirmed(false);
            confirmNext.current = false;
            failures.current = 0;
          }
          const manual = trigger === 'manual';
          const fresh = manual || trigger === 'fresh' || trigger === 'reset';
          if (fresh && retryTimer.current !== null) {
            window.clearTimeout(retryTimer.current);
            retryTimer.current = null;
          }
          if (manual) {
            confirmNext.current = true;
            setConfirmed(false);
            setRecovered(false);
            setSpinning(true);
            // An explicit click reports its own failure immediately instead of
            // hiding the first failure behind the automatic retry threshold.
            failures.current = Math.max(failures.current, FAILURES_BEFORE_WARNING - 1);
            // Clear first so an identical repeated success is still a new
            // live-region mutation and gets announced again.
            setLiveMessage('');
            if (confirmTimer.current !== null) {
              window.clearTimeout(confirmTimer.current);
              confirmTimer.current = null;
            }
          }
          if (pending.current !== null) {
            // A poll already in flight must not swallow a manual click or an
            // account/settings refresh. Fetch once more after it settles.
            if (fresh) queued.current = true;
            return pending.current;
          }
          let request;
          request = (async () => {
            while (true) {
              let outcome;
              let deadline;
              try {
                if (typeof ctx.remote.account?.getBalance !== 'function') {
                  warnOnce('missing account/getBalance');
                  throw new Error('Balance service unavailable');
                }
                const query = ctx.remote.account.getBalance(readMetadata(ctx));
                const result = await Promise.race([query, new Promise((_, reject) => {
                  cancelWait.current = () => reject(new Error('Unmounted'));
                  deadline = window.setTimeout(() => {
                    warnOnce('account/getBalance timed out');
                    reject(new Error('Timeout'));
                  }, 12000);
                })]);
                if (!result || result.ok !== true) {
                  outcome = { kind: 'error' };
                } else if (result.value === null) {
                  outcome = { kind: 'signed-out' };
                } else if (result.value?.status !== 'ready') {
                  if (result.value?.status !== 'failed') warnOnce('unknown balance response');
                  outcome = { kind: 'error' };
                } else {
                  const summary = summarizeBalance(result.value);
                  if (!summary) warnOnce('unknown wallet format');
                  outcome = summary === null ? { kind: 'error' } : { kind: 'ready', data: summary };
                }
              } catch (_error) {
                outcome = { kind: 'error' };
              } finally {
                window.clearTimeout(deadline);
                cancelWait.current = null;
              }
              if (!mounted.current) return;
              if (queued.current) {
                // A newer trigger superseded this response; never commit it.
                queued.current = false;
                continue;
              }
              setSpinning(false);
              if (outcome.kind === 'ready') {
                setRecovered(failures.current > 0);
                failures.current = 0;
                if (retryTimer.current !== null) {
                  window.clearTimeout(retryTimer.current);
                  retryTimer.current = null;
                }
                setData(outcome.data);
                setUpdatedAt(Date.now());
                setPhase('ready');
                if (confirmNext.current) {
                  confirmNext.current = false;
                  setConfirmed(true);
                  if (confirmTimer.current !== null) window.clearTimeout(confirmTimer.current);
                  confirmTimer.current = window.setTimeout(() => {
                    confirmTimer.current = null;
                    if (mounted.current) setConfirmed(false);
                  }, 1800);
                }
              } else if (outcome.kind === 'signed-out') {
                confirmNext.current = false;
                setConfirmed(false);
                setRecovered(false);
                failures.current = 0;
                if (retryTimer.current !== null) {
                  window.clearTimeout(retryTimer.current);
                  retryTimer.current = null;
                }
                setData(null);
                setUpdatedAt(0);
                setPhase('signed-out');
              } else {
                confirmNext.current = false;
                setConfirmed(false);
                setRecovered(false);
                failures.current += 1;
                // A single transient miss is retried quietly. Only consecutive
                // failures (or an explicit manual attempt) surface the warning.
                if (failures.current >= FAILURES_BEFORE_WARNING) setPhase('error');
                if (retryTimer.current !== null) window.clearTimeout(retryTimer.current);
                const delay = Math.min(
                  RETRY_MAX_MS,
                  RETRY_BASE_MS * 2 ** Math.min(failures.current - 1, 5),
                );
                retryTimer.current = window.setTimeout(() => {
                  retryTimer.current = null;
                  if (!mounted.current) return;
                  if (document.visibilityState === 'visible' && document.hasFocus()) void load('auto');
                }, delay);
              }
              break;
            }
          })();
          pending.current = request;
          void request.finally(() => {
            if (pending.current === request) pending.current = null;
            if (mounted.current) setSpinning(false);
          });
          return request;
        }, []);

        useEffect(() => {
          mounted.current = true;
          refreshRef.current = load;
          void load('auto');

          const autoRefresh = () => {
            if (document.visibilityState === 'visible' && document.hasFocus() && retryTimer.current === null) {
              void load('auto');
            }
          };
          const timer = window.setInterval(autoRefresh, REFRESH_INTERVAL_MS);
          // A run may already be in progress when this widget mounts.
          const finished = new Set();
          const offStatus = subscribe(ctx.remote, 'api-session/status', (id, running) => {
            if (!mounted.current) return;
            if (running) {
              finished.delete(id);
            } else if (running === false && !finished.has(id)) {
              finished.add(id);
              void load('fresh');
            }
          });
          setPollOnly(!offStatus);
          const offRemoved = offStatus && subscribe(ctx.remote, 'api-session/removed', id => {
            finished.delete(id);
          });
          const onFocus = () => { if (document.visibilityState === 'visible') void load('auto'); };
          const onOnline = () => {
            if (document.visibilityState === 'visible' && document.hasFocus()) void load('auto');
          };
          const onVisibility = () => { if (document.visibilityState === 'visible') void load('auto'); };
          window.addEventListener('focus', onFocus);
          window.addEventListener('online', onOnline);
          document.addEventListener('visibilitychange', onVisibility);

          return () => {
            mounted.current = false;
            window.clearInterval(timer);
            cancelWait.current?.();
            offStatus?.();
            offRemoved?.();
            window.removeEventListener('focus', onFocus);
            window.removeEventListener('online', onOnline);
            document.removeEventListener('visibilitychange', onVisibility);
            if (confirmTimer.current !== null) {
              window.clearTimeout(confirmTimer.current);
              confirmTimer.current = null;
            }
            if (retryTimer.current !== null) {
              window.clearTimeout(retryTimer.current);
              retryTimer.current = null;
            }
            if (refreshRef.current === load) refreshRef.current = null;
          };
        }, [load]);

        const state = phase === 'error' ? (data ? 'stale' : 'error') : phase;
        const busy = phase === 'loading' || spinning;
        const locale = ctx.locale.getSnapshot().active;
        const time = localTime(updatedAt, locale);
        const amount = data ? data.text : '';
        let ariaLabel;
        let readyAnnouncement = '';
        let successAnnouncement = '';
        let otherAnnouncement = '';
        if (state === 'ready') {
          const readyLabel = data && data.bonus
            ? t('ariaReadyBonus', { amount, bonus: data.bonus })
            : t('ariaReady', { amount });
          readyAnnouncement = readyLabel;
          successAnnouncement = data && data.bonus
            ? t('refreshSuccessBonus', { amount, bonus: data.bonus })
            : t('refreshSuccess', { amount });
          ariaLabel = confirmed ? successAnnouncement : readyAnnouncement;
        } else if (state === 'stale') {
          ariaLabel = t('ariaStale', { amount });
          otherAnnouncement = ariaLabel;
        } else if (state === 'error') {
          ariaLabel = t('ariaError');
          otherAnnouncement = ariaLabel;
        } else if (state === 'signed-out') {
          ariaLabel = t('ariaSignedOut');
          otherAnnouncement = t('signedOut');
        } else {
          ariaLabel = t('ariaLoading');
        }

        // Announce success through the explicit live region too; after the
        // visual check fades, keep that message until a different result
        // arrives so resetting the timer does not announce the balance twice.
        useEffect(() => {
          if (state === 'ready') {
            if (confirmed) {
              lastReadyAnnouncement.current = readyAnnouncement;
              setLiveMessage(previous => previous === successAnnouncement ? previous : successAnnouncement);
            } else if (lastReadyAnnouncement.current !== readyAnnouncement) {
              lastReadyAnnouncement.current = readyAnnouncement;
              setLiveMessage(previous => previous === readyAnnouncement ? previous : readyAnnouncement);
            }
            return;
          }
          lastReadyAnnouncement.current = null;
          setLiveMessage(previous => previous === otherAnnouncement ? previous : otherAnnouncement);
        }, [state, confirmed, readyAnnouncement, successAnnouncement, otherAnnouncement]);

        const tip = [t('label')];
        const hint = t(pollOnly ? 'pollHint' : 'refreshHint', { seconds: REFRESH_SECONDS });
        if (state === 'ready') {
          tip.push(amount, hint);
          if (data && data.bonus) tip.push(`${t('bonus')} ${data.bonus}`);
          if (recovered) tip.push(t('recoveredHint'));
          if (time) tip.push(t('lastUpdated', { time }));
        } else if (state === 'stale') {
          tip.push(ariaLabel, hint);
          if (time) tip.push(t('lastUpdated', { time }));
        } else if (state === 'error') {
          tip.push(ariaLabel, hint);
        } else {
          tip.push(ariaLabel);
        }
        const title = tip.join('\n');

        const style = h('style', { 'data-dsw-balance-widget': '' }, CSS);
        const live = h('span', {
          className: 'dshbw-sr',
          role: 'status',
          'aria-live': 'polite',
          'aria-atomic': 'true',
        }, liveMessage);

        const click = () => { void load('manual'); };

        if (!wide) {
          return h(React.Fragment, null,
            h('div', { className: 'dshbw-root', 'data-wide': 'false' },
              style,
              h('button', {
                type: 'button',
                className: 'dshbw-rail',
                'data-state': state,
                'data-busy': busy ? 'true' : undefined,
                'data-done': confirmed ? 'true' : undefined,
                'aria-label': ariaLabel,
                'aria-busy': busy ? 'true' : undefined,
                title,
                onClick: click,
              },
              confirmed ? h(CheckGlyph) : h(WalletGlyph, { size: 18 })),
              live));
        }

        const content = [];
        if (state === 'ready' || state === 'stale') {
          content.push(h('span', {
            key: 'amount',
            className: 'dshbw-amount',
            'data-stale': state === 'stale' ? 'true' : undefined,
          }, ...(data && Array.isArray(data.amounts)
            ? data.amounts.map(part => h('span', {
              key: part.currency,
              className: 'dshbw-amountPart',
            }, part.text))
            : [h('span', { key: 'amount', className: 'dshbw-amountPart' }, amount)])));
        } else if (state === 'signed-out') {
          content.push(h('span', { key: 'message', className: 'dshbw-message' }, t('signedOut')));
        } else if (state === 'error') {
          content.push(h('span', { key: 'message', className: 'dshbw-message' }, t('unavailable')));
        } else {
          content.push(h('span', { key: 'skeleton', className: 'dshbw-amount', 'aria-hidden': 'true' },
            h('span', { className: 'dshbw-skeleton' })));
        }

        return h(React.Fragment, null,
          h('div', { className: 'dshbw-root', 'data-wide': 'true', 'data-inline': inline || undefined },
            style,
            h('button', {
              type: 'button',
              className: 'dshbw-card',
              'data-state': state,
              'aria-label': ariaLabel,
              'aria-busy': busy ? 'true' : undefined,
              title,
              onClick: click,
            },
            h('span', {
              className: 'dshbw-refresh',
              'data-busy': busy ? 'true' : undefined,
              'data-done': confirmed ? 'true' : undefined,
              'aria-hidden': true,
            }, confirmed ? h(CheckGlyph) : busy ? h(RefreshGlyph) : h(WalletGlyph, { size: 17 })),
            ...content),
            live));
      };
    }

    // Search only the local sidebar footer. Never attach to an unrelated menu.
    function locateAccount(scope) {
      const known = scope.querySelector('[class*="_settingsArea"] [class*="_triggerRow"]');
      const buttons = scope.querySelectorAll('button[data-signed-out][aria-haspopup="menu"], button[aria-haspopup="menu"]:has([data-avatar-status])');
      const row = known || (buttons.length === 1 && buttons[0].parentElement);
      if (!row || row === scope || row.closest('button, a, [role="button"]')) return null;
      const style = getComputedStyle(row);
      if (!style.display.endsWith('flex') || style.flexDirection !== 'row') return null;
      return row;
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.account', 'remoteAccess'],
      apply(ctx) {
        try {
          const version = readMetadata(ctx)?.version;
          if (typeof version === 'string' && /^\d+\.\d+\.\d+[\w.+-]*$/.test(version)) hostVersion = version;
        } catch { warnOnce('version unavailable'); }
        if (!hostVersion.startsWith('0.4.')) warnOnce('unverified host version');
        if (!ctx.slots?.inject || !ctx.slots?.register || !ctx.remoteAccess?.whenAccess) {
          warnOnce('required sidebar or access service unavailable');
          return;
        }
        ctx.effect(() => ctx.locale.register(NS, LOCALES), 'balance-widget: dictionaries');
        const t = ctx.locale.bind(NS);
        const refreshRef = { current: null };
        const BalanceWidget = createBalanceWidget(ctx, refreshRef);

        let createPortal;
        try { createPortal = require('react-dom').createPortal; }
        catch { warnOnce('portal unavailable'); }

        class BalanceBoundary extends React.Component {
          state = { failed: false };
          static getDerivedStateFromError() { return { failed: true }; }
          componentDidCatch() { warnOnce('widget render failed'); }
          render() { return this.state.failed ? null : this.props.children; }
        }
        function AccountBalance(props) {
          const marker = useRef(null);
          const [row, setRow] = useState(undefined);
          React.useLayoutEffect(() => {
            if (!props.wide) return;
            const anchor = marker.current;
            const footer = anchor?.closest('[class*="_footArea"]')
              || anchor?.closest('[class*="_footerActions"]')?.parentElement
              || anchor?.parentElement?.parentElement?.parentElement;
            if (!footer || footer === document.body || typeof createPortal !== 'function') {
              warnOnce('using footer slot');
              setRow(null);
              return;
            }
            const locate = () => {
              let target = null;
              try { target = locateAccount(footer); } catch { warnOnce('account lookup failed'); }
              if (!target) warnOnce('using footer slot');
              setRow(target);
            };
            locate();
            if (typeof MutationObserver !== 'function') return;
            const observer = new MutationObserver(locate);
            observer.observe(footer, { childList: true, subtree: true, attributes: true,
              attributeFilter: ['class', 'data-signed-out', 'aria-haspopup'] });
            return () => observer.disconnect();
          }, [props.wide]);
          const inline = Boolean(props.wide && row?.isConnected && createPortal);
          const widget = h(BalanceWidget, { ...props, inline });
          return h(React.Fragment, null,
            h('span', { hidden: true, ref: marker }),
            props.wide && row === undefined ? null : inline ? createPortal(widget, row) : widget);
        }

        ctx.on('account-ui/change', (_, reset) => refreshRef.current?.(reset ? 'reset' : 'fresh'));
        ctx.on('account-ui/refresh', () => refreshRef.current?.('fresh'));

        ctx.remoteAccess.whenAccess('account/getBalance', () =>
          ctx.slots.inject('sidebar.footer.action', () => ctx.slots.register({
            name: 'sidebar.footer.action',
            id: 'balance-widget',
            order: 20,
            locale: NS,
            label: () => t('label'),
          }, props => h(BalanceBoundary, null, h(AccountBalance, props)))));
      },
    };
  },
});

