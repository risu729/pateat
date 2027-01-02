const randomIds = /[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}/gu;

/**
 * `value` as JSON without the ids made by `crypto.randomUUID()`, for a test that a card number
 * or other digits are not in it: one random id in 2,000 to 4,000 holds any given four digits.
 */
export const withoutRandomIds = (value: unknown) => JSON.stringify(value).replaceAll(randomIds, "");
