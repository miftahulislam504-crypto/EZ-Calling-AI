import { PROMPT_PACKS } from './packs.mjs';

/**
 * Translations of the official "Order confirmation" workflow, built from the prompt packs so the two never drift apart.
 * Keys are box ids of that template: the introduction, the menu question and three spoken replies.
 * @returns {Record<string, Record<string, string>>} box id to language to wording
 */
export function orderConfirmationTranslations(codes = Object.keys(PROMPT_PACKS)) {
  const out = { intro: {}, menu: {}, said_ok: {}, said_busy: {}, said_cancel: {} };
  for (const code of codes) {
    const p = PROMPT_PACKS[code]; if (!p) continue;
    out.intro[code] = `${p.intro} ${p.order_summary}`; out.menu[code] = p.menu; out.said_ok[code] = p.confirmed; out.said_busy[code] = p.transfer_failed; out.said_cancel[code] = p.cancellation_received;
  }
  return out;
}
