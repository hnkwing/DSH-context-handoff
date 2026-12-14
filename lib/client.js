/**
 * Browser half of the context handoff guard bundle.
 *
 * It registers one compact switch in `conversation.session.header.actions` —
 * the session header, beside the title — and an anchored panel that owns the
 * settings: on/off, trigger mode, and the threshold percentage.
 *
 * Every change is a Host operation, not local state: the panel executes the
 * `/handoff` command through the typed Remote (`ctx.remote.commands.execute`)
 * and then renders whatever the `contextHandoffGuard` projection reports. That
 * keeps one implementation of the rules on the Host and makes the switch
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
		});

		const MODES = [
			['threshold', 'mode.threshold'],
			['compaction', 'mode.compaction'],
			['both', 'mode.both'],
		];

		const en = {
			'trigger.label': 'Handoff',
			'trigger.on.title': 'Context handoff guard is on — open to configure',
			'trigger.off.title': 'Context handoff guard is off — open to configure',
			'trigger.on.aria': 'Context handoff guard is on. Open its settings.',
			'trigger.off.aria': 'Context handoff guard is off. Open its settings.',
			'panel.title': 'Context handoff guard',
			'panel.hint':
				'When it fires, the model is told to stop, write a handoff document, and answer with a continuation prompt you can paste into a new session.',
			'switch.label': 'Remind this session to hand off',
			'panel.trigger': 'Remind me',
			'mode.threshold': 'At a percentage',
			'mode.compaction': 'After first compaction',
			'mode.both': 'Either one',
			'panel.threshold': 'Threshold',
			'panel.status': 'Context {percent}% · compactions {count}',
			'panel.status.unknown': 'Context usage not reported yet · compactions {count}',
			'panel.note':
				'One reminder per context episode. A completed compaction starts the next episode and re-arms the guard.',
			'error.rpc': 'The Host refused the command: {message}',
			'error.unknown': 'The Host does not know /handoff. Is the Host half of the plugin installed and enabled?',
			'error.failed': 'The command failed.',
			'error.threshold': 'Choose a whole number from {min} to {max}.',
		};

		const fa = {
			'trigger.label': 'تحویل',
			'trigger.on.title': 'یادآور تحویل بافتار روشن است — برای تنظیم باز کنید',
			'trigger.off.title': 'یادآور تحویل بافتار خاموش است — برای تنظیم باز کنید',
			'trigger.on.aria': 'یادآور تحویل بافتار روشن است. تنظیمات آن را باز کنید.',
			'trigger.off.aria': 'یادآور تحویل بافتار خاموش است. تنظیمات آن را باز کنید.',
			'panel.title': 'یادآور تحویل بافتار',
			'panel.hint':
				'وقتی فعال شود، به مدل گفته می‌شود کار را متوقف کند، سند تحویل بنویسد و پرامپت ادامه‌دهنده‌ای بدهد که بتوانید در نشست جدید بچسبانید.',
			'switch.label': 'یادآوری تحویل در این نشست',
			'panel.trigger': 'زمان یادآوری',
			'mode.threshold': 'درصد مشخص',
			'mode.compaction': 'بعد از اولین فشرده‌سازی',
			'mode.both': 'هر کدام',
			'panel.threshold': 'درصد',
			'panel.status': 'بافتار: {percent}% · فشرده‌سازی: {count}',
			'panel.status.unknown': 'میزان مصرف بافتار گزارش نشده · فشرده‌سازی: {count}',
			'panel.note':
				'در هر دورهٔ بافتار یک یادآوری. هر فشرده‌سازی کامل، دورهٔ بعد را شروع می‌کند و یادآور را دوباره مسلح می‌کند.',
			'error.rpc': 'میزبان دستور را نپذیرفت: {message}',
			'error.unknown': 'میزبان دستور /handoff را نمی‌شناسد. آیا نیمهٔ میزبانِ افزونه نصب و فعال است؟',
			'error.failed': 'دستور ناموفق بود.',
			'error.threshold': 'یک عدد صحیح از {min} تا {max} انتخاب کنید.',
		};

		// Theme tokens only, so both palettes work; the panel is portaled to the
		// body and carries its own direction-safe alignment.
		const css = [
			'[data-dsh-handoff-trigger]{',
			'height:26px;padding:0 10px;border-radius:var(--dsw-radius-sm,6px);',
			'border:1px solid var(--dsw-alias-border-l2);',
			'background:transparent;color:var(--dsw-alias-label-secondary);',
			'font:inherit;font-size:11px;font-weight:700;line-height:1;letter-spacing:.02em;',
			'cursor:pointer;display:inline-flex;align-items:center;gap:6px;',
			'transition:background-color .12s ease,border-color .12s ease,color .12s ease;',
			'}',
			'@media (hover: hover){',
			'[data-dsh-handoff-trigger]:hover{',
			'background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);',
			'}',
			'}',
			'[data-dsh-handoff-trigger][data-active="true"]{',
			'border-color:var(--dsw-alias-label-primary);',
			'background:var(--dsw-alias-interactive-bg-hover-accent);',
			'color:var(--dsw-alias-label-primary);',
			'}',
			'[data-dsh-handoff-trigger][aria-expanded="true"]{',
			'background:var(--dsw-alias-interactive-bg-hover);color:var(--dsw-alias-label-primary);',
			'}',
			'[data-dsh-handoff-trigger]:focus-visible{',
			'outline:var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary));',
			'outline-offset:2px;',
			'}',
			'.dsh-hg-dot{width:6px;height:6px;border-radius:50%;box-sizing:border-box;',
			'border:1.5px solid currentColor;background:transparent;flex:none;}',
			'[data-dsh-handoff-trigger][data-active="true"] .dsh-hg-dot{background:currentColor;}',
			'.dsh-hg-panel{position:fixed;z-index:1100;box-sizing:border-box;text-align:start;',
			'display:flex;flex-direction:column;gap:10px;padding:12px;',
			'border-radius:var(--dsw-radius-lg,12px);',
			'background:var(--dsw-specific-menu, var(--dsw-alias-bg-base,#fff));',
			'border:1px solid var(--dsw-alias-border-l1);',
			'box-shadow:var(--dsw-elevation-prominent);',
			'backdrop-filter:var(--dsw-menu-backdrop-filter);',
			'color:var(--dsw-alias-label-secondary);font-size:12px;line-height:18px;}',
			'.dsh-hg-head{display:flex;align-items:center;gap:10px;}',
			'.dsh-hg-title{flex:1 1 auto;color:var(--dsw-alias-label-primary);font-weight:600;font-size:12.5px;}',
			'.dsh-hg-hint{margin:0;color:var(--dsw-alias-label-tertiary);font-size:11.5px;line-height:16px;}',
			'.dsh-hg-field{display:flex;flex-direction:column;gap:6px;}',
			'.dsh-hg-label{color:var(--dsw-alias-label-tertiary);font-size:10.5px;font-weight:700;',
			'text-transform:uppercase;letter-spacing:.05em;}',
			'.dsh-hg-seg{display:flex;gap:3px;padding:3px;border-radius:var(--dsw-radius-md,8px);',
			'background:var(--dsw-alias-interactive-bg-hover);}',
			'.dsh-hg-seg>button{flex:1 1 0;min-width:0;border:0;background:transparent;color:var(--dsw-alias-label-secondary);',
			'font:inherit;font-size:11.5px;line-height:16px;padding:4px 6px;cursor:pointer;white-space:nowrap;',
			'overflow:hidden;text-overflow:ellipsis;border-radius:calc(var(--dsw-radius-md,8px) - 3px);}',
			'.dsh-hg-seg>button[aria-pressed="true"]{background:var(--dsw-alias-bg-base);',
			'color:var(--dsw-alias-label-primary);box-shadow:0 1px 2px rgba(0,0,0,.12);}',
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
			'[data-dsh-handoff-trigger],.dsh-hg-switch,.dsh-hg-knob{transition:none;}',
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
		 * it fits, otherwise above it, always inside the viewport.
		 * @param {HTMLElement | null} trigger - The header button.
		 * @returns {{left: number, top: number, width: number}} Fixed-position box.
		 */
		function placePanel(trigger) {
			const estimated = 330;
			const margin = 8;
			const width = Math.min(320, Math.max(240, window.innerWidth - 24));
			const rect = trigger === null
				? { left: margin, right: margin + width, top: margin, bottom: margin }
				: trigger.getBoundingClientRect();
			let top = rect.bottom + margin;
			if (top + estimated > window.innerHeight) top = Math.max(margin, rect.top - estimated - margin);
			const left = Math.min(
				Math.max(margin, rect.right - width),
				Math.max(margin, window.innerWidth - width - margin),
			);
			return { left, top, width };
		}

		const inject = ['slots', 'sessions', 'locale', 'remote', 'remote.commands'];

		/**
		 * Mount the header switch. Everything the component needs is closed over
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
			 * The session header switch and its settings panel.
			 * @param {{sessionId: string}} props - Slot props.
			 * @returns {import('react').ReactElement} The switch.
			 */
			function HandoffGuard(props) {
				const { sessionId } = props;
				const [, setLocaleRevision] = React.useState(0);
				React.useEffect(
					() => ctx.locale.subscribe(() => setLocaleRevision((revision) => revision + 1)),
					[],
				);
				const t = ctx.locale.bind(NS);

				const projection = useProjection(ctx, sessionId, PROJECTION);
				const pressure = useProjection(ctx, sessionId, PRESSURE);
				const state = projection !== null && typeof projection === 'object'
					? projection
					: DEFAULT_VIEW;
				const percent = percentOf(pressure);

				const [open, setOpen] = React.useState(false);
				const [pending, setPending] = React.useState(false);
				const [error, setError] = React.useState(null);
				const [draftThreshold, setDraftThreshold] = React.useState(String(state.threshold));
				const [box, setBox] = React.useState(null);
				const triggerRef = React.useRef(null);
				const panelRef = React.useRef(null);

				const place = React.useCallback(() => {
					setBox(placePanel(triggerRef.current));
				}, []);

				React.useEffect(() => {
					setDraftThreshold(String(state.threshold));
				}, [state.threshold, open]);

				// A recycled entry must never reopen on the previous session's panel.
				React.useEffect(() => {
					setOpen(false);
					setBox(null);
				}, [sessionId]);

				React.useEffect(() => {
					if (!open) return undefined;
					place();
					const dismiss = (event) => {
						const panel = panelRef.current;
						if (panel !== null && panel.contains(event.target)) return;
						const trigger = triggerRef.current;
						if (trigger !== null && trigger.contains(event.target)) return;
						setOpen(false);
					};
					const onKeyDown = (event) => {
						if (event.key !== 'Escape') return;
						setOpen(false);
						if (triggerRef.current !== null) triggerRef.current.focus();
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
							return;
						}
						if (result.value === undefined) {
							setError(t('error.unknown'));
							return;
						}
						const outcome = result.value.result;
						if (outcome && outcome.kind === 'error') {
							setError(typeof outcome.text === 'string' && outcome.text !== ''
								? outcome.text
								: t('error.failed'));
						}
					} catch (failure) {
						setError(t('error.rpc', {
							message: failure instanceof Error ? failure.message : String(failure),
						}));
					} finally {
						setPending(false);
					}
				};

				const commitThreshold = () => {
					const value = Number(draftThreshold);
					if (!Number.isInteger(value) || value < MIN_THRESHOLD || value > MAX_THRESHOLD) {
						setError(t('error.threshold', { min: MIN_THRESHOLD, max: MAX_THRESHOLD }));
						setDraftThreshold(String(state.threshold));
						return;
					}
					if (value === state.threshold) return;
					void run('/handoff threshold ' + String(value));
				};

				const trigger = h('button', {
					type: 'button',
					ref: triggerRef,
					'data-dsh-handoff-trigger': '',
					'data-active': state.enabled ? 'true' : 'false',
					'aria-haspopup': 'dialog',
					'aria-expanded': open ? 'true' : 'false',
					title: t(state.enabled ? 'trigger.on.title' : 'trigger.off.title'),
					'aria-label': t(state.enabled ? 'trigger.on.aria' : 'trigger.off.aria'),
					onClick: () => {
						if (open) {
							setBox(null);
							setOpen(false);
						} else {
							setOpen(true);
						}
					},
				}, h('span', { className: 'dsh-hg-dot', 'aria-hidden': true }), h('span', null, t('trigger.label')));

				if (!open) return trigger;

				const panel = h('div', {
					ref: panelRef,
					className: 'dsh-hg-panel',
					role: 'dialog',
					'aria-label': t('panel.title'),
					style: box === null
						? { left: 12, top: 12, width: 320, visibility: 'hidden' }
						: { left: box.left + 'px', top: box.top + 'px', width: box.width + 'px' },
				},
					h('div', { className: 'dsh-hg-head' },
						h('span', { className: 'dsh-hg-title' }, t('panel.title')),
						h('button', {
							type: 'button',
							role: 'switch',
							className: 'dsh-hg-switch',
							'data-on': state.enabled ? 'true' : 'false',
							'aria-checked': state.enabled ? 'true' : 'false',
							'aria-label': t('switch.label'),
							title: t('switch.label'),
							disabled: pending,
							onClick: () => { void run(state.enabled ? '/handoff off' : '/handoff on'); },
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
								disabled: pending,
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
									value: draftThreshold,
									disabled: pending || !state.enabled || state.mode === 'compaction',
									'aria-label': t('panel.threshold'),
									onChange: (event) => setDraftThreshold(event.target.value),
									onBlur: commitThreshold,
									onKeyDown: (event) => {
										if (event.key === 'Enter') {
											event.preventDefault();
											commitThreshold();
										}
									},
								}),
								h('span', { 'aria-hidden': true }, '%'),
							),
						),
					),
					h('div', { className: 'dsh-hg-status' }, percent === null
						? t('panel.status.unknown', { count: state.compactionCount })
						: t('panel.status', { percent, count: state.compactionCount })),
					error === null ? null : h('div', { className: 'dsh-hg-error', role: 'alert' }, error),
					state.enabled ? h('div', { className: 'dsh-hg-note' }, t('panel.note')) : null,
				);

				return h(React.Fragment, null, trigger, ReactDOM.createPortal(panel, document.body));
			}

			ctx.effect(
				() => ctx.slots.inject(SLOT, () => ctx.slots.register({
					name: SLOT,
					id: 'context-handoff-guard',
					order: 30,
				}, HandoffGuard)),
				'context-handoff-guard: header switch',
			);
		}

		exports.apply = apply;
		exports.inject = inject;
		return module.exports;
	},
});
