// Both legacy fields allowed 4,000 characters, plus one newline when joined.
export const serviceOrderRecommendationsLimit = 8001;

export function serviceOrderRecommendations(order) {
  return [order?.urgentRecommendations, order?.recommendations]
    .map((text) => typeof text === 'string' ? text.trim() : '')
    .filter(Boolean)
    .join('\n');
}
