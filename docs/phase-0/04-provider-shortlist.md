# 04. Provider Shortlist

Plan reference: sections 6.1, 6.2, 20 (Phase 0). Rule from the plan: no capability is assumed from a marketing page; sandbox tests are not enough, real mobile-network tests are mandatory.

Status of every item below: UNVERIFIED. The notes come from public pages found on 2026-11-22 and only indicate what to ask and test. Nothing here is a recommendation yet.

## Candidate groups

| Group | Why it is on the list | Main risk to test |
|---|---|---|
| A. Global CPaaS (for example Twilio; others such as Vonage, Plivo, Telnyx and Sinch to be checked) | Mature APIs, signed webhooks, status callbacks, good documentation | Caller ID acceptance on Bangladesh mobile networks, Bengali TTS quality, per-minute price, regulatory limits |
| B. Bangladesh IVR or order-confirmation vendors (for example PingoLine) | Built for local e-commerce order confirmation with Bangla prompts | Fit with our 1/2/3 menu, webhook security, SLA, data handling, lock-in |
| C. Self-hosted PBX (Asterisk or FreeSWITCH) with a SIP trunk from a licensed local operator | Full control of audio, DTMF and transfer; strong fit for a provider adapter | Operations burden, trunk licensing, concurrency planning, own monitoring |

## Public information found (to verify, not to rely on)

| Topic | What the source says | Source |
|---|---|---|
| Twilio Bangladesh regulatory page | Twilio publishes country regulatory guidance for Bangladesh, including local address and documentation expectations for number requirements, and states it is not legal advice | https://www.twilio.com/en-us/guidelines/bd/regulatory |
| Twilio voice guidance | Twilio notes that caller ID and DTMF support are the two features that commonly differ by country and must be understood per country | https://www.twilio.com/en-us/blog/announcing-country-specific-guidelines-placing-voice-calls-around-globe |
| Telerivet | States outgoing voice calls can be sent through Twilio using a verified caller ID in Bangladesh, and that IVR is not supported for calls received through its gateway app | https://telerivet.com/product/voice/country/BD |
| PingoLine (Laravel SDK page) | Describes automated order-confirmation IVR calls with Bangla or Banglish prompts, key 1 confirm and key 2 cancel, and a webhook secret. The 1/2/3 menu with a separate cancellation request must be confirmed with the vendor | https://packagist.org/packages/pingoline/laravel-sdk |
| Talk360 help article | Third-party article stating that calls between Bangladeshi numbers routed as internet calls with a +880 caller ID are blocked by carriers under BTRC rules. Treat as a caller ID risk signal that must be confirmed with each provider and the regulator | https://help.talk360.com/en/articles/711452-why-voip-calls-between-bangladeshi-numbers-don-t-work |
| Practitioner posts | Bangla and English IVR call centres on Asterisk or Issabel with SIP trunks are being deployed in Bangladesh, which supports the self-hosted group as feasible | public LinkedIn and freelance listings (informal) |

## Selection process

1. Send the vendor questionnaire below to at least one provider from each group.
2. Record every answer in `data/provider-results.template.json` (copy it to `provider-results.json`) with the evidence type.
3. Run the real-network test plan (05-provider-test-plan.md) against the top two or three candidates.
4. Score with `npm run phase0:score -- docs/phase-0/data/provider-results.json`.
5. Record limitations in 08-provider-limitations-register.md.
6. A provider is eligible only when every hard gate passes with the required evidence.

## Vendor questionnaire

1. Which Bangladesh mobile operators do you terminate on directly, and through which licensed partner?
2. Which caller ID can we present on outbound calls to Bangladesh mobiles? How is it approved and how long does approval take?
3. Do outbound automated calls need any approval from you or the regulator, and what documents are needed from our business?
4. Bengali support: recorded audio playback, TTS voices, SSML or pronunciation control?
5. DTMF: detection method, timeout and digit-length controls, whether digits can be pressed during playback.
6. Call control: transfer or bridge to a Bangladesh phone number, warm versus cold transfer, billing of the transferred leg.
7. Status callbacks: list of statuses, timestamps, signature scheme, retry policy when our endpoint fails, ordering guarantees.
8. Status API: can we query a call by our own reference or idempotency key after a timeout?
9. Limits: concurrent calls, calls per second, how throttling is reported.
10. Pricing: rate per minute, billing increment, minimum charge, charges for unanswered or failed calls, number rental, TTS charges.
11. Data: where call data and any recordings are stored, retention periods, deletion on request, sub-processors.
12. Reliability: uptime commitment, support hours and escalation path, incident communication.
13. AI readiness: real-time media streaming, supported audio formats and latency.
14. Exit: data export, number portability, notice periods.
