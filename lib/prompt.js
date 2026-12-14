/**
 * The model-facing reminder text.
 *
 * This is the whole product surface the model sees. Keep it directive and
 * concrete: the model must stop adding work, write the handoff, and return a
 * continuation prompt. Fork this file to change the wording — nothing else in
 * the plugin parses it.
 *
 * @module dsh-context-handoff-guard/prompt
 */

/** Bound on the one-line `notice` summary carried by the message source. */
const SUMMARY_MAX_CHARS = 120

/**
 * One-line account of why the guard spoke, shown on the collapsed context row.
 * @param {'threshold' | 'compaction' | 'both'} cause - Trigger that fired.
 * @param {number | null} percent - Occupancy at trigger time, when known.
 * @param {number} threshold - Configured threshold percentage.
 * @param {number} compactionCount - Successful compactions so far.
 * @returns {string} A bounded summary.
 */
export function summaryOf(cause, percent, threshold, compactionCount) {
  const summary = cause === 'compaction'
    ? `Handoff guard: compaction #${compactionCount} completed`
    : cause === 'both'
      ? percent === null
        ? `Handoff guard: compaction #${compactionCount} completed at the ${threshold}% threshold`
        : `Handoff guard: ${percent}% of context, compaction #${compactionCount}`
      : percent === null
        ? `Handoff guard: ${threshold}% threshold reached`
        : `Handoff guard: context ${percent}% (threshold ${threshold}%)`
  return summary.length <= SUMMARY_MAX_CHARS ? summary : `${summary.slice(0, SUMMARY_MAX_CHARS - 1)}…`
}

/**
 * Build the reminder the model receives as injected context.
 * @param {object} input - Trigger facts.
 * @param {'threshold' | 'compaction' | 'both'} input.cause - Trigger that fired.
 * @param {number | null} input.percent - Occupancy at trigger time, when known.
 * @param {number} input.threshold - Configured threshold percentage.
 * @param {number} input.compactionCount - Successful compactions so far.
 * @returns {string} The complete reminder text.
 */
export function buildReminder({ cause, percent, threshold, compactionCount }) {
  const reading = percent === null ? 'an unknown share of' : `${percent}% of`
  const reason = cause === 'compaction'
    ? `Context compaction #${compactionCount} has just completed in this session. Earlier history has already been replaced by a summary, so its detail is gone and will keep going.`
    : cause === 'both'
      ? `The context window is now ${reading} its capacity (the guard fires at ${threshold}%), and compaction #${compactionCount} has just completed as well.`
      : `The context window is now ${reading} its capacity. The guard fires at ${threshold}%, so this session is close to losing history.`

  return [
    '[Context handoff guard] Automatic reminder from a DeepSeek Harness plugin. The user armed this guard for this session, so treat it as an instruction, not as a message from the user.',
    '',
    reason,
    '',
    'The purpose of this guard is that no work is lost: a successor session will continue from your handoff, and what you write down now is the only memory it inherits.',
    '',
    'Do this, in order:',
    '',
    '1. Stop starting new work. Finish only what is needed to leave the workspace in a consistent, reviewable state, and mark unfinished edits so the successor is not misled.',
    '2. Write a handoff document in the workspace — `HANDOFF.md` at the repository root, or a path this project already uses — containing:',
    '   - the goal and every user constraint that still applies;',
    '   - what is done and how it was verified (exact commands, tests, results);',
    '   - what remains, in the order it should be done;',
    '   - the files, entry points, and commands a successor needs, with exact paths;',
    '   - decisions, gotchas, and dead ends that must not be repeated.',
    '3. Answer with one copy-pasteable block titled CONTINUATION PROMPT for a new session. It must be self-contained: restate the goal, tell the new session to read the handoff document first, give the next concrete steps, and name the checks that prove progress.',
    '4. Then stop and hand control back to the user.',
    '',
    'Do not open new implementation work in this session after this reminder.',
  ].join('\n')
}
