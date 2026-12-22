# Regional language support

Plan sections 1 (Bangla first, multilingual-ready), 5.5 (regional dialects, code-switching) and 20 Phase 8 (regional language support). Built in part 4.
Screens: Voice Studio, Languages tab; the language picker on the Prompts tab; "Other languages" in the workflow editor.

## Honest limits

- A regional variety is written in **Bangla script** and read by the **standard Bangla voice**. No text-to-speech or speech recognition provider offers a dedicated voice for these varieties. The wording is regional; the pronunciation is not.
- All wording of English and the three regional varieties is a draft written without a native speaker. Regional wording is used in **live** calls only after a **named person** of the workspace records a review. See `language-review.md`.
- The **AI assistant** speaks Bangla only (the owner's instruction: AI training in Bangla). A call in another language skips the assistant box and follows the keypad menu.
- Waiting-queue announcements and the whisper to an agent stay in Bangla.

## The catalogue

| Code | Language | Kind | Speech | Number words | Falls back to | Live use |
|---|---|---|---|---|---|---|
| `bn` | Bangla | standard | bn-BD | Bangla | nothing (last resort) | at once |
| `en` | English | standard | en-GB | English | bn | at once |
| `syl` | Sylheti | regional | bn-BD | Bangla | bn | after a recorded review |
| `ctg` | Chittagonian | regional | bn-BD | Bangla | bn | after a recorded review |
| `rkt` | Rangpuri | regional | bn-BD | Bangla | bn | after a recorded review |

The catalogue is data (`packages/contracts/src/languages.mjs`): adding a variety is one entry and one prompt pack.

## How a workspace uses it

1. **Turn a language on** (`languages.manage`: owner and admin). Its built-in wording is added to Voice Studio as live prompts. Bangla is always on. A workspace can use at most 8 languages.
2. **Choose the default language** (it must be on and, if regional, reviewed) and whether each customer is called in their own language.
3. **Edit prompts** per language on the Prompts tab. Publishing a prompt in a reviewed regional language **withdraws the review**: nobody has read the new wording.
4. **Record a review** of a regional variety: the name of the native speaker, a note, and a confirmation that every prompt was read. It is written to the audit trail with the name.
5. **Translate workflows.** Boxes that speak (prompt, keypad question, goodbye, transfer announcement) have an "Other languages" section. The opening wording must name the business in every language. A box without wording in a language is spoken in Bangla (and tagged Bangla for the voice). The Languages tab lists the boxes still without wording.

## Which language a call uses

The customer's language (set by the website in the order event, accepted codes: `bn`, `en`, `syl`, `ctg`, `rkt`), then the fallback chain of that language (a regional variety falls back to Bangla), then the workspace default, then Bangla. A language is skipped when it is off, and in the **live** environment also when it is regional and not reviewed.
Test calls use any language that is on. The Languages tab has a "Which language would a call use?" panel that shows both outcomes for each customer language.

| Part of the call | In English | In a regional variety |
|---|---|---|
| Fixed order confirmation prompts | English pack | Regional pack, read by the Bangla voice |
| Order number, items, amount | English words ("one thousand two hundred taka"), digits one by one | Bangla number words |
| Greeting | "Hello" (unless the campaign has its own greeting) | The usual Bangla greeting |
| Lines the platform speaks itself (wrong key, silence, goodbye, no agent) | English | Regional |
| Workflow boxes | The box's English wording, else Bangla | The box's wording, else Bangla |
| AI assistant | Not available: keypad menu | Not available: keypad menu |

## Routes

`/businesses/:businessId/languages`: GET (state of every language, settings, limits), GET `coverage`, GET `explain?language=`, GET `:code/preview`, POST `:code/enable`, POST `:code/disable`, PUT `default`, PUT `settings`, POST `:code/review` (`reviewerName`, `note`, `confirmed: true`), DELETE `:code/review`.
The Voice Studio prompt routes take `language`. Reading uses `voice.read`, changing uses `languages.manage`, coverage uses `workflows.read`.

## Data

Migration `0011_marketplace_languages`: `workspace_languages` (on or off, review state, reviewer name and date, note) and `language_settings` (default language, follow the customer). Both tenant owned with row-level security. Customers keep their language in the existing language field; no existing table changed.

## Not done

- A voice for any regional variety, and speech recognition for them. Needs a provider that offers them; until then they are read by the Bangla voice.
- Native review of any wording (`language-review.md` is the sheet to hand out). The sign-off in the product records that a review happened; it cannot judge the wording.
- Regional AI assistant, regional queue announcements, and English or regional wording for the other ten workflow templates (the Order confirmation template is the one with ready translations; for the others use the editor).
- Other regions and languages (for example Noakhali speech, Chakma, Marma, Hindi, Urdu). Adding one is an entry in the catalogue plus a pack.
- Language of the screens: the dashboard stays English, by the owner's instruction.
