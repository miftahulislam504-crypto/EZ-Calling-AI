# 06. Number, Caller ID and Compliance Checklist

Plan reference: sections 6.1, 15.2 and the legal notice at the end of 15.2. This checklist lists questions to answer; it contains no legal conclusions. Bangladesh commercial calling, caller ID, telecom authorization, data protection, consumer protection and cross-border data rules must be confirmed with a qualified legal or compliance advisor and a licensed provider before launch. The platform's consent and opt-out controls are not a substitute for legal approval.

## Numbers and caller ID

| ID | Question | Answer source | Status |
|---|---|---|---|
| C-01 | Which number type can we present: mobile, landline, short code or provider pool? | Provider | Open |
| C-02 | Is our own business number allowed as caller ID, and how is it verified? | Provider and regulator | Open |
| C-03 | Are international-routed calls with a +880 caller ID blocked, and how does the provider avoid that? | Provider | Open |
| C-04 | What documents and lead time are needed for number provisioning (business registration, address proof)? | Provider | Open |
| C-05 | Will customers be able to call the number back, and where does that call land? | Provider and owner | Open |
| C-06 | Are there per-number call volume or short-duration thresholds that trigger blocking? | Provider | Open |

## Regulatory

| ID | Question | Answer source | Status |
|---|---|---|---|
| C-10 | Is the provider authorized under Bangladesh telecom rules to terminate our traffic? Obtain licence evidence. | Provider and advisor | Open |
| C-11 | Are automated or pre-recorded calls permitted for transactional order confirmation? Any registration needed? | Advisor and regulator | Open |
| C-12 | Is there a do-not-call or do-not-disturb mechanism we must check before calling? | Advisor and regulator | Open |
| C-13 | Permitted calling hours; confirm the quiet-hours default in OD-04 (owner decision: no calls 23:00 to 07:00). | Advisor | Open |
| C-14 | Consent text and record keeping for transactional calls at checkout (OD-08). | Advisor | Open |
| C-15 | Rules for recording calls and storing transcripts; keep recording off until answered. | Advisor | Open |
| C-16 | Personal data protection obligations, data location and cross-border processing for call data. | Advisor | Open |
| C-17 | Required identification at the start of a call (already designed in P01 and rule R-13). | Advisor | Open |
| C-18 | How opt-out requests must be accepted and how fast they must be honoured (OD-11). | Advisor | Open |

## Platform controls already designed (plan 15.2)

Business and purpose announced at call start; transactional and promotional calls separated; consent captured by purpose and source; opt-out and suppression checked before every attempt; frequency limits; quiet hours; recording off by default; separate retention for metadata, audio and transcripts; export and deletion process; no sensitive data in logs or prompts; no OTP, password or card collection by AI; human escalation for complaints.

## Exit

Phase 0 is complete for this area when every row is answered in writing, the answers are stored under `evidence/`, and the owner has recorded any residual risk.
