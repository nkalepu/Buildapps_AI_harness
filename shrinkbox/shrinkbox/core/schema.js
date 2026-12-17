// A small JSON Schema validator (just the keywords we use) plus the sender-triage schema.
// Returns a list of readable errors; an empty list means the value is valid.

export function validate(value, schema, path = '$') {
  const errors = [];
  const type = (v) => (v === null ? 'null' : Array.isArray(v) ? 'array' : Number.isInteger(v) ? 'integer' : typeof v);
  const matches = (t, v) => (t === 'number' ? typeof v === 'number' && Number.isFinite(v) : type(v) === t);

  if (schema.type && !matches(schema.type, value)) {
    return [`${path}: expected ${schema.type}, got ${type(value)}`];
  }
  if (schema.enum && !schema.enum.includes(value)) {
    errors.push(`${path}: must be one of ${schema.enum.map((e) => JSON.stringify(e)).join(', ')} (got ${JSON.stringify(value)})`);
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: must be >= ${schema.minimum}`);
    if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: must be <= ${schema.maximum}`);
  }
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${path}: must be at least ${schema.minLength} characters`);
    if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${path}: must be at most ${schema.maxLength} characters (got ${value.length})`);
  }
  if (Array.isArray(value)) {
    if (schema.minItems != null && value.length < schema.minItems) errors.push(`${path}: needs at least ${schema.minItems} items`);
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path}: needs at most ${schema.maxItems} items`);
    if (schema.items) value.forEach((item, i) => errors.push(...validate(item, schema.items, `${path}[${i}]`)));
  }
  if (type(value) === 'object') {
    for (const key of schema.required || []) {
      if (!(key in value)) errors.push(`${path}: missing required property "${key}"`);
    }
    for (const [key, sub] of Object.entries(schema.properties || {})) {
      if (key in value) errors.push(...validate(value[key], sub, `${path}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(value)) {
        if (!(key in (schema.properties || {}))) errors.push(`${path}: unexpected property "${key}"`);
      }
    }
  }
  return errors;
}

export const CATEGORIES = ['newsletter', 'promotion', 'social', 'transactional', 'account_security', 'other'];

// What we ask the model to return for one sender.
export const TRIAGE_SCHEMA = {
  type: 'object',
  properties: {
    category: { type: 'string', enum: CATEGORIES },
    safe_to_bulk_delete: { type: 'boolean' },
    confidence: { type: 'number', minimum: 0, maximum: 1 },
    reason: { type: 'string', minLength: 1, maxLength: 200 },
  },
  required: ['category', 'safe_to_bulk_delete', 'confidence', 'reason'],
  additionalProperties: false,
};

export const TRIAGE_SYSTEM = `You help a person clean up their Gmail inbox. You are given one sender of mailing-list email (name, address, number of emails, how long since the last one). Classify the sender.
Categories: newsletter (editorial/digests), promotion (sales, coupons, marketing), social (social network notifications), transactional (receipts, orders, shipping, bills, statements), account_security (sign-in codes, password resets, security alerts), other.
safe_to_bulk_delete is true only for newsletter, promotion and social senders. It is false for transactional and account_security, because those emails may be needed later as records.
Reply with JSON only: {"category", "safe_to_bulk_delete", "confidence" (0 to 1), "reason" (one short sentence)}.`;

export const describeSender = (s) =>
  `Sender name: ${s.name || '(none)'}\nSender address: ${s.email}\nEmails received: ${s.count}\nDays since last email: ${s.daysSinceLast}`;
