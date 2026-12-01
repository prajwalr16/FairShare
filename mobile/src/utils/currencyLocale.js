export function getCurrencyLocale(currency) {
  const code = String(currency || 'INR').trim().toUpperCase();
  return code === 'INR' ? 'en-IN' : 'en-US';
}
