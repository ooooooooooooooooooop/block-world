import { CURRENCY, PRODUCTS, quoteProduct, quoteSharedRideFee } from './economy-catalog.mjs';
import { message } from './i18n.mjs';

export function formatCoins(amount) {
  const safe = Number.isFinite(amount) ? amount : 0;
  return message`${safe} ${CURRENCY.name}`;
}

export function settlementOffer(balance, quote = quoteSharedRideFee, pricingContext = {}) {
  const price = quote('shared-bike', 1);
  const affordable = value => Number.isFinite(balance) && Number.isFinite(value) && value > 0 && balance >= value;
  const bike = { id: 'shared-bike', price, affordable: affordable(price) };
  const products = Object.entries(PRODUCTS)
    .filter(([, item]) => item.name && !['phone', 'vehicle-rental'].includes(item.kind))
    .map(([id, { name }]) => ({ id, name, price: quoteProduct(id, pricingContext) }))
    .filter(item => affordable(item.price))
    .sort((a, b) => a.price - b.price)
    .slice(0, bike.affordable ? 1 : 2);
  return { ...bike, products };
}
