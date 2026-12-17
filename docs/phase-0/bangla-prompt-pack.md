# Bangla Prompt Pack (Order Confirmation)

Plan reference: sections 4.6 (Voice Studio), 4.7 (Fixed IVR MVP), 5.4 (AI must disclose its automated nature). Language policy: the product UI is English; all spoken content and, later, AI training material are Bangla.

Status: DRAFT for Phase 0 provider tests. A native Bangla speaker must review every prompt for wording, tone and pronunciation before any production use (checklist at the end).

## Variables

| Variable | Meaning | Rule |
|---|---|---|
| `{greeting}` | Opening greeting | Owner decision OD-10. Keep neutral unless the owner chooses a specific greeting. |
| `{business_name}` | Business name as spoken | Add to the pronunciation dictionary if it is an English or brand name. |
| `{order_number}` | Spoken order reference | Prefer a short numeric reference read digit by digit. Do not read long alphanumeric IDs. |
| `{item_summary}` | Short item summary | One or two items; otherwise say the number of items. |
| `{total_amount}` | Order total in Taka | Spoken as Bangla number words. |

Only the data needed for the call is spoken. Never speak a full address, payment detail, OTP or password.

## Prompts

### P01 - Introduction and purpose

- Plays: first, always.
- Variables: `{greeting}`, `{business_name}`, `{order_number}`

> {greeting}। আমরা {business_name} থেকে স্বয়ংক্রিয়ভাবে কল করছি। আপনার অর্ডার নম্বর {order_number} নিশ্চিত করার জন্য এই কলটি করা হয়েছে।

### P02 - Order summary

- Variables: `{item_summary}`, `{total_amount}`

> আপনি {item_summary} অর্ডার করেছেন। মোট মূল্য {total_amount} টাকা।

### P03 - Main menu

- Collects one DTMF digit: 1, 2 or 3.

> অর্ডারটি নিশ্চিত করতে এক চাপুন। কাস্টমার কেয়ারের সাথে কথা বলতে দুই চাপুন। অর্ডার বাতিলের অনুরোধ করতে তিন চাপুন।

### P04 - Order confirmed

> ধন্যবাদ। আপনার অর্ডারটি নিশ্চিত করা হয়েছে।

### P05 - Transfer to customer care

> অনুগ্রহ করে অপেক্ষা করুন। আপনাকে কাস্টমার কেয়ার প্রতিনিধির সাথে সংযুক্ত করা হচ্ছে।

### P06 - Transfer failed or no agent available

> দুঃখিত, এই মুহূর্তে কোনো প্রতিনিধি কথা বলার জন্য উপলব্ধ নেই। আমরা আপনাকে পরে আবার কল করব।

### P07 - Cancellation request received

- A request, not a cancellation (rule R-07).

> আপনার অর্ডার বাতিলের অনুরোধ গ্রহণ করা হয়েছে। আমাদের প্রতিনিধি বিষয়টি যাচাই করে আপনাকে জানাবেন।

### P08 - Invalid input

> দুঃখিত, আপনার দেওয়া উত্তরটি বোঝা যায়নি। অনুগ্রহ করে এক, দুই অথবা তিন চাপুন।

### P09 - No input

> আমরা কোনো উত্তর পাইনি।

### P10 - Goodbye

> ধন্যবাদ। ভালো থাকবেন।

### P11 - Static fallback audio

- Pre-recorded, contains no variables. Played when dynamic audio or TTS is unavailable.

> আপনার অর্ডার সম্পর্কে একটি গুরুত্বপূর্ণ বিষয় নিশ্চিত করতে আমরা কল করেছিলাম। অনুগ্রহ করে আমাদের কাস্টমার কেয়ারে যোগাযোগ করুন।

### P12 - Test call notice (Phase 0 tests only)

- Played before P01 during provider tests so that listeners know the call is a test.

> এটি একটি পরীক্ষামূলক কল। অনুগ্রহ করে নির্দেশনা অনুযায়ী বোতাম চাপুন।

## Phase 0 intelligibility test sentences

Used by test group B to compare recorded audio against TTS. Each listener rates 1 to 5.

| ID | Purpose | Sentence |
|---|---|---|
| S1 | Number words | মোট মূল্য এক হাজার দুইশো টাকা। |
| S2 | Number words | মোট মূল্য নয়শো নিরানব্বই টাকা। |
| S3 | Digit by digit | আপনার অর্ডার নম্বর এক, শূন্য, শূন্য, শূন্য, এক। |
| S4 | Quantity | আপনি দুইটি পণ্য অর্ডার করেছেন। |
| S5 | Brand name in Bangla script | আমরা এখানে {business_name} থেকে কল করছি। (use the real business name) |
| S6 | Code switching | আপনার অর্ডার কনফার্ম করতে ওয়ান চাপুন। (checks English loan words) |

## Audio production notes

- Provide each prompt as a separate file. Confirm the accepted format with the provider; telephony audio is commonly 8 kHz mono, and some providers accept MP3 or WAV only.
- Keep each prompt short and leave about half a second of silence at the end.
- Record in a quiet room with one speaker; use the same speaker for all prompts.
- Keep recorded variants and TTS variants side by side for the B tests.
- Audio files that contain personal data must not be placed on public URLs (plan 4.6).

## Review checklist (native speaker)

- Wording is natural and polite for a phone call to a customer.
- Numbers, currency and digit sequences are spoken correctly.
- Business and brand names are pronounced correctly (add a pronunciation dictionary entry if not).
- The call clearly says it is automated and who is calling.
- The three keypad choices cannot be confused with each other.
- Regional pronunciation is acceptable for the main customer regions.
