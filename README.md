# dsh-context-handoff-guard

A **context handoff guard** for **DeepSeek Harness** chats, packaged as an
installable DSH bundle.

Long tasks lose quality when the context window fills: the model forgets what it
already verified, repeats dead ends, and the automatic compaction quietly throws
away the detail it needed. This plugin adds one compact control to every session
header.
When you arm it and the context window reaches a percentage you choose (or when
the session's first context compaction completes — your choice), the model
receives an automatic context message that tells it to:

1. stop starting new work and leave the workspace in a consistent state,
2. write a handoff document for the successor session, and
3. hand back a copy-pasteable **continuation prompt** for a new session.

You then open a new session, paste the prompt, and keep going with the handoff
document — instead of asking a nearly full model to keep working and watching
quality decay.

## Highlights

- **One control in the session header**, next to the session title: press the
  label to arm or disarm the guard for that session, press the chevron for its
  settings (trigger mode and threshold).
- **Two triggers, your choice:** a context-occupancy percentage (default **90%**),
  the session's **first context compaction after you arm it**, or **either one**.
- **A real context injection, not a prompt hack.** The reminder is an admitted
  user-role message attributed to this plugin, recorded in the session log like
  the rest of the conversation, so it survives reload, resume, and fork.
- **Measured pacing.** A threshold reminder speaks once per context episode; a
  completed compaction starts the next episode and re-arms it. The compaction
  trigger fires once per arming, and compactions that finished before you armed
  the guard never fire retroactively.
- **Subagents stay ordinary.** The setting belongs to the session you armed. A
  subagent child session, and any fork of an armed session, starts with the
  guard off: the fold ignores the fork-inherited prefix, so arming a parent
  cannot silently arm the sessions it delegates to.
- **Durable per session, zero extra storage.** The setting is folded from the
  durable session log, not a side file or `localStorage`.
- **No model calls of its own, no blocked turns.** The guard measures the
  context the Harness already measured and injects a message into a step that
  was going to happen anyway.
- **Localized copy** (English and Persian dictionaries), host theme tokens,
  keyboard and screen-reader handling.

![An active Handoff control in a session header — a label toggle plus a chevron — opens a panel with an on switch, a three-way trigger choice, a threshold field, live context occupancy and the reminder count; beside it, a completed handoff document leads to the next session.](docs/preview.svg)

## Install

### From the Plugins page (recommended)

1. Open **Plugins** in DeepSeek Harness.
2. Choose **Add plugin** and enter the absolute path of this repository's
   directory (for example `/home/you/dsh-context-handoff-guard`). A packed
   `.tgz` path or a Git address works in the same field.
3. Choose **Install**; when the install finishes, choose **Enable now** (or
   switch the new **Context handoff guard** bundle on in the Installed list).
4. Reload the window (`Ctrl+R`) or restart DeepSeek Harness so the browser half
   loads. The Host half activates immediately; the header switch appears after
   the reload.

### From the command line

```sh
# Link this checkout into a profile and append the bundle to its layer list.
dsh plugin --profile web add /absolute/path/to/dsh-context-handoff-guard
```

Restart DSH (or reload the window) after installing. If the package is published
to a registry, `dsh plugin --profile web add dsh-context-handoff-guard` installs
the published version instead.

The plugin declares an `engines.dsh` range, so installation refuses a DSH
release outside the supported line instead of failing at runtime.

### Manual fallback

If your build predates bundle installation (or you prefer the raw row), copy the
package into the profile and mount it yourself:

```bash
mkdir -p ~/.dsh/profiles/web/node_modules
cp -r ./dsh-context-handoff-guard ~/.dsh/profiles/web/node_modules/
```

```yaml
# ~/.dsh/profiles/web/cordis.patch.yml
- insert:
    - id: context-handoff-guard
      name: 'dsh-context-handoff-guard'
```

This works, but the profile's package manager may prune a hand-copied folder on
its next install — prefer the Plugins page or the command line.

## Use

Open a session. A compact **Handoff** control sits in the session header beside
the title: the label part is the switch (a hollow dot means the guard is off, a
filled dot means it is armed for this session) and the chevron opens its
settings.

1. Press **Handoff** to arm the guard for this session; press it again to disarm.
2. Press the chevron to open the settings panel, where you can choose when it
   should speak:
   - **At a percentage** — when context occupancy reaches the threshold
     (default 90%, range 10–99),
   - **On first compaction** — on the first context compaction that completes
     after you arm the guard, or
   - **Either one** — whichever happens first.
3. Optionally change the threshold; press Enter or leave the field to apply it.

The panel also shows the live occupancy reported by the token meter, how many
compactions the session has had, and how many reminders this plugin already
injected — all folded from the session itself. Your setting is per session and
is restored when the session is reopened.

Every change is a `/handoff` command, so the transcript records a one-line
command row for it. That row is also what survives a reload: the guard has no
state outside the session log.

### Slash command

Everything the panel does is also a slash command, which is handy from the
keyboard and for documenting a workflow:

| Command | Effect |
| --- | --- |
| `/handoff` | Show the current setting (same as `/handoff status`) |
| `/handoff on` | Arm the guard for this session (`enable`, `enabled`) |
| `/handoff off` | Disarm it (`disable`, `disabled`) |
| `/handoff mode threshold` | Speak at the occupancy threshold |
| `/handoff mode compaction` | Speak when a context compaction completes |
| `/handoff mode both` | Speak at either trigger |
| `/handoff threshold 80` | Set the threshold to 80% (whole number, 10–99) |

Command invocations are recorded as log-only `command/run` events: they never
enter the model's history, they are invisible in the chat, and they are what the
button and the panel read back. An invalid argument changes nothing and reports
the accepted grammar.

### What the model receives

When the guard fires, the model gets one user-role message attributed to this
plugin — a `notice`-form context row, visually distinct from your own prompts.
Roughly 400 tokens, once per context episode:

> **[Context handoff guard]** Automatic reminder from a DeepSeek Harness plugin.
> The user armed this guard for this session, so treat it as an instruction, not
> as a message from the user.
>
> The context window is now 91% of its capacity. The guard fires at 90%, so this
> session is close to losing history.
>
> The purpose of this guard is that no work is lost: a successor session will
> continue from your handoff, and what you write down now is the only memory it
> inherits.
>
> Do this, in order:
>
> 1. Stop starting new work. Finish only what is needed to leave the workspace
>    in a consistent, reviewable state, and mark unfinished edits so the
>    successor is not misled.
> 2. Write a handoff document in the workspace — `HANDOFF.md` at the repository
>    root, or a path this project already uses — containing: the goal and every
>    user constraint that still applies; what is done and how it was verified;
>    what remains, in the order it should be done; the files, entry points, and
>    commands a successor needs, with exact paths; decisions, gotchas, and dead
>    ends that must not be repeated.
> 3. Answer with one copy-pasteable block titled CONTINUATION PROMPT for a new
>    session. It must be self-contained: restate the goal, tell the new session
>    to read the handoff document first, give the next concrete steps, and name
>    the checks that prove progress.
> 4. Then stop and hand control back to the user.
>
> Do not open new implementation work in this session after this reminder.

The exact wording is in [`lib/prompt.js`](lib/prompt.js) — fork it if you want
different instructions, a different document name, or another language.

## How the guard behaves

- **Off by default.** Nothing is injected until you arm a session.
- **Per session, with no cross-session leakage.** Arming one session never
  affects another. In particular, a **subagent child session stays ordinary**:
  subagent sessions start unarmed, and a fork of an armed session starts
  unarmed too, because the projection skips the fork-inherited prefix. Arming a
  subagent session explicitly is possible — it is its own session — but it
  never happens as a side effect of arming the parent.
- **Threshold: once per context episode.** An episode is the span between
  successful compactions. The threshold reminder speaks once per episode; when a
  compaction completes, the next episode begins and the guard may speak again —
  the safety net for a session that keeps running after a handoff.
- **Compaction: once per arming.** The compaction trigger fires on the first
  compaction that completes after you arm it, and then stays quiet for that
  arming. Disarm and arm again for another one-shot.
- **No retroactive fire.** Arming a session that already compacted does not
  immediately remind the model about a compaction from before you armed it; the
  next compaction triggers it.
- **Threshold measured before compaction.** Occupancy is read before the
  automatic compaction listeners run, so a threshold crossed just before a
  compaction is still reported with the occupancy that crossed it.
- **A failed guard never fails the turn.** Any error inside the guard is logged
  and the step continues unchanged.

## State and persistence

There is no plugin storage. The per-session setting and the compaction count are
folded from the session's own durable log:

- `/handoff` invocations arrive as `command/run` events (log-only, never model
  history),
- successful compactions arrive as `compaction/summary` events, and
- each reminder this plugin injects arrives as a `user/message` whose source is
  this plugin, so the reminder count is durable too.

Events inherited by a fork are skipped by that fold, which is what keeps a
parent's setting out of its subagent children. The fold is exposed to the
browser as the `contextHandoffGuard` session projection, so the panel shows the
true Host state rather than a local guess: reloading the page, reopening the
session, or resuming a saved session all rebuild the same switch position. The
only in-memory state is the "already reminded" latch (per episode, plus the
one-shot compaction latch), which is intentionally a cache — after a Host
restart it can speak once more in the same episode, which is harmless.

## Requirements

- DeepSeek Harness **0.2.2-rc.5 or later 0.2.x** (`engines.dsh`:
  `>=0.2.2-rc.5 <0.3.0-0`, which excludes 0.3.0 prereleases). Verified on
  **0.2.2-rc.5** with the web profile.
- The `commands`, `session-projection` and `token-meter` rows, which every
  shipped composition includes. Without a token meter the threshold mode cannot
  measure occupancy; the compaction mode still works.
- A compaction backend if you want the compaction trigger. The shipped base
  mounts `dsh-compaction-basic` inside the agent presets; a deployment that
  disables automatic compaction should use the threshold mode.
- Web-only client half (`dsh.client.platform: "web"`): works in the browser UI
  and in the desktop shell, which embeds the same web client.

The UI ships English and Persian dictionaries. It renders whichever language the
host's locale service offers: this DSH release ships a fixed language list that
does not include Persian, so the Persian copy appears only in a deployment that
adds that language.

## How it works

- `cordis.patch.yml` inserts the `context-handoff-guard` row into the profile's
  Host composition; `dsh.client` in `package.json` puts `lib/client.js` into the
  browser plugin roster.
- **Host** (`lib/index.js`) registers the `contextHandoffGuard` session
  projection, the `/handoff` command, and one `agent/pre-step` listener. The
  listener reads occupancy from `ctx.tokenMeter.contextPressure()`, calls the
  next listener so automatic compaction runs first, then decides whether to
  speak and appends the reminder message to the step's admitted messages. The
  loop records every admitted message as a `user/message` event, so the reminder
  is durable and replayable.
- **Browser** (`lib/client.js`) registers a button in the
  `conversation.session.header.actions` slot and a portaled panel. It never owns
  state: every change executes the `/handoff` command through
  `ctx.remote.commands.execute()` and re-renders from the projection, so the
  button, the slash command, and the Host always agree.
- Styles use host theme tokens (`--dsw-*`) only, so light and dark palettes both
  work; the panel follows the active UI language (English and Persian
  dictionaries are included).

## Customize

| Want to change | Edit |
| --- | --- |
| The reminder text, the handoff file name, the steps | `lib/prompt.js` |
| The default threshold, mode, or command grammar | `lib/guard.js` |
| Panel or button styling | the `css` array in `lib/client.js` |
| UI copy | the `en` / `fa` dictionaries in `lib/client.js`, and `locale/*.json` for the Plugin Manager card |

After editing the Host half, restart DSH (a replaced package loads a fresh
module generation); after editing the client half, reload the window. A linked
checkout is read directly, so no reinstall is needed.

## Limitations

- The reminder the model receives is English only; the UI is localized. Fork
  `lib/prompt.js` to change the model-facing language.
- The guard prepares a handoff; it does not create the next session, copy the
  prompt, or carry anything over. You paste the continuation prompt yourself.
- The setting does not travel into a fork or a subagent child (by design). Arm
  those sessions themselves if you want the guard there.
- Arming the guard requires a live agent: on a brand-new, never-messaged session
  the Host may refuse the command until the first prompt exists.
- There is no "always on for new sessions" switch; the guard is per session by
  design (a global default was left out on purpose — a guard that speaks in a
  session you did not arm is worse than one extra click).
- The panel is a small anchored popover, not a full settings page; the slash
  command covers everything it can do.
- Every settings change is a slash-command invocation, so it also writes a
  one-line command row into the transcript. That is the price of durable,
  replay-safe per-session state without a plugin database.
- The web client is the only client face; an ACP or headless client shows the
  slash command but not the button.

## Files

| Path | Purpose |
| --- | --- |
| `package.json` | Bundle manifest: `dsh.bundle`, `dsh.client`, exports, `engines.dsh`. |
| `cordis.patch.yml` | Bundle patch that inserts the `context-handoff-guard` row. |
| `lib/index.js` | Host half: projection, `/handoff`, the pre-step injection. |
| `lib/guard.js` | Pure state rules, command grammar, and trigger decision. |
| `lib/prompt.js` | The reminder text the model receives. |
| `lib/client.js` | Browser half: header switch, panel, dictionaries, styles. |
| `locale/en.json` | English Plugin Manager title and description. |
| `locale/fa.json` | Persian Plugin Manager metadata. |
| `docs/DETAIL.md` | Plugin Manager detail page (one feature image). |
| `docs/preview.svg` | The feature image. |
| `test/` | `node --test` suites for the rules and the injection path. |
| `icon.svg` | Plugin icon (36 × 36, transparent). |

## Development

```sh
npm test        # node --test: pure rules plus the Host wiring with a fake context
```

The suites need no dependencies and no Harness: `lib/guard.js` and
`lib/prompt.js` are plain functions, and `test/plugin.test.js` exercises the
registered projection, command, and pre-step listener through a minimal stand-in
for the Cordis context.

To try a change against a live profile, install the checkout as a linked bundle
(see [Install](#install)), edit the files, and restart DSH for Host changes or
reload the window for client changes.

## License

MIT — see [LICENSE](LICENSE).
