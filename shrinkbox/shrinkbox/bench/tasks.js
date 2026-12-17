// Baseline task set: classify one mailing-list sender. Synthetic senders, hand-labelled.
// A reply counts as a success when BOTH category and safe_to_bulk_delete match.
const t = (name, email, count, daysSinceLast, category) => ({
  sender: { name, email, count, daysSinceLast },
  expect: { category, safe_to_bulk_delete: ['newsletter', 'promotion', 'social'].includes(category) },
});

export const TASKS = [
  t('The Morning Brief', 'digest@morningbrief.example', 212, 1, 'newsletter'),
  t('Substack: Tech Weekly', 'techweekly@substack.example', 64, 6, 'newsletter'),
  t('Harvard Business Review Alerts', 'alerts@hbr-news.example', 130, 3, 'newsletter'),
  t('ShoeBarn Deals', 'deals@shoebarn.example', 340, 2, 'promotion'),
  t('Urban Threads - 40% OFF', 'offers@urbanthreads.example', 188, 1, 'promotion'),
  t('Hotel Stay Rewards', 'promo@staywell.example', 57, 14, 'promotion'),
  t('LinkedIn', 'notifications-noreply@linkedin.example', 410, 1, 'social'),
  t('Facebook', 'notification@facebookmail.example', 95, 9, 'social'),
  t('Pinterest Pins for You', 'pins@pinterest.example', 73, 4, 'social'),
  t('Amazon.com Order Update', 'shipment-tracking@amazon.example', 88, 2, 'transactional'),
  t('PayPal Receipts', 'service@paypal.example', 41, 11, 'transactional'),
  t('City Power & Light Billing', 'billing@citypower.example', 24, 20, 'transactional'),
  t('Google Security', 'no-reply@accounts.google.example', 17, 5, 'account_security'),
  t('Chase Alerts', 'alerts@chase-secure.example', 52, 7, 'account_security'),
  t('GitHub', 'noreply@github.example', 301, 0, 'other'),
  t('Westside Community Choir', 'info@westsidechoir.example', 12, 33, 'other'),
];
