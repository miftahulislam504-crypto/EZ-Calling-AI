# What the assistant records, and for how long

| Data | Where | Kept | Cleared by |
|---|---|---|---|
| The words of each turn (customer and assistant) | `ai_turns.text` | 30 days by default (1 to 365) | Scheduled job when the period ends; erasure request at once. The row stays; text and the purge time are set |
| Summary of the conversation | `ai_conversations.summary` | 365 days by default (7 to 1,095) | Scheduled job; erasure request at once |
| Outcome, counts, cost, flags, intent and confidence per turn | `ai_conversations`, `ai_turns` | With the call record | Not personal words; kept for the metrics |
| Tool calls (name, arguments without customer words, result, the turn that confirmed it) | `ai_tool_calls` (append-only) | With the call record | Not edited |
| Usage and cost | `ai_usage_records` (append-only) | With the ledger | Not edited |
| Evaluation runs and reviews | `ai_evaluations`, `ai_reviews` | Kept | Reviewer notes are free text; do not put customer details in them |
| A ticket the assistant opened | `support_tickets` | Per ticket rules | Erasure redacts it with the customer |
| Generated audio | `ai_audio_cache` and object storage | Until removed | Only fixed lines are cached; lines with customer details are never cached or given an address; the audio is served only to signed-in staff of the same workspace |

Secrets (card numbers, one-time codes, passwords, PINs, national IDs) are removed before the words are stored; the customer is told not to share them. The assistant does not record the call audio.

Reading the words needs `calls.recordings.read` (not held by agents, analysts or developers) and each look is written to the audit log with the purpose `ai_transcript_review`.

A customer export (`GET /customers/{id}/export`) includes their AI conversations with the words. An erasure request clears the words and summaries of every conversation of that customer.

The disclosure is the first thing the customer hears on every call. Whether the business may store transcripts at all, for how long, and what it must tell customers beforehand is a legal question for each business (AI-05). Setting live retention periods is one of the two confirmations needed to switch the assistant on for live calls.
