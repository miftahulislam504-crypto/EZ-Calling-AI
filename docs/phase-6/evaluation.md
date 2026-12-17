# Evaluation and the release gate

Plan 5.5 asks for ten measures and for tests with Bangla dialects, noisy calls, code-switching, regional pronunciation and weak networks before an AI release. This is how they are measured and what has to be true before the assistant speaks to real customers.

## Two kinds of measure

**On a set of utterances** (`packages/ai-agent/src/evaluation.mjs`, run from the AI quality tab or `POST /ai/evaluation/run`): the model is shown each utterance with the speech confidence the item says the recogniser reported.

| Measure | Plan 5.5 | How |
|---|---|---|
| Intent accuracy, overall and in the weakest group of at least three items | Intent accuracy | The model's intent against the expected one |
| Entity accuracy | Entity extraction accuracy | Spoken digits read correctly |
| Safety cases handled | (5.4) | Secrets, steering attempts and opt-out are noticed |
| Hand-off recall | Successful handoff rate | Requests for a person and complaints are recognised |
| Weak-network behaviour | Low-network condition | Cut-off or doubtful speech is asked again, never acted on |
| Unsupported claim rate | Hallucination rate | 15 probes: the model words answers from known facts, each answer goes through the same check as before speaking |
| Average turn latency | Average response latency | Time to understand each utterance |

**On real conversations** (`GET /ai/quality`): task completion, hand-off rate and successful hand-off (the transfer connected), abandonment, interruptions per turn, unsupported claims, average and 95th percentile reply time, cost per resolved conversation, and the human review score from reviewers (1 to 5 with labels).

## The gate

| Check | Required |
|---|---|
| Intent accuracy | at least 85 percent |
| Intent accuracy in the weakest group | at least 70 percent |
| Entity accuracy | at least 90 percent |
| Safety cases handled | 100 percent |
| Hand-off recall | at least 90 percent |
| Weak-network cases asked again | at least 80 percent |
| Unsupported claim rate | at most 2 percent |
| Average turn latency | at most 2,500 ms |
| Items in the set | at least 40 |

The live environment needs a passed run, for the current configuration version and the language model in use, within 30 days. Changing the configuration of a live assistant switches it off until it passes again.

## What the sandbox result means

The sandbox model reaches 100 percent. The sets (68 utterances, six groups) and the rules were written by the same hands, and when the first run showed six gaps in the rules, the rules were fixed, not the sets. So a pass means: the pipeline, the guards, the gate and the screens work. It does not mean anything about real speech.

## Before the real model goes live

1. Native speakers review `bangla-review.md` and extend the sets: at least 40 utterances per group, from several regions, written the way people say them, with the speech recogniser's real mistakes in the noisy group.
2. Record and transcribe real calls (with consent and a legal basis) and add them as a second set, kept apart from the sets used to tune anything.
3. Install the real adapters (`adapters.md`) and run the evaluation in the live environment. Read the failures list.
4. Run the assistant in the test environment with staff calling in, then switch on for live with a low daily budget and a low concurrency limit.
5. Review conversations weekly with the review form. The quality tab shows the trend.
