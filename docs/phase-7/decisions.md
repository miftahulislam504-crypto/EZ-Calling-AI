# Phase 7 decisions

Defaults are in place and work. Rows marked **Your decision** change money, law or what customers see; confirm or change them before you take a customer.

| ID | Decision | Default | Who decides |
|---|---|---|---|
| D7-01 | Plan prices, included usage and limits | Starter BDT 1,999, Growth 5,999, Business 14,999 a month, with the allowances in `packages/contracts/src/saas.mjs`. Placeholders. | **Your decision.** Change in Platform administration, Plans; a change is a new version and existing customers keep theirs. |
| D7-02 | Free trial | 14 days, 100 call attempts, 30 connected minutes, 20 SMS, always stops at the included amount, live calls only after verification | **Your decision** |
| D7-03 | Tax | 0 percent until you set it. VAT rate and wording are for your accountant. | **Your decision** (Platform administration, Plans, Tax) |
| D7-04 | Payment gateway | Sandbox only. Manual payments (bank, mobile wallet) are recorded by an administrator. | **Your decision**: which gateway; then an adapter is written against the port |
| D7-05 | Mail provider | Sandbox only | **Your decision** |
| D7-06 | Verification documents | Trade licence, tax certificate, incorporation certificate, authorisation letter. National identity documents are not collected (less personal data to protect). | **Your decision**, and legal advice for the telecom side |
| D7-07 | Unpaid accounts | 7 day terms, 7 day grace with live calling on, then restricted (live calls, messages and new live resources off, dashboard open), cancelled after 60 days restricted | **Your decision** (all three numbers are settings) |
| D7-08 | A restricted workspace cancels its calls (outcome blocked) rather than queueing them | Cancelled. A confirmation call placed days late is worse than none; quota holds are retried for a day, then cancelled. | Developer, change if unwanted |
| D7-09 | Billing periods | One calendar month from the start date; on a short month the day moves to the last day and stays there. Plan fee in advance, overage in arrears. | Developer |
| D7-10 | Minutes | Rounded up once per period on the total, not per call | **Your decision** (affects revenue) |
| D7-11 | Identity fields lock after verification | Legal name, type, registration and tax number need a support request to change | Developer |
| D7-12 | Closing a workspace and erasing its data | Not built. A cancelled workspace keeps everything. | **Your decision** (retention, legal) |
| D7-13 | Wallet and invoice numbering under load | In memory the transaction serialises them. On PostgreSQL they need `SELECT ... FOR UPDATE` on the subscription row and a sequence for invoice numbers before more than one API instance runs. | Developer, with the PostgreSQL run |
| D7-14 | Invitations work even when registration is closed | Yes: the invitation is the authorisation | Developer |
| D7-15 | Support target times | Urgent 2, high 8, normal 24, low 72 hours to a first reply; halved on priority support. Clock hours, not business hours. | **Your decision** (you have to meet them) |
| D7-16 | Platform administrators cannot open a workspace's data | Kept. Support works from what the customer writes and links. A time-boxed support access grant could be added. | **Your decision** |
| D7-17 | Version 0.7.0 | The API version was still 0.4.0 in Phases 5 and 6; it now matches the changelog | Developer |
