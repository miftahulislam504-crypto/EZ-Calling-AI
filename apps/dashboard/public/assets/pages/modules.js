// Catalog for the areas that arrive in later phases. Content comes from the project plan so the shell is honest about what each area will do.
export const MODULES = {
  calls: {
    title: 'Calls', phase: 'Phase 3', icon: 'phone', permission: 'calls.read',
    summary: 'Every call and every attempt, with its outcome, customer response and full timeline.',
    items: [['Call and attempt history', 'Answered, no answer, busy, failed, transferred, with reasons.'], ['Customer response', 'Keypad choice kept separate from the provider call outcome.'], ['Status timeline', 'Each state change with time and source.'], ['Recordings', 'Off by default; available only with a legal basis and access controls.']],
  },
  campaigns: {
    title: 'Campaigns', phase: 'Phase 3 to 5', icon: 'layers', permission: 'campaigns.read',
    summary: 'Group a trigger, eligibility rules, schedule and retry policy into a campaign you can pause or review.',
    items: [['Order confirmation', 'First campaign: confirm, talk to an agent, or request cancellation.'], ['Retry policy', 'Different handling for no answer, busy, invalid and rejected calls.'], ['Quiet hours', 'No calls from 23:00 to 07:00 in the business timezone by default.'], ['Per-campaign results', 'Answer rate, confirmation rate and cost per confirmed order.']],
  },
  'voice-studio': {
    title: 'Voice Studio', phase: 'Phase 3', icon: 'mic', permission: 'voice.read',
    summary: 'Manage the Bangla voice prompts customers hear: recordings, text-to-speech and variables.',
    items: [['Prompt library', 'Recorded audio and text-to-speech with preview.'], ['Dynamic variables', 'Customer name, order number and total in the script.'], ['Pronunciation dictionary', 'Names and brands spoken correctly.'], ['Prompt versions', 'Every change is versioned, with fallback audio.']],
  },
  customers: {
    title: 'Customers and Contact Policy', phase: 'Phase 3', icon: 'contacts', permission: 'contactpolicy.read',
    summary: 'Consent, opt-out and contact limits, enforced before every call attempt.',
    items: [['Consent records', 'Purpose, source and time for each customer.'], ['Suppression list', 'Opt-out and Do Not Call respected automatically.'], ['Contact limits', 'Daily and weekly caps with minimum gaps between calls.'], ['Phone normalization', 'Numbers stored in E.164, never merged across workspaces.']],
  },
  analytics: {
    title: 'Analytics', phase: 'Phase 4 to 8', icon: 'chart', permission: 'analytics.read',
    summary: 'See how calls perform: answer rate, confirmation funnel, cost and provider comparison.',
    items: [['Operational metrics', 'Answer, confirmation, cancellation and transfer rates.'], ['Cost per confirmed order', 'Tie spend to results.'], ['Hour and day performance', 'Find the best time to reach customers within your limits.'], ['Provider comparison', 'Success and cost by provider.']],
  },
  billing: {
    title: 'Usage and Billing', phase: 'Phase 4 and 7', icon: 'card', permission: 'billing.read',
    summary: 'Track minutes and spend now; plans, invoices and quotas arrive with the multi-business release.',
    items: [['Usage ledger', 'Immutable record of minutes, attempts and messages.'], ['Spending caps', 'Daily and monthly limits that stop calls before cost surprises.'], ['Plans and invoices', 'Starter, Growth and Business plans with overage rules.'], ['Reconciliation', 'Internal usage checked against provider invoices.']],
  },
};
