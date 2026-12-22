// Workflow marketplace (plan section 20 Phase 8: "workflow marketplace/templates", plan 4.6 "approved script templates").
// A listing is a workflow or a Voice Studio script pack that one publisher shares. Installing always creates a draft or draft prompt versions in the
// installing workspace; nothing runs until that workspace has tested and published it through its own gates.

export const LISTING_KINDS = Object.freeze({
  workflow: { label: 'Workflow', description: 'A complete workflow definition. Installing creates a draft workflow.' },
  script_pack: { label: 'Voice script pack', description: 'Wording for the fixed order confirmation prompts in one language. Installing creates draft prompt versions in Voice Studio.' },
});
export const LISTING_KIND_IDS = Object.freeze(Object.keys(LISTING_KINDS));

export const LISTING_CATEGORIES = Object.freeze({
  order_confirmation: 'Order confirmation', delivery: 'Delivery', payments: 'Payments', appointments: 'Appointments and bookings', feedback: 'Feedback and surveys',
  support: 'Support and callbacks', marketing: 'Promotional follow-up', voice_scripts: 'Voice scripts', other: 'Other',
});
export const LISTING_CATEGORY_IDS = Object.freeze(Object.keys(LISTING_CATEGORIES));

export const PUBLISHER_TYPES = Object.freeze(['platform', 'business']);
export const LISTING_VISIBILITY = Object.freeze(['public', 'unlisted']);
/** in_review: waiting for the platform team. published: can be installed. rejected: the reviewer said no. delisted: hidden and closed to new installs. */
export const LISTING_STATUSES = Object.freeze(['in_review', 'published', 'rejected', 'delisted']);
export const VERSION_STATUSES = Object.freeze(['in_review', 'published', 'rejected']);
export const LISTING_SORTS = Object.freeze(['popular', 'newest', 'rating']);
export const REPORT_REASONS = Object.freeze({ misleading: 'Misleading description', unsafe_wording: 'Unsafe or deceptive wording', private_data: 'Contains private data', spam: 'Spam or advertising', broken: 'Does not work', other: 'Something else' });
export const REPORT_STATUSES = Object.freeze(['open', 'dismissed', 'actioned']);
export const REVIEW_STATUSES = Object.freeze(['visible', 'hidden']);
export const INSTALL_SOURCES = Object.freeze(['install', 'update']);

export const MARKET_LIMITS = Object.freeze({
  title: { min: 3, max: 80 }, summary: { min: 10, max: 200 }, description: { max: 2000 }, tags: { max: 6, min: 2, length: 24 }, changelog: { max: 300 },
  reviewText: { max: 500 }, rating: { min: 1, max: 5 }, reportDetail: { max: 500 }, decisionNote: { max: 500 },
  maxListingsPerBusiness: 20, maxVersionsPerListing: 50, definitionMaxBytes: 200_000, pageSize: { default: 12, max: 48 }, parameterMax: 8,
  reportsToHide: 3, // a public listing with this many open reports from different workspaces is hidden until a reviewer looks
});

/** What a platform listing can promise and what it cannot (shown on the screen and in the documents). */
export const MARKET_RULES = Object.freeze([
  'Installing never publishes anything. A workflow arrives as a draft and must pass your own simulation and publish checks; prompts arrive as drafts.',
  'Settings that belong to one workspace (segments, message templates, provider accounts, phone numbers, caller IDs, brand names) are removed from a shared workflow and listed as requirements.',
  'A listing cannot contain phone numbers, email addresses, web addresses, card numbers or requests for passwords and one-time codes.',
  'All listings are free in this release. There is no paid listing and no revenue share.',
  'Listings from other businesses are not endorsed by the platform. Read the boxes and the wording before you publish an installed workflow.',
]);
