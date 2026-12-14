import assert from 'node:assert/strict'
import test from 'node:test'
import {
  DEFAULT_THRESHOLD,
  MODES,
  applyCommand,
  applyEvent,
  createRuntime,
  describeState,
  initialState,
  parseCommand,
  sessionScope,
  triggerFor,
} from '../lib/guard.js'
import { buildReminder, summaryOf } from '../lib/prompt.js'

/** A `/handoff` invocation as the command registry records it. */
function handoff(args) {
  return { type: 'command/run', data: { name: 'handoff', args } }
}

/** A successful compaction, as the token meter and projection both see it. */
const COMPACTION = { type: 'compaction/summary', data: { compactionId: 'c1' } }

test('initial state is an off guard at the default threshold', () => {
  const state = initialState()
  assert.equal(state.enabled, false)
  assert.equal(state.mode, 'threshold')
  assert.equal(state.threshold, DEFAULT_THRESHOLD)
  assert.equal(state.compactionCount, 0)
  assert.equal(state.reminderCount, 0)
  assert.deepEqual(MODES, ['threshold', 'compaction', 'both'])
})

test('parseCommand covers the documented grammar', () => {
  assert.deepEqual(parseCommand(''), { kind: 'status' })
  assert.deepEqual(parseCommand('  status '), { kind: 'status' })
  assert.deepEqual(parseCommand('on'), { kind: 'set-enabled', enabled: true })
  assert.deepEqual(parseCommand('ON'), { kind: 'set-enabled', enabled: true })
  assert.deepEqual(parseCommand('off'), { kind: 'set-enabled', enabled: false })
  assert.deepEqual(parseCommand('mode both'), { kind: 'set-mode', mode: 'both' })
  assert.deepEqual(parseCommand('threshold 75'), { kind: 'set-threshold', threshold: 75 })
  assert.deepEqual(parseCommand('threshold 10'), { kind: 'set-threshold', threshold: 10 })
  assert.deepEqual(parseCommand('threshold 99'), { kind: 'set-threshold', threshold: 99 })
})

test('parseCommand rejects invalid input without throwing', () => {
  for (const input of ['dance', 'mode', 'mode sideways', 'threshold', 'threshold abc', 'threshold 5', 'threshold 100', 'threshold 7.5']) {
    const parsed = parseCommand(input)
    assert.equal(parsed.kind, 'invalid', `expected "${input}" to be invalid`)
    assert.equal(typeof parsed.reason, 'string')
    assert.ok(parsed.reason.length > 0)
  }
  assert.equal(parseCommand(undefined).kind, 'status')
  assert.equal(parseCommand(42).kind, 'status')
})

test('applyCommand changes state, and returns the same reference for a no-op', () => {
  const off = initialState()
  const on = applyCommand(off, 'on')
  assert.equal(on.enabled, true)
  assert.equal(on.enabledEpoch, 1)
  assert.equal(applyCommand(on, 'on'), on, 'enabling twice must not bump the epoch')

  const both = applyCommand(on, 'mode both')
  assert.equal(both.mode, 'both')
  assert.equal(applyCommand(both, 'mode both'), both)

  const ninety = applyCommand(both, 'threshold 90')
  assert.equal(ninety, both, 'the default threshold is already 90')

  const custom = applyCommand(both, 'threshold 70')
  assert.equal(custom.threshold, 70)

  assert.equal(applyCommand(custom, 'status'), custom)
  assert.equal(applyCommand(custom, 'nonsense'), custom)
})

test('applyEvent folds only its own events and keeps unrelated state identical', () => {
  const state = initialState()
  const other = { type: 'command/run', data: { name: 'compact', args: '' } }
  assert.equal(applyEvent(state, other), state)
  assert.equal(applyEvent(state, { type: 'turn/start', data: {} }), state)
  assert.equal(applyEvent(state, null), state)

  const enabled = applyEvent(state, handoff('on'))
  assert.equal(enabled.enabled, true)

  const compacted = applyEvent(enabled, COMPACTION)
  assert.equal(compacted.compactionCount, 1)
  assert.equal(applyEvent(compacted, { type: 'compaction/start', data: {} }), compacted)
})

test('sessionScope tells a subagent child from a top-level session', () => {
  assert.equal(sessionScope(undefined), 'root')
  assert.equal(sessionScope({}), 'root')
  assert.equal(sessionScope({ delegationDepth: 0 }), 'root')
  assert.equal(sessionScope({ origin: 'subagent' }), 'subagent')
  assert.equal(sessionScope({ delegationDepth: 2 }), 'subagent')
})

test('an armed session never leaks into a fork or a subagent child', () => {
  // A fork inherits the parent's prefix (3 events); arming arrives as a live
  // command at the cut or later, and inherited ones must be ignored.
  const state = initialState('subagent', 3)
  const inheritedArming = { seq: 1, type: 'command/run', data: { name: 'handoff', args: 'on' } }
  const liveArming = { seq: 4, type: 'command/run', data: { name: 'handoff', args: 'on' } }

  assert.equal(applyEvent(state, inheritedArming), state, 'the inherited prefix is not an instruction')
  const armed = applyEvent(state, liveArming)
  assert.equal(armed.enabled, true, 'the child may still be armed deliberately')

  // Inherited compactions and reminders are not the child's history either.
  assert.equal(applyEvent(state, { seq: 2, type: 'compaction/summary', data: {} }), state)
  const inheritedReminder = {
    seq: 2,
    type: 'user/message',
    data: { source: { kind: 'context-handoff-guard' } },
  }
  assert.equal(applyEvent(state, inheritedReminder), state)
  assert.equal(applyEvent(state, { ...inheritedReminder, seq: 9 }).reminderCount, 1)

  // An unseeded session folds everything, including its first event.
  const root = initialState('root', 0)
  assert.equal(applyEvent(root, { seq: 0, type: 'command/run', data: { name: 'handoff', args: 'on' } }).enabled, true)
})

test('applyEvent counts the reminders the plugin already injected', () => {
  const state = initialState()
  const ours = {
    type: 'user/message',
    data: { source: { kind: 'context-handoff-guard', form: 'notice' }, content: [] },
  }
  const theirs = { type: 'user/message', data: { source: { kind: 'user' }, content: [] } }
  assert.equal(applyEvent(state, theirs), state)
  assert.equal(applyEvent(state, ours).reminderCount, 1)
  assert.equal(applyEvent(applyEvent(state, ours), ours).reminderCount, 2)
})

test('threshold trigger fires once per episode and re-arms after a compaction', () => {
  const state = applyCommand(initialState(), 'on')
  const runtime = createRuntime(state)

  assert.equal(triggerFor(state, runtime, null), null, 'an unknown occupancy cannot cross a threshold')
  assert.equal(triggerFor(state, runtime, 89), null)
  assert.deepEqual(triggerFor(state, runtime, 90), { cause: 'threshold' })

  runtime.firedEpisode = 0
  assert.equal(triggerFor(state, runtime, 97), null, 'one reminder per episode')

  const afterCompaction = applyEvent(state, COMPACTION)
  runtime.firedEpisode = 0
  assert.deepEqual(triggerFor(afterCompaction, runtime, 95), { cause: 'threshold' })
})

test('compaction trigger ignores compactions that finished before arming', () => {
  const withHistory = applyEvent(applyEvent(initialState(), COMPACTION), COMPACTION)
  const state = applyCommand(applyCommand(withHistory, 'on'), 'mode compaction')
  assert.equal(state.compactionCount, 2)

  const runtime = createRuntime(state)
  assert.equal(triggerFor(state, runtime, 99), null, 'compaction mode ignores the threshold')

  const next = applyEvent(state, COMPACTION)
  assert.deepEqual(triggerFor(next, runtime, 30), { cause: 'compaction' })

  // The compaction trigger is one-shot per arming, unlike the threshold trigger.
  runtime.firedEpisode = next.compactionCount
  runtime.firedCompaction = true
  assert.equal(triggerFor(next, runtime, 30), null)
  const later = applyEvent(next, COMPACTION)
  assert.equal(triggerFor(later, runtime, 30), null)
})

test('both mode reports a shared cause when the two triggers coincide', () => {
  const armed = applyCommand(initialState(), 'mode both')
  const state = applyCommand(armed, 'on')
  const runtime = createRuntime(state)
  assert.deepEqual(triggerFor(state, runtime, 95), { cause: 'threshold' })

  const compacted = applyEvent(state, COMPACTION)
  assert.deepEqual(triggerFor(compacted, { ...runtime, firedEpisode: 0 }, 95), { cause: 'both' })
})

test('a disabled guard never fires, and a stale runtime is ignored', () => {
  const state = initialState()
  assert.equal(triggerFor(state, createRuntime(state), 99), null)

  const armed = applyCommand(state, 'on')
  const runtime = createRuntime(armed)
  assert.equal(triggerFor(armed, undefined, 99), null)
  assert.equal(triggerFor(armed, { ...runtime, epoch: runtime.epoch - 1 }, 99), null)

  const disabled = applyCommand(armed, 'off')
  assert.equal(triggerFor(disabled, runtime, 99), null)
})

test('describeState reports the mode it will use in one line', () => {
  assert.match(describeState(initialState()), /^Handoff guard off/)
  const on = applyCommand(initialState(), 'on')
  assert.match(describeState(on), /^Handoff guard on/)
  assert.match(describeState(on), /reminds at 90%/)
  assert.match(describeState(on), /compactions 0 · reminders 0/)
  const compaction = applyCommand(applyCommand(on, 'mode compaction'), 'threshold 50')
  assert.match(describeState(compaction), /on the first compaction after arming/)
  assert.doesNotMatch(describeState(compaction), /50%/)
})

test('the reminder names the trigger, the occupancy, and the three handoff steps', () => {
  const threshold = buildReminder({ cause: 'threshold', percent: 91, threshold: 90, compactionCount: 0 })
  assert.match(threshold, /\[Context handoff guard\]/)
  assert.match(threshold, /91% of its capacity/)
  assert.match(threshold, /guard fires at 90%/)
  assert.match(threshold, /HANDOFF\.md/)
  assert.match(threshold, /CONTINUATION PROMPT/)
  assert.match(threshold, /Do not open new implementation work/)

  const compaction = buildReminder({ cause: 'compaction', percent: 12, threshold: 90, compactionCount: 3 })
  assert.match(compaction, /compaction #3 has just completed/)

  const both = buildReminder({ cause: 'both', percent: 100, threshold: 90, compactionCount: 1 })
  assert.match(both, /compaction #1 has just completed as well/)
})

test('summaryOf stays within the notice bound', () => {
  assert.equal(summaryOf('threshold', 91, 90, 0), 'Handoff guard: context 91% (threshold 90%)')
  assert.equal(summaryOf('compaction', null, 90, 2), 'Handoff guard: compaction #2 completed')
  assert.equal(summaryOf('threshold', null, 90, 0), 'Handoff guard: 90% threshold reached')
  assert.equal(summaryOf('both', null, 90, 4), 'Handoff guard: compaction #4 completed at the 90% threshold')
  assert.ok(summaryOf('both', 94, 90, 123456).length <= 120)
})
