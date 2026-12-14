/**
 * Browser half of the context handoff guard bundle.
 *
 * It registers a compact split control in `conversation.session.header.actions`
 * — the session header, beside the title: the label part toggles the guard for
 * this session, the chevron opens the settings panel (trigger mode, threshold,
 * live occupancy).
 *
 * Every change is a Host operation, not local state: the control executes the
 * `/handoff` command through the typed Remote (`ctx.remote.commands.execute`)
 * and then renders whatever the `contextHandoffGuard` projection reports. That
 * keeps one implementation of the rules on the Host and makes the control
 * replay-safe across reload, resume, and fork.
 *
 * @module dsh-context-handoff-guard/client
 */

window.__ModuleLoader__.load({
	id: 'dsh-context-handoff-guard',
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' });

		const React = require('react');
		const ReactDOM = require('react-dom');

		const h = React.createElement;
		const PACKAGE = 'dsh-context-handoff-guard';
		const NS = 'context-handoff-guard';
		const SLOT = 'conversation.session.header.actions';
		const PROJECTION = 'contextHandoffGuard';
		const PRESSURE = 'contextPressure';
		const STYLE_ID = PACKAGE + '/styles.css';
		const MIN_THRESHOLD = 10;
		const MAX_THRESHOLD = 99;
		const DEFAULT_VIEW = Object.freeze({
			enabled: false,
			mode: 'threshold',
			threshold: 90,
			compactionCount: 0,
			reminderCount: 0,
		});

		/** Trigger modes in display order: [value, locale key]. */
		const MODES = [
			['threshold', 'mode.threshold'],
			['compaction', 'mode.compaction'],
			['both', 'mode.both'],
		];

		const en = {
			'trigger.label': 'Handoff',
			'trigger.turnOn': 'Turn on the context handoff guard for this session',
			'trigger.turnOff': 'Turn off the context handoff guard for this session',
			'trigger.aria.on': 'Context handoff guard is on for this session. Press to turn it off.',
			'trigger.aria.off': 'Context handoff guard is off for this session. Press to turn it on.',
			'trigger.settings': 'Context handoff guard settings',
			'panel.title': 'Context handoff guard',
			'panel.hint':
				'For this session only. When it fires, the model is told to stop, write a handoff document, and answer with a continuation prompt you can paste into a new session.',
			'switch.label': 'Remind this session to hand off',
			'panel.trigger': 'Remind me',
			'mode.threshold': 'At a percentage',
			'mode.compaction': 'On first compaction',
			'mode.both': 'Either one',
			'panel.threshold': 'Threshold',
			'panel.status': 'Context {percent}% · compactions {count} · reminders {reminders}',
			'panel.status.nopercent':
				'Context usage not reported yet · compactions {count} · reminders {reminders}',
			'panel.status.pending': 'Saving…',
			'panel.status.nosession': 'Waiting for this session’s guard state…',
			'panel.note':
				'Threshold reminders repeat once per context episode. The compaction trigger fires once, on the next compaction after you arm it.',
			'error.rpc': 'The Host refused the command: {message}',
			'error.unknown': 'The Host does not know /handoff. Is the Host half of the plugin installed and enabled?',
			'error.failed': 'The command failed.',
			'error.threshold': 'Choose a whole number from {min} to {max}.',
		};

		const fa = {
			'trigger.label': 'تحویل',
			'trigger.turnOn': 'روشن کردن یادآور تحویل بافتار برای این نشست',
			'trigger.turnOff': 'خاموش کردن یادآور تحویل بافتار برای این نشست',
			'trigger.aria.on': 'یادآور تحویل بافتار برای این نشست روشن است. برای خاموش کردن فشار دهید.',
			'trigger.aria.off': 'یادآور تحویل بافتار برای این نشست خاموش است. برای روشن کردن فشار دهید.',
			'trigger.settings': 'تنظیمات یادآور تحویل بافتار',
			'panel.title': 'یادآور تحویل بافتار',
			'panel.hint':
				'فقط برای همین نشست. وقتی فعال شود، به مدل گفته می‌شود کار را متوقف کند، سند تحویل بنویسد و پرامپت ادامه‌دهنده‌ای بدهد که بتوانید در نشست جدید بچسبانید.',
			'switch.label': 'یادآوری تحویل در این نشست',
			'panel.trigger': 'زمان یادآوری',
			'mode.threshold': 'درصد مشخص',
			'mode.compaction': 'اولین فشرده‌سازی',
			'mode.both': 'هر کدام',
			'panel.threshold': 'درصد',
			'panel.status': 'بافتار: {percent}% · فشرده‌سازی: {count} · یادآوری: {reminders}',
			'panel.status.nopercent':
				'مصرف بافتار گزارش نشده · فشرده‌سازی: {count} · یادآوری: {reminders}',
			'panel.status.pending': 'در حال ذخیره…',
			'panel.status.nosession': 'در انتظار وضعیت یادآور این نشست…',
			'panel.note':
				'یادآوری درصدی در هر دورهٔ بافتار یک بار تکرار می‌شود. یادآور فشرده‌سازی یک بار، در نخستین فشرده‌سازی پس از روشن کردن، اجرا می‌شود.',
			'error.rpc': 'میزبان دستور را نپذیرفت: {message}',
			'error.unknown': 'میزبان دستور /handoff را نمی‌شناسد. آیا نیمهٔ میزبانِ افزونه نصب و فعال است؟',
			'error.failed': 'دستور ناموفق بود.',
			'error.threshold': 'یک عدد صحیح از {min} تا {max} انتخاب کنید.',
		};

		// Theme tokens only, so both palettes work. The header control mirrors the
		// host's compact header buttons; the panel mirrors the host's menu surface
		// (stroke-only elevation, `--dsw-specific-menu`, menu backdrop filter).
		const css = [
			'.dsh-hg-split{display:inline-flex;align-items:stretch;height:26px;overflow:hidden;',
			'border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);',
			'background:transparent;color:var(--dsw-alias-label-secondary);',
			'font-size:11px;font-weight:700;line-height:1;',
			'transition:background-color .12s ease,border-color .12s ease,color .12s ease;}',
			'@media (hover: hover){',
			'.dsh-hg-split:hover{background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);}',
			'}',
			'.dsh-hg-split[data-active="true"]{border-color:var(--dsw-alias-label-primary);',
			'background:var(--dsw-alias-interactive-bg-hover-accent);color:var(--dsw-alias-label-primary);}',
			'.dsh-hg-main{display:inline-flex;align-items:center;gap:6px;padding:0 6px 0 9px;',
			'border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;}',
			'.dsh-hg-main:disabled{opacity:.6;cursor:default;}',
			'.dsh-hg-expand{display:inline-flex;align-items:center;justify-content:center;width:19px;',
			'padding:0;border:0;border-inline-start:1px solid var(--dsw-alias-border-l2);',
			'background:transparent;color:var(--dsw-alias-label-tertiary);cursor:pointer;}',
			'.dsh-hg-expand:hover{color:var(--dsw-alias-label-primary);}',
			'.dsh-hg-main:focus-visible,.dsh-hg-expand:focus-visible{',
			'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));',
			'outline-offset:-2px;}',
			'.dsh-hg-chevron{width:0;height:0;border-inline:3.5px solid transparent;',
			'border-top:4px solid currentColor;transition:transform .12s ease;}',
			'.dsh-hg-expand[aria-expanded="true"] .dsh-hg-chevron{transform:rotate(180deg);}',
			'.dsh-hg-dot{width:6px;height:6px;border-radius:50%;box-sizing:border-box;flex:none;',
			'border:1.5px solid currentColor;background:transparent;}',
			'.dsh-hg-split[data-active="true"] .dsh-hg-dot{background:currentColor;}',
			'.dsh-hg-panel{position:fixed;z-index:1100;box-sizing:border-box;text-align:start;',
			'display:flex;flex-direction:column;gap:10px;padding:12px;',
			'border-radius:var(--dsw-radius-lg,12px);',
			'background:var(--dsw-specific-menu, var(--dsw-alias-bg-base,#fff));',
			'border:0;--dsw-elevation-stroke-color:var(--dsw-alias-border-l1);',
			'box-shadow:var(--dsw-elevation-prominent);',
			'backdrop-filter:var(--dsw-menu-backdrop-filter);',
			'--dsh-scrollbar-thumb:var(--dsw-alias-scrollbar-bg-l2);',
			'--dsh-scrollbar-thumb-hover:var(--dsw-alias-scrollbar-hover-l2);',
			'overflow:hidden auto;',
			'color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}',
			'.dsh-hg-panel[data-pending="true"]{cursor:progress;}',
			'.dsh-hg-panel[data-pending="true"] .dsh-hg-hint{opacity:.65;}',
			'.dsh-hg-head{display:flex;align-items:center;gap:10px;}',
			'.dsh-hg-title{flex:1 1 auto;color:var(--dsw-alias-label-primary);font-weight:600;font-size:12.5px;}',
			'.dsh-hg-hint{margin:0;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:16px;}',
			'.dsh-hg-field{display:flex;flex-direction:column;gap:6px;}',
			'.dsh-hg-label{color:var(--dsw-alias-label-tertiary);font-size:11.5px;font-weight:600;}',
			'.dsh-hg-seg{display:flex;gap:3px;padding:3px;border-radius:var(--dsw-radius-md,8px);',
			'background:var(--dsw-alias-interactive-bg-hover);}',
			'.dsh-hg-seg>button{flex:1 1 0;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);',
			'font:inherit;font-size:11.5px;line-height:16px;padding:4px 6px;cursor:pointer;white-space:nowrap;',
			'overflow:hidden;text-overflow:ellipsis;border-radius:calc(var(--dsw-radius-md,8px) - 3px);}',
			'.dsh-hg-seg>button[aria-pressed="true"]{background:var(--dsw-alias-bg-base);',
			'color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(0,0,0,.12);}',
			'.dsh-hg-seg>button:disabled{opacity:.55;cursor:default;}',
			'.dsh-hg-seg>button:focus-visible,.dsh-hg-number input:focus-visible{',
			'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));',
			'outline-offset:1px;}',
			'.dsh-hg-row{display:flex;align-items:center;gap:8px;}',
			'.dsh-hg-number{display:inline-flex;align-items:center;gap:2px;padding:2px 8px;',
			'border:1px solid var(--dsw-alias-border-l2);border-radius:var(--dsw-radius-sm,6px);',
			'background:var(--dsw-alias-bg-base);}',
			'.dsh-hg-number>input{width:42px;border:0;background:transparent;padding:0;font:inherit;',
			'font-variant-numeric:tabular-nums;text-align:right;color:var(--dsw-alias-label-primary);}',
			'.dsh-hg-number>input:focus{outline:none;}',
			'.dsh-hg-number>input:disabled{opacity:.55;}',
			'.dsh-hg-number>span{color:var(--dsw-alias-label-tertiary);}',
			'.dsh-hg-status{color:var(--dsw-alias-label-tertiary);font-size:11px;font-variant-numeric:tabular-nums;}',
			'.dsh-hg-error{color:var(--dsw-alias-state-error-primary);font-size:11px;line-height:16px;}',
			'.dsh-hg-note{border-top:1px solid var(--dsw-alias-border-l1);padding-top:8px;',
			'color:var(--dsw-alias-label-tertiary);font-size:11px;line-height:16px;}',
			'.dsh-hg-switch{width:34px;height:20px;flex:none;position:relative;padding:0;cursor:pointer;',
			'border-radius:999px;border:1px solid var(--dsw-alias-border-l3);',
			'background:var(--dsw-alias-interactive-bg-hover);',
			'transition:background-color .12s ease,border-color .12s ease;}',
			'.dsh-hg-switch[data-on="true"]{background:var(--dsw-alias-state-business-primary);',
			'border-color:var(--dsw-alias-state-business-primary);}',
			'.dsh-hg-switch:disabled{opacity:.6;cursor:default;}',
			'.dsh-hg-switch:focus-visible{',
			'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));',
			'outline-offset:2px;}',
			'.dsh-hg-knob{position:absolute;top:2px;left:2px;width:14px;height:14px;border-radius:50%;',
			'background:var(--dsw-alias-bg-base);box-shadow:0 1px 2px rgba(0,0,0,.24);',
			'transition:transform .12s ease;}',
			'.dsh-hg-switch[data-on="true"] .dsh-hg-knob{transform:translateX(16px);}',
			'@media (prefers-reduced-motion: reduce){',
			'.dsh-hg-split,.dsh-hg-chevron,.dsh-hg-switch,.dsh-hg-knob{transition:none;}',
			'}',
		].join('\n');

		/**
		 * Install the panel and button stylesheet once per page.
		 * @returns {() => void} Cleanup that removes the tag.
		 */
		function installStyles() {
			const selector = 'style[data-plugin-css=' + JSON.stringify(STYLE_ID) + ']';
			if (document.querySelector(selector) !== null) return () => {};
			const tag = document.createElement('style');
			tag.dataset.plugin = PACKAGE;
			tag.dataset.pluginCss = STYLE_ID;
			tag.textContent = css;
			document.head.appendChild(tag);
			return () => tag.remove();
		}

		/**
		 * Resolve one session's projection value store, if the session is open.
		 * @param {object} ctx - Client plugin context.
		 * @param {string} sessionId - Session whose binding is read.
		 * @returns {object | undefined} The session's projection store.
		 */
		function projectionsOf(ctx, sessionId) {
			const binding = ctx.sessions.binding(sessionId);
			return binding === undefined ? undefined : binding.session.projections;
		}

		/**
		 * Subscribe to one projection key of one session.
		 * @param {object} ctx - Client plugin context.
		 * @param {string} sessionId - Owning session.
		 * @param {string} key - Projection key.
		 * @returns {unknown} The current value, re-rendering on change.
		 */
		function useProjection(ctx, sessionId, key) {
			const subscribe = React.useCallback(
				(listener) => {
					const store = projectionsOf(ctx, sessionId);
					if (store === undefined) return () => {};
					return store.faceOf(key).subscribe(listener);
				},
				[ctx, sessionId, key],
			);
			const read = React.useCallback(() => {
				const store = projectionsOf(ctx, sessionId);
				return store === undefined ? undefined : store.faceOf(key).getSnapshot();
			}, [ctx, sessionId, key]);
			return React.useSyncExternalStore(subscribe, read, read);
		}

		/**
		 * Occupancy percentage from the token meter's client projection.
		 * @param {unknown} pressure - `contextPressure` value.
		 * @returns {number | null} 0–100, or null while unknown.
		 */
		function percentOf(pressure) {
			if (pressure === null || typeof pressure !== 'object') return null;
			const used = pressure.projectedTokens !== undefined
				? pressure.projectedTokens
				: pressure.pressureTokens;
			const capacity = pressure.contextWindow;
			if (typeof used !== 'number' || typeof capacity !== 'number' || !(capacity > 0)) return null;
			return Math.min(100, Math.round((used / capacity) * 100));
		}

		/**
		 * Viewport-aware placement for the portaled panel: below the trigger when
		 * it fits, otherwise above it, always inside the viewport, with a height
		 * ceiling when the space is short.
		 * @param {HTMLElement | null} trigger - The header control.
		 * @param {number | null} measured - Rendered panel height, when known.
		 * @returns {{left: number, top: number, width: number, maxHeight: number}} Fixed box.
		 */
		function placePanel(trigger, measured) {
			const margin = 8;
			const width = Math.max(180, Math.min(320, window.innerWidth - margin * 2));
			const estimate = measured === null || measured === undefined ? 320 : measured;
			const rect = trigger === null
				? { left: margin, right: margin + width, top: margin, bottom: margin }
				: trigger.getBoundingClientRect();
			const below = rect.bottom + margin;
			const above = rect.top - margin - estimate;
			const top = below + estimate <= window.innerHeight - margin
				? below
				: Math.max(margin, above);
			const left = Math.min(
				Math.max(margin, rect.right - width),
				Math.max(margin, window.innerWidth - width - margin),
			);
			return { left, top, width, maxHeight: Math.max(160, window.innerHeight - top - margin) };
		}

		const inject = ['slots', 'sessions', 'locale', 'remote', 'remote.commands'];

		/**
		 * Mount the header control. Everything the component needs is closed over
		 * this context: locale, the session bindings, and the typed Remote.
		 * @param {object} ctx - Client plugin context.
		 */
		function apply(ctx) {
			ctx.effect(installStyles, 'context-handoff-guard: panel styles');
			ctx.effect(
				() => ctx.locale.register(NS, { en, fa }),
				'context-handoff-guard: dictionaries',
			);

			/**
			 * The session header control and its settings panel.
			 * @param {{sessionId: string}} props - Slot props.
			 * @returns {import('react').ReactElement} The control.
			 */
			function HandoffGuard(props) {
				const { sessionId } = props;
				const [, setLocaleRevision] = React.useState(0);
				React.useEffect(
					() => ctx.locale.subscribe(() => setLocaleRevision((revision) => revision + 1)),
					[],
				);
				const t = ctx.locale.bind(NS);
				// The host sets `lang` but not `dir`; the panel is portaled to the
				// body, so a right-to-left UI language needs its own direction.
				const panelDir = ctx.locale.getSnapshot().active === 'fa' ? 'rtl' : undefined;

				const projection = useProjection(ctx, sessionId, PROJECTION);
				const pressure = useProjection(ctx, sessionId, PRESSURE);
				const known = projection !== null && typeof projection === 'object';
				const state = known ? projection : DEFAULT_VIEW;
				const percent = percentOf(pressure);

				const [open, setOpen] = React.useState(false);
				const [pending, setPending] = React.useState(false);
				const [error, setError] = React.useState(null);
				const [draft, setDraft] = React.useState(String(state.threshold));
				const [box, setBox] = React.useState(null);
				const splitRef = React.useRef(null);
				const panelRef = React.useRef(null);
				const closingRef = React.useRef(false);
				// Callbacks installed in the open effect read these, so typing a
				// threshold after opening cannot be lost to a stale closure.
				const draftRef = React.useRef(draft);
				draftRef.current = draft;
				const thresholdRef = React.useRef(state.threshold);
				thresholdRef.current = state.threshold;
				const openRef = React.useRef(open);
				openRef.current = open;

				const place = React.useCallback(() => {
					const panel = panelRef.current;
					setBox(placePanel(splitRef.current, panel === null ? null : panel.offsetHeight));
				}, []);

				React.useEffect(() => {
					setDraft(String(state.threshold));
				}, [state.threshold]);

				// A recycled entry must never reopen on the previous session's panel.
				React.useEffect(() => {
					setOpen(false);
					setBox(null);
					setError(null);
				}, [sessionId]);

				const run = async (line) => {
					setPending(true);
					setError(null);
					try {
						const result = await ctx.remote.commands.execute(sessionId, line, []);
						if (result === undefined || !result.ok) {
							const message = result === undefined
								? String(line)
								: String(result.error && result.error.message ? result.error.message : line);
							setError(t('error.rpc', { message }));
							if (!openRef.current) setOpen(true);
							return;
						}
						if (result.value === undefined) {
							setError(t('error.unknown'));
							if (!openRef.current) setOpen(true);
							return;
						}
						const outcome = result.value.result;
						if (outcome && outcome.kind === 'error') {
							setError(typeof outcome.text === 'string' && outcome.text !== ''
								? outcome.text
								: t('error.failed'));
							if (!openRef.current) setOpen(true);
						}
					} catch (failure) {
						setError(t('error.rpc', {
							message: failure instanceof Error ? failure.message : String(failure),
						}));
						if (!openRef.current) setOpen(true);
					} finally {
						setPending(false);
					}
				};

				/**
				 * Commit the threshold draft.
				 * @param {boolean} announce - Report an unparsable value to the user.
				 */
				const saveThreshold = (announce) => {
					const value = Number(draftRef.current);
					if (!Number.isInteger(value) || value < MIN_THRESHOLD || value > MAX_THRESHOLD) {
						if (announce) {
							setError(t('error.threshold', { min: MIN_THRESHOLD, max: MAX_THRESHOLD }));
						}
						setDraft(String(thresholdRef.current));
						return;
					}
					if (value === thresholdRef.current) return;
					void run('/handoff threshold ' + String(value));
				};

				/**
				 * Close the panel, saving a valid draft unless the caller cancels.
				 * @param {'save' | 'cancel'} how - Whether the pending threshold applies.
				 */
				const closePanel = (how) => {
					closingRef.current = true;
					if (how === 'save') saveThreshold(false);
					setError(null);
					setBox(null);
					setOpen(false);
				};

				const focusedRef = React.useRef(false);
				React.useEffect(() => {
					if (!open) {
						focusedRef.current = false;
						return
					}
					// A hidden panel cannot take focus, so this waits for placement.
					if (box === null || focusedRef.current) return
					focusedRef.current = true;
					// The panel is portaled to the end of the document, so keyboard
					// focus must move into it; otherwise Tab would walk the whole page.
					const panel = panelRef.current;
					const first = panel === null ? null : panel.querySelector('button:not([disabled]), input:not([disabled])');
					if (first !== null) first.focus({ preventScroll: true });
				}, [open, box]);

				React.useEffect(() => {
					if (!open) return undefined;
					closingRef.current = false;
					place();
					const dismiss = (event) => {
						const current = panelRef.current;
						if (current !== null && current.contains(event.target)) return;
						const split = splitRef.current;
						if (split !== null && split.contains(event.target)) return;
						closePanel('save');
					};
					const onKeyDown = (event) => {
						if (event.key === 'Escape') {
							event.preventDefault();
							closePanel('cancel');
							const split = splitRef.current;
							const expand = split === null ? null : split.querySelector('[data-dsh-handoff-expand]');
							if (expand !== null) expand.focus({ preventScroll: true });
							return;
						}
						if (event.key !== 'Tab') return;
						const current = panelRef.current;
						if (current === null) return;
						const items = Array.from(current.querySelectorAll('button:not([disabled]), input:not([disabled])'));
						if (items.length === 0) return;
						const firstItem = items[0];
						const lastItem = items[items.length - 1];
						const active = document.activeElement;
						if (event.shiftKey) {
							if (active === firstItem || !current.contains(active)) {
								event.preventDefault();
								lastItem.focus();
							}
						} else if (active === lastItem || !current.contains(active)) {
							event.preventDefault();
							firstItem.focus();
						}
					};
					document.addEventListener('pointerdown', dismiss, true);
					document.addEventListener('keydown', onKeyDown);
					window.addEventListener('resize', place);
					window.addEventListener('scroll', place, true);
					return () => {
						document.removeEventListener('pointerdown', dismiss, true);
						document.removeEventListener('keydown', onKeyDown);
						window.removeEventListener('resize', place);
						window.removeEventListener('scroll', place, true);
					};
				}, [open, place]);

				const enabled = state.enabled === true;
				const busy = pending;

				const main = h('button', {
					type: 'button',
					className: 'dsh-hg-main',
					'data-dsh-handoff-main': '',
					'aria-pressed': enabled ? 'true' : 'false',
					title: t(enabled ? 'trigger.turnOff' : 'trigger.turnOn'),
					'aria-label': t(enabled ? 'trigger.aria.on' : 'trigger.aria.off'),
					disabled: busy,
					onClick: () => { void run(enabled ? '/handoff off' : '/handoff on'); },
				},
					h('span', { className: 'dsh-hg-dot', 'aria-hidden': true }),
					h('span', null, t('trigger.label')),
				);

				const expand = h('button', {
					type: 'button',
					className: 'dsh-hg-expand',
					'data-dsh-handoff-expand': '',
					'aria-haspopup': 'dialog',
					'aria-expanded': open ? 'true' : 'false',
					title: t('trigger.settings'),
					'aria-label': t('trigger.settings'),
					onClick: () => {
						if (open) closePanel('save');
						else setOpen(true);
					},
				}, h('span', { className: 'dsh-hg-chevron', 'aria-hidden': true }));

				const split = h('span', {
					ref: splitRef,
					className: 'dsh-hg-split',
					'data-active': enabled ? 'true' : 'false',
				}, main, expand);

				if (!open) return split;

				const status = !known
					? t('panel.status.nosession')
					: busy
						? t('panel.status.pending')
						: percent === null
							? t('panel.status.nopercent', {
								count: state.compactionCount,
								reminders: state.reminderCount,
							})
							: t('panel.status', {
								percent,
								count: state.compactionCount,
								reminders: state.reminderCount,
							});

				const panel = h('div', {
					ref: panelRef,
					className: 'dsh-hg-panel',
					role: 'dialog',
					dir: panelDir,
					'aria-label': t('panel.title'),
					'aria-busy': busy ? 'true' : 'false',
					'data-pending': busy ? 'true' : 'false',
					style: box === null
						? { left: 12, top: 12, width: 320, visibility: 'hidden' }
						: {
							left: box.left + 'px',
							top: box.top + 'px',
							width: box.width + 'px',
							maxHeight: box.maxHeight + 'px',
						},
				},
					h('div', { className: 'dsh-hg-head' },
						h('span', { className: 'dsh-hg-title' }, t('panel.title')),
						h('button', {
							type: 'button',
							role: 'switch',
							className: 'dsh-hg-switch',
							'data-on': enabled ? 'true' : 'false',
							'aria-checked': enabled ? 'true' : 'false',
							'aria-label': t('switch.label'),
							title: t('switch.label'),
							disabled: busy,
							onClick: () => { void run(enabled ? '/handoff off' : '/handoff on'); },
						}, h('span', { className: 'dsh-hg-knob', 'aria-hidden': true })),
					),
					h('p', { className: 'dsh-hg-hint' }, t('panel.hint')),
					h('div', { className: 'dsh-hg-field' },
						h('span', { className: 'dsh-hg-label' }, t('panel.trigger')),
						h('div', { className: 'dsh-hg-seg', role: 'group', 'aria-label': t('panel.trigger') },
							MODES.map(([mode, key]) => h('button', {
								key: mode,
								type: 'button',
								'aria-pressed': state.mode === mode ? 'true' : 'false',
								disabled: busy,
								onClick: () => {
									if (state.mode === mode) return;
									void run('/handoff mode ' + mode);
								},
							}, t(key))),
						),
					),
					h('div', { className: 'dsh-hg-field' },
						h('div', { className: 'dsh-hg-row' },
							h('span', { className: 'dsh-hg-label' }, t('panel.threshold')),
							h('span', { className: 'dsh-hg-number' },
								h('input', {
									type: 'number',
									inputMode: 'numeric',
									min: MIN_THRESHOLD,
									max: MAX_THRESHOLD,
									step: 1,
									value: draft,
									disabled: busy || state.mode === 'compaction',
									'aria-label': t('panel.threshold'),
									onChange: (event) => setDraft(event.target.value),
									onBlur: () => { if (!closingRef.current) saveThreshold(true); },
									onKeyDown: (event) => {
										if (event.key !== 'Enter') return;
										event.preventDefault();
										saveThreshold(true);
									},
								}),
								h('span', { 'aria-hidden': true }, '%'),
							),
						),
					),
					h('div', { className: 'dsh-hg-status' }, status),
					error === null ? null : h('div', { className: 'dsh-hg-error', role: 'alert' }, error),
					enabled ? h('div', { className: 'dsh-hg-note' }, t('panel.note')) : null,
				);

				return h(React.Fragment, null, split, ReactDOM.createPortal(panel, document.body));
			}

			ctx.effect(
				() => ctx.slots.inject(SLOT, () => ctx.slots.register({
					name: SLOT,
					id: 'context-handoff-guard',
					order: 30,
				}, HandoffGuard)),
				'context-handoff-guard: header control',
			);
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	},
});
