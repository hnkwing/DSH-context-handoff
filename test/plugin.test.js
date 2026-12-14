import assert from 'node:assert/strict'
import test from 'node:test'
import { applyEvent, initialState } from '../lib/guard.js'
import { apply } from '../lib/index.js'

/** Build one committed `/handoff` invocation event. */
function handoff(args) {
  return { type: 'command/run', data: { name: 'handoff', args } }
}

/**
 * Minimal stand-in for the Cordis context: records every registration and
 * exposes the projection fold so the test can drive it like the registry.
 * @param {object} options - Pressure the fake token meter reports.
 * @returns {object} The fake context plus its recorded surfaces.
 */
function fakeContext({ percent = 91 } = {}) {
  const state = { definition: undefined, listeners: [], command: undefined, logs: [], folded: undefined }
  const session = { id: 'session-1' }
  state.folded = initialState()
  const ctx = {
    logger: {
      info: message => state.logs.push(['info', message]),
      warn: message => state.logs.push(['warn', message]),
    },
    sessionProjections: {
      register: async (definition) => {
        state.definition = definition
        return {
          stateOf: (target) => {
            assert.equal(target, session)
            return state.folded
          },
          dispose: async () => {},
        }
      },
    },
    on: (event, listener, options) => {
      state.listeners.push({ event, listener, options })
      return () => {}
    },
    effect: (factory) => {
      const dispose = factory()
      return typeof dispose === 'function' ? dispose : () => {}
    },
    commands: {
      register: (definition) => {
        state.command = definition
        return () => {}
      },
    },
    get: (name) => name === 'tokenMeter'
      ? { contextPressure: () => ({ projectedTokens: percent, contextWindow: 100 }) }
      : undefined,
  }
  state.ctx = ctx
  state.session = session
  return state
}

/** Drive the registered fold over a list of events. */
function fold(state, events) {
  for (const event of events) state.folded = applyEvent(state.folded, event)
  return state.folded
}

test('apply registers the projection, the pre-step listener, and /handoff', async () => {
  const fake = fakeContext()
  await apply(fake.ctx)

  assert.equal(fake.definition.key, 'contextHandoffGuard')
  assert.equal(fake.definition.stateVersion, 2)
  assert.equal(fake.command.name, 'handoff')
  assert.equal(fake.listeners.length, 1)
  assert.equal(fake.listeners[0].event, 'agent/pre-step')
  assert.deepEqual(fake.listeners[0].options, { prepend: true })

  // The projection round-trips its own state and its wire view.
  const state = fake.definition.init()
  assert.deepEqual(fake.definition.stateSchema.parse(state), state)
  assert.equal(fake.definition.wire.view(state).enabled, false)
})

test('a threshold crossing appends exactly one attributed reminder to the step', async () => {
  const fake = fakeContext({ percent: 94 })
  await apply(fake.ctx)
  const { listener } = fake.listeners[0]

  let decision = { kind: 'enter', messages: [], startsRequestSeries: true }
  let result = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => decision,
  )
  assert.equal(result.messages.length, 0, 'the guard is off by default')

  fold(fake, [handoff('on')])
  result = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => decision,
  )
  assert.equal(result.messages.length, 1)
  assert.equal(result.startsRequestSeries, true, 'the decision spread keeps loop fields')
  const message = result.messages[0]
  assert.equal(message.role, 'user')
  assert.equal(message.source.kind, 'context-handoff-guard')
  assert.equal(message.source.form, 'notice')
  assert.match(message.content[0].text, /\[Context handoff guard\]/)
  assert.match(message.content[0].text, /94% of its capacity/)
  assert.match(message.content[0].text, /CONTINUATION PROMPT/)
  assert.ok(Object.isFrozen(message), 'the message is frozen before admission')
  assert.ok(fake.logs.some(([level, line]) => level === 'info' && line.includes('94%')))

  // Same episode: silent.
  result = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => decision,
  )
  assert.equal(result.messages.length, 0)

  // A completed compaction opens a new episode; the guard may speak again.
  fold(fake, [{ type: 'compaction/summary', data: { compactionId: 'c1' } }])
  result = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => decision,
  )
  assert.equal(result.messages.length, 1)
})

test('a no-op decision (reject) and an aborted signal are left untouched', async () => {
  const fake = fakeContext({ percent: 99 })
  await apply(fake.ctx)
  fold(fake, [handoff('on')])
  const { listener } = fake.listeners[0]

  const rejected = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => ({ kind: 'reject' }),
  )
  assert.deepEqual(rejected, { kind: 'reject' })

  const aborted = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: true } },
    async () => ({ kind: 'enter', messages: [] }),
  )
  assert.deepEqual(aborted.messages, [])
})

test('compaction mode fires on a compaction that lands while armed', async () => {
  const fake = fakeContext({ percent: 5 })
  await apply(fake.ctx)
  fold(fake, [handoff('mode compaction'), handoff('on')])
  const { listener } = fake.listeners[0]

  const before = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => ({ kind: 'enter', messages: [] }),
  )
  assert.equal(before.messages.length, 0, 'arming after a compaction must not fire retroactively')

  fold(fake, [{ type: 'compaction/summary', data: { compactionId: 'c1' } }])
  const after = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => ({ kind: 'enter', messages: [] }),
  )
  assert.equal(after.messages.length, 1)
  assert.match(after.messages[0].content[0].text, /compaction #1 has just completed/)

  // The compaction trigger is spent: a second compaction stays silent.
  fold(fake, [{ type: 'compaction/summary', data: { compactionId: 'c2' } }])
  const later = await listener(
    { agent: { session: fake.session }, messages: [], signal: { aborted: false } },
    async () => ({ kind: 'enter', messages: [] }),
  )
  assert.equal(later.messages.length, 0)
})

test('the command handler reports the folded state and rejects bad arguments', async () => {
  const fake = fakeContext()
  await apply(fake.ctx)

  const read = () => fake.command.handler({ agent: { session: fake.session }, rawInput: 'status' })

  let result = read()
  assert.equal(result.kind, 'success')
  assert.match(result.text, /^Handoff guard off/)
  assert.equal(fake.command.description, 'Arm, configure, or read the context handoff guard of this session')

  fold(fake, [handoff('on'), handoff('threshold 70')])
  result = read()
  assert.match(result.text, /^Handoff guard on/)
  assert.match(result.text, /reminds at 70%/)

  const bad = fake.command.handler({ agent: { session: fake.session }, rawInput: 'threshold 300' })
  assert.equal(bad.kind, 'error')
  assert.match(bad.text, /^\/handoff: /)
  assert.equal(read().kind, 'success', 'an invalid invocation leaves the state untouched')
})
