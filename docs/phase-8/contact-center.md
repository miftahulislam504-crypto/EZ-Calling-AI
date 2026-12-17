# Advanced contact center

Plan 4.8. Dashboard: Agents page, tabs Live wall, Skills, Queue and settings, Dispositions, Quality; and My console for agents.

## Skill routing

A skill is a named ability. Agents hold skills at levels 1 to 5 (the level is for people; routing looks only at whether the agent has the skill). A call needs the workspace's default skills, plus `lang_<code>` when the customer speaks a language other than Bangla and such a skill exists.

| Mode | Effect on who is offered the call |
|---|---|
| Ignore | Skills play no part |
| Prefer | Agents with the skills first, anyone else after them |
| Only | Only agents with the skills. If nobody qualifies, the usual fallback number, customer care number and callback apply |

Skills are archived, never deleted.

## Wait queue

When a customer presses 2 and no agent can take the call now, but at least one could soon (signed in, on schedule, with the skills needed), and the queue is switched on, the customer hears their place and an estimate and may press 1 for a callback. Every announce interval the platform checks again: an agent who became free gets the call. After the longest wait the call goes to the fallback number if there is one, otherwise the usual callback request is created. A customer who hangs up leaves the queue as abandoned.

Needs a provider account that can transfer and speak text. The estimate is "about", from recent call lengths. Settings: switch, longest wait (15 to 600 s), announce interval (10 to 120 s), callback key.

## Warm transfer

With the setting "On, for providers that support it", the transfer instruction carries `warm: true` and a `whisper` line that the agent hears before the customer is connected: the order number, never a phone number. A provider declares support with `agentFeatures.warmTransfer`. The sandbox does; its simulation records the whisper.

## After-call work

Six default disposition codes (resolved, follow-up, callback promised, escalated, wrong person, customer dropped); add more, turn off, never delete. One disposition per call, set by the agent who took it or by a supervisor. A code can require a note. Notes are never edited; payment card numbers are refused. With "Require a disposition", the agent stays in wrap-up until the call has one, for at most 10 minutes after wrap-up time; the wall counts the calls still missing one.

## Screen-pop

Customer first name and language, the order, earlier calls with their dispositions and the last notes, open tickets, the AI assistant summary. The workspace chooses the fields. An agent can open only calls that were offered to them. The phone number is never shown.

## Supervisor

The wall: agents with state, skills and calls without a disposition; callers waiting; callback queue (oldest due first, numbers hidden); queue and disposition numbers for 24 hours. It refreshes every 10 seconds.

## Quality and coaching

A scorecard of up to 12 weighted criteria (five defaults). A reviewer scores a call an agent took from 1 to 5 per criterion, adds a comment and a coaching note, saves a draft, and submits. A submitted review is final; the agent sees it and may acknowledge it with a reply. Total is 0 to 100. Reviews hold scores and text only; no recording or transcript is opened. Nobody reviews their own calls.

## Softphone

When the workspace allows it and the provider declares `agentFeatures.softphone` and implements `createSoftphoneSession`, an agent can start a browser session. The platform issues and records the session; the provider carries the audio. The sandbox returns a descriptor that carries no audio.

## Privacy

The customer export lists the notes and dispositions about the customer. Erasing a customer deletes the notes and the free text of their dispositions; the codes stay for the counts.

## Permissions

| Permission | Roles |
|---|---|
| `contactcenter.read` | owner, admin, supervisor |
| `contactcenter.manage` | owner, admin, supervisor |
| `quality.review` | owner, admin, supervisor |
| `quality.read.own` | agent (and the roles above) |
| `agents.work` (existing) | agent: notes, dispositions, screen-pop, softphone |
