/**
 * Host half of the context handoff guard bundle.
 *
 * It owns three things, and nothing model-facing beyond the reminder itself:
 *
 * 1. A session-projection unit (`contextHandoffGuard`) folded from the durable
 *    log: `/handoff` invocations plus completed compactions. The client reads
 *    it through `projections.faceOf()`; the Host reads it through the
 *    registration handle. No side channel, no storage of its own.
 * 2. The `/handoff` command, which is the only state changer — the UI button
 *    and a typed slash command both go through it, so one operation has one
 *    implementation and a durable `command/run` record.
 * 3. An `agent/pre-step` listener that measures occupancy before automatic
 *    compaction runs, then appends the reminder to the step that is about to
 *    be sent. The loop records every admitted message as a `user/message`
 *    event, so the reminder is logged, replayable, and visible in the chat as
 *    a context row attributed to this plugin.
 *
 * @module dsh-context-handoff-guard
 */

import { randomUUID } from 'node:crypto'
import {
  COMMAND_NAME,
  PROJECTION_KEY,
  SOURCE_KIND,
  STATE_VERSION,
  applyEvent,
  createRuntime,
  describeState,
  initialState,
  parseCommand,
  sessionScope,
  triggerFor,
} from './guard.js'
import { buildReminder, summaryOf } from './prompt.js'

/** Cordis plugin name. */
export const name = 'context-handoff-guard'

/**
 * The registry and the command table are hard requirements: without the
 * projection the client would have nothing to render, and without the command
 * an armed guard could never be armed or disarmed.
 */
export const inject = ['sessionProjections', 'commands']

/**
 * Validator stand-in accepted by the projection registry, which only calls
 * `parse()` on its state and wire schemas. The plugin performs its own
 * normalization when folding, so pass-through validation is deliberate: a
 * zod dependency would make this zero-dependency bundle unresolvable from a
 * linked checkout.
 */
const passThrough = Object.freeze({ parse: value => value })

/**
 * Memoized client views, keyed by state reference. The registry suppresses
 * publication when consecutive `wire.view()` results are `Object.is`-equal, so
 * an unchanged view must keep its reference.
 * @type {WeakMap<object, object>}
 */
const viewCache = new WeakMap()

/**
 * Client view of the projection: the facts the panel renders.
 * @param {import('./guard.js').GuardState} state - Projected state.
 * @returns {{enabled: boolean, mode: string, threshold: number, compactionCount: number, enabledEpoch: number}} Frozen view.
 */
function clientView(state) {
  let view = viewCache.get(state)
  if (view === undefined) {
    view = Object.freeze({
      enabled: state.enabled,
      mode: state.mode,
      threshold: state.threshold,
      compactionCount: state.compactionCount,
      reminderCount: state.reminderCount,
      enabledEpoch: state.enabledEpoch,
    })
    viewCache.set(state, view)
  }
  return view
}

/**
 * Recursively freeze a message so later writers cannot mutate an admitted
 * step's content.
 * @template T
 * @param {T} value - Value to freeze.
 * @returns {T} The same value.
 */
function deepFreeze(value) {
  if (value === null || typeof value !== 'object' || Object.isFrozen(value)) return value
  for (const key of Object.keys(value)) deepFreeze(/** @type {Record<string, unknown>} */ (value)[key])
  return Object.freeze(value)
}

/**
 * Wrap the reminder as an identified user-role message attributed to this
 * plugin.
 *
 * The producer label is load-bearing: a user-role message whose source carries
 * no plugin kind would render as if the user had typed it. `form: 'notice'`
 * with a one-line summary is the shipped vocabulary for a one-off account, so
 * the chat collapses the row to its summary instead of expanding a wall of
 * reminder text.
 * @param {string} text - Complete reminder text.
 * @param {string} summary - One-line account for the collapsed row.
 * @returns {object} A frozen user message.
 */
function createReminderMessage(text, summary) {
  return deepFreeze({
    id: randomUUID(),
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: SOURCE_KIND, form: 'notice', summary },
  })
}

/**
 * Read the latest occupancy percentage from the token meter.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Owning context.
 * @param {object} session - Session whose pressure is read.
 * @returns {number | null} 0–100, or null while pressure or capacity is unknown.
 */
function occupancyPercent(ctx, session) {
  const meter = ctx.get('tokenMeter')
  if (meter === undefined || typeof meter.contextPressure !== 'function') return null
  const pressure = meter.contextPressure(session)
  if (pressure === null || typeof pressure !== 'object') return null
  const used = pressure.projectedTokens ?? pressure.pressureTokens
  const capacity = pressure.contextWindow
  if (typeof used !== 'number' || typeof capacity !== 'number' || !(capacity > 0)) return null
  return Math.min(100, Math.round(used / capacity * 100))
}

/**
 * One plugin lifetime.
 * @param {import('@deepseek-ai/cordis').Context} ctx - Plugin context.
 * @returns {Promise<void>} Resolves when the projection and command are mounted.
 */
export async function apply(ctx) {
  const handle = await ctx.sessionProjections.register({
    key: PROJECTION_KEY,
    stateSchema: passThrough,
    stateVersion: STATE_VERSION,
    // A subagent child is its own session: it starts unarmed, and the
    // fork-inherited prefix is skipped so an armed parent cannot leak into it.
    init: (header, inheritedEventCount) => initialState(sessionScope(header), inheritedEventCount),
    apply: applyEvent,
    wire: { viewSchema: passThrough, view: clientView, summary: false },
  })

  /** Runtime reminders state, per session; a cache, never a source of truth. */
  const runtimes = new WeakMap()

  /**
   * Read this session's projected state.
   * @param {object} session - Owning session.
   * @returns {import('./guard.js').GuardState | undefined} State, or undefined when the fold failed.
   */
  const readState = (session) => {
    try {
      return handle.stateOf(session)
    } catch (error) {
      ctx.logger.warn(`context-handoff-guard: could not read the projection: ${renderError(error)}`)
      return undefined
    }
  }

  /**
   * Runtime record for this session, re-armed whenever the guard is turned on.
   * @param {object} session - Owning session.
   * @param {import('./guard.js').GuardState} state - Current state.
   * @returns {import('./guard.js').GuardRuntime} The armed runtime.
   */
  const runtimeFor = (session, state) => {
    const existing = runtimes.get(session)
    if (existing !== undefined && existing.epoch === state.enabledEpoch) return existing
    const runtime = createRuntime(state)
    runtimes.set(session, runtime)
    return runtime
  }

  // Measure before `next()`: the automatic compaction listeners inside that
  // chain can replace history, and a threshold that was crossed before they
  // run must still be reported with the occupancy that crossed it.
  ctx.on('agent/pre-step', async (payload, next) => {
    const percent = occupancyPercent(ctx, payload.agent.session)
    const decision = await next()
    if (decision.kind !== 'enter' || payload.signal.aborted) return decision
    try {
      const session = payload.agent.session
      const state = readState(session)
      if (state === undefined) return decision
      if (!state.enabled) {
        runtimes.delete(session)
        return decision
      }
      const runtime = runtimeFor(session, state)
      const trigger = triggerFor(state, runtime, percent)
      if (trigger === null) return decision

      // Latch before returning: the same episode (and the one-shot compaction
      // trigger) must not speak twice.
      runtime.firedEpisode = state.compactionCount
      if (trigger.cause !== 'threshold') runtime.firedCompaction = true
      const text = buildReminder({
        cause: trigger.cause,
        percent,
        threshold: state.threshold,
        compactionCount: state.compactionCount,
      })
      const message = createReminderMessage(text, summaryOf(
        trigger.cause,
        percent,
        state.threshold,
        state.compactionCount,
      ))
      ctx.logger.info(
        `context-handoff-guard: reminded session "${String(session.id)}" `
        + `(${trigger.cause}${percent === null ? '' : `, ${percent}%`})`,
      )
      // Spreading the decision keeps fields the loop relies on, such as
      // `startsRequestSeries`.
      return { ...decision, messages: [...decision.messages, message] }
    } catch (error) {
      // A reminder must never fail the turn it is trying to land in.
      ctx.logger.warn(`context-handoff-guard: skipped the reminder: ${renderError(error)}`)
      return decision
    }
  }, { prepend: true })

  ctx.effect(() => {
    try {
      return ctx.commands.register({
        name: COMMAND_NAME,
        description: 'Arm, configure, or read the context handoff guard of this session',
        input: { hint: '[on|off|status|mode <threshold|compaction|both>|threshold <percent>]' },
        handler: ({ agent, rawInput }) => {
          // The registry appends `command/run` before this handler runs, so the
          // projection already reflects a valid change when we read it here.
          const command = parseCommand(rawInput)
          if (command.kind === 'invalid') return { kind: 'error', text: `/handoff: ${command.reason}` }
          const state = readState(agent.session) ?? initialState()
          return { kind: 'success', text: describeState(state) }
        },
      })
    } catch (error) {
      ctx.logger.warn(`context-handoff-guard: could not register /${COMMAND_NAME}: ${renderError(error)}`)
      return () => {}
    }
  }, 'context-handoff-guard: /handoff command')
}

/**
 * Render a thrown value for a log line.
 * @param {unknown} error - Thrown value.
 * @returns {string} Message text.
 */
function renderError(error) {
  return error instanceof Error ? error.message : String(error)
}
