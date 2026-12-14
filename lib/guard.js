/**
 * Pure state, fold, and trigger logic for the context handoff guard.
 *
 * Nothing in this module touches Cordis, Node, or the DOM: it is a set of
 * total functions over plain JSON, so the fold that reaches the client and the
 * trigger decision that fires the reminder can both be unit-tested without a
 * Harness. `lib/index.js` owns the wiring; this file owns the rules.
 *
 * State is derived from the durable session log alone:
 * - `/handoff ...` invocations fold through the `command/run` events that the
 *   command registry appends before it calls the handler. The events are
 *   log-only (they never enter model history), so the setting is replay-safe and
 *   survives reload, resume, and fork without a side channel.
 * - `compaction/summary` folds into a compaction counter.
 * - The guard's own reminder is a `user/message` attributed to
 *   {@link SOURCE_KIND}, so the number of reminders the model already received
 *   is durable too — the panel shows it instead of guessing.
 *
 * @module dsh-context-handoff-guard/guard
 */

/** Session-projection key the client reads through `projections.faceOf()`. */
export const PROJECTION_KEY = 'contextHandoffGuard'

/** Registered slash command that owns every state change. */
export const COMMAND_NAME = 'handoff'

/**
 * Producer kind stamped on the reminder message this plugin injects. It is also
 * the label the fold counts: a reminder is recognized by its own attribution,
 * not by its text.
 */
export const SOURCE_KIND = 'context-handoff-guard'

/** Projection state version; bump when a field or a fold rule changes. */
export const STATE_VERSION = 2

/** Accepted trigger modes, in display order. */
export const MODES = ['threshold', 'compaction', 'both']

/** Threshold used by a session that never sets one. */
export const DEFAULT_THRESHOLD = 90

/** Lowest accepted reminder threshold, as a whole percentage. */
export const MIN_THRESHOLD = 10

/** Highest accepted reminder threshold, as a whole percentage. */
export const MAX_THRESHOLD = 99

/**
 * @typedef {'threshold' | 'compaction' | 'both'} Mode
 * @typedef {object} GuardState
 * @property {boolean} enabled - Whether the guard reminds at all.
 * @property {Mode} mode - Which event may trigger a reminder.
 * @property {number} threshold - Occupancy percentage that triggers a reminder.
 * @property {number} compactionCount - Successful compactions in the whole log.
 * @property {number} reminderCount - Reminders already recorded in the log.
 * @property {number} enabledEpoch - Bumped on every off→on transition.
 * @property {number} revision - Monotonic counter for display/debug only.
 * @property {'root' | 'subagent'} scope - Whether this is a subagent child session.
 * @property {number} seedEnd - Length of the fork-inherited prefix this fold ignores.
 * @typedef {object} GuardRuntime
 * @property {number} epoch - `enabledEpoch` this runtime was armed for.
 * @property {number} armedFromCount - `compactionCount` when it was armed.
 * @property {number} firedEpisode - Episode that already received a threshold reminder, or -1.
 * @property {boolean} firedCompaction - Whether the one-shot compaction trigger was used.
 */

/**
 * Classify a session header. Subagent child sessions are marked by `origin`
 * (coarse product classification) and by a positive `delegationDepth`.
 * @param {{origin?: string, delegationDepth?: number} | undefined} header - Session header, if available.
 * @returns {'root' | 'subagent'} The session scope.
 */
export function sessionScope(header) {
  if (header === undefined || header === null) return 'root'
  if (header.origin === 'subagent') return 'subagent'
  return typeof header.delegationDepth === 'number' && header.delegationDepth > 0
    ? 'subagent'
    : 'root'
}

/**
 * Initial projection state: a fresh session has the guard off at 90%.
 *
 * `seedEnd` is the fork-inherited prefix length. The fold skips those events
 * on purpose: arming a session is an instruction about *that* session, so it
 * must not cross into a fork of it — least of all into a subagent child, which
 * the user expects to stay ordinary.
 * @param {'root' | 'subagent'} [scope] - Session scope.
 * @param {number} [seedEnd] - Inherited prefix length; 0 for an unseeded session.
 * @returns {GuardState} A new state value.
 */
export function initialState(scope = 'root', seedEnd = 0) {
  return {
    enabled: false,
    mode: 'threshold',
    threshold: DEFAULT_THRESHOLD,
    compactionCount: 0,
    reminderCount: 0,
    enabledEpoch: 0,
    revision: 0,
    scope,
    seedEnd: Number.isSafeInteger(seedEnd) && seedEnd > 0 ? seedEnd : 0,
  }
}

/**
 * Parse one `/handoff` argument string.
 * @param {unknown} rawInput - Text after the command name.
 * @returns {{kind: 'status'}
 *   | {kind: 'set-enabled', enabled: boolean}
 *   | {kind: 'set-mode', mode: Mode}
 *   | {kind: 'set-threshold', threshold: number}
 *   | {kind: 'invalid', reason: string}} The parsed action.
 */
export function parseCommand(rawInput) {
  const input = typeof rawInput === 'string' ? rawInput.trim() : ''
  const lower = input.toLowerCase()
  if (input === '' || lower === 'status') return { kind: 'status' }
  if (lower === 'on' || lower === 'enable' || lower === 'enabled') return { kind: 'set-enabled', enabled: true }
  if (lower === 'off' || lower === 'disable' || lower === 'disabled') return { kind: 'set-enabled', enabled: false }

  const [head = '', ...rest] = lower.split(/\s+/u)
  const tail = rest.join(' ').trim()
  if (head === 'mode') {
    if (MODES.includes(tail)) return { kind: 'set-mode', mode: tail }
    return {
      kind: 'invalid',
      reason: tail === ''
        ? `mode needs a value: ${MODES.join(', ')}`
        : `unknown mode "${tail}"; use ${MODES.join(', ')}`,
    }
  }
  if (head === 'threshold' || head === 'at') {
    if (!/^\d{1,3}$/u.test(tail)) {
      return {
        kind: 'invalid',
        reason: tail === ''
          ? `threshold needs a whole percentage from ${MIN_THRESHOLD} to ${MAX_THRESHOLD}`
          : `"${tail}" is not a whole percentage from ${MIN_THRESHOLD} to ${MAX_THRESHOLD}`,
      }
    }
    const threshold = Number(tail)
    if (threshold < MIN_THRESHOLD || threshold > MAX_THRESHOLD) {
      return { kind: 'invalid', reason: `threshold must be from ${MIN_THRESHOLD} to ${MAX_THRESHOLD}` }
    }
    return { kind: 'set-threshold', threshold }
  }
  return {
    kind: 'invalid',
    reason: `unknown argument "${input}"; use on, off, status, mode <${MODES.join('|')}>, or threshold <percent>`,
  }
}

/**
 * Apply one parsed action to a state value.
 * @param {GuardState} state - Current state.
 * @param {unknown} rawInput - Text after the command name.
 * @returns {GuardState} A new state, or the same reference when nothing changed.
 */
export function applyCommand(state, rawInput) {
  const command = parseCommand(rawInput)
  switch (command.kind) {
    case 'set-enabled': {
      if (state.enabled === command.enabled) return state
      return {
        ...state,
        enabled: command.enabled,
        enabledEpoch: command.enabled ? state.enabledEpoch + 1 : state.enabledEpoch,
        revision: state.revision + 1,
      }
    }
    case 'set-mode': {
      if (state.mode === command.mode) return state
      return { ...state, mode: command.mode, revision: state.revision + 1 }
    }
    case 'set-threshold': {
      if (state.threshold === command.threshold) return state
      return { ...state, threshold: command.threshold, revision: state.revision + 1 }
    }
    default:
      return state
  }
}

/**
 * The projection fold: one committed session event → the next state.
 * Returns the same reference for every event this unit does not own, which is
 * what suppresses downstream publication work.
 * @param {GuardState} state - State covering every earlier committed event.
 * @param {{type?: string, data?: unknown}} event - The next committed event.
 * @returns {GuardState} The next state.
 */
export function applyEvent(state, event) {
  if (event === null || typeof event !== 'object') return state
  // Events inherited from a source session are not this session's instruction.
  const seq = typeof event.seq === 'number' ? event.seq : 0
  if (seq < state.seedEnd) return state
  if (event.type === 'command/run') {
    const data = /** @type {{name?: unknown, args?: unknown}} */ (event.data ?? {})
    if (data.name !== COMMAND_NAME) return state
    return applyCommand(state, data.args)
  }
  if (event.type === 'compaction/summary') {
    return { ...state, compactionCount: state.compactionCount + 1, revision: state.revision + 1 }
  }
  if (event.type === 'user/message') {
    const message = /** @type {{source?: {kind?: unknown}}} */ (event.data ?? {})
    if (message.source?.kind !== SOURCE_KIND) return state
    return { ...state, reminderCount: state.reminderCount + 1, revision: state.revision + 1 }
  }
  return state
}

/**
 * Arm a runtime record for the current enablement.
 * @param {GuardState} state - State at arm time.
 * @returns {GuardRuntime} A fresh, unfired runtime.
 */
export function createRuntime(state) {
  return {
    epoch: state.enabledEpoch,
    armedFromCount: state.compactionCount,
    firedEpisode: -1,
    firedCompaction: false,
  }
}

/**
 * Decide whether one agent step should carry a reminder.
 *
 * Two independent triggers, one reminder each:
 * - **threshold** — once per context episode. An episode is the span between
 *   successful compactions, so a threshold reminder at 90% fires once, and the
 *   compaction that follows opens a new episode in which the guard may speak
 *   again. That is the safety net for a session that keeps running after a
 *   handoff.
 * - **compaction** — once per arming, on the first compaction that completes
 *   after the guard was armed. Compactions that finished before arming never
 *   fire retroactively, so arming a long session does not immediately produce a
 *   reminder about a compaction the user did not ask about.
 *
 * @param {GuardState} state - Current projected state.
 * @param {GuardRuntime | undefined} runtime - Runtime armed for this state.
 * @param {number | null} percent - Latest occupancy percentage, or null.
 * @returns {{cause: 'threshold' | 'compaction' | 'both'} | null} Why it fires, or null.
 */
export function triggerFor(state, runtime, percent) {
  if (!state.enabled) return null
  if (runtime === undefined || runtime === null) return null
  if (runtime.epoch !== state.enabledEpoch) return null
  const thresholdHit = state.mode !== 'compaction'
    && typeof percent === 'number'
    && Number.isFinite(percent)
    && percent >= state.threshold
    && runtime.firedEpisode !== state.compactionCount
  const compactionHit = state.mode !== 'threshold'
    && runtime.firedCompaction !== true
    && state.compactionCount > runtime.armedFromCount
  if (!thresholdHit && !compactionHit) return null
  return { cause: thresholdHit && compactionHit ? 'both' : thresholdHit ? 'threshold' : 'compaction' }
}

/**
 * One-line state summary used as the `/handoff` command result, which the chat
 * renders as the command row's summary — so it stays short on purpose.
 * @param {GuardState} state - Current state.
 * @returns {string} A compact status line.
 */
export function describeState(state) {
  const trigger = state.mode === 'threshold'
    ? `reminds at ${state.threshold}%`
    : state.mode === 'compaction'
      ? 'reminds on the first compaction after arming'
      : `reminds at ${state.threshold}% or on the first compaction`
  return `Handoff guard ${state.enabled ? 'on' : 'off'} — ${trigger}`
    + ` · compactions ${state.compactionCount} · reminders ${state.reminderCount}`
}
