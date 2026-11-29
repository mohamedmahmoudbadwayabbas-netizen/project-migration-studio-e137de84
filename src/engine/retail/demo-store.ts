import type { RetailScenario } from './types.js';

/** Sample electronics store used until a real store is connected. Numbers are illustrative. */
export const DEMO_STORE: RetailScenario = {
  storeName: 'تك زون للإلكترونيات',
  currency: 'EGP',
  cash: 400000,
  horizonDays: 30,
  warehouseCapacity: 9000,
  holdingRatePerMonth: 0.05,
  skus: [
    { id: 'CH-20W', name: 'شاحن سريع 20 واط', category: 'شواحن', supplier: 'البركة للاستيراد', price: 450, cost: 260, stock: 90, dailyDemand: 28, leadTimeDays: 5, moq: 100, volume: 1, bulkOffer: { minQty: 1500, discountPct: 6 } },
    { id: 'CB-TC', name: 'كابل Type-C مضفّر', category: 'كابلات', supplier: 'النور للإكسسوارات', price: 150, cost: 70, stock: 1400, dailyDemand: 35, leadTimeDays: 7, moq: 300, volume: 0.5, bulkOffer: { minQty: 1000, discountPct: 8 } },
    { id: 'EB-X', name: 'سماعة بلوتوث موديل X', category: 'سماعات', supplier: 'جلوبال تك', price: 1100, cost: 720, stock: 260, dailyDemand: 2, leadTimeDays: 20, moq: 50, volume: 2 },
    { id: 'EB-PRO', name: 'سماعة لاسلكية Pro', category: 'سماعات', supplier: 'جلوبال تك', price: 2400, cost: 1650, stock: 25, dailyDemand: 6, leadTimeDays: 12, moq: 30, volume: 2 },
    { id: 'PB-10K', name: 'باور بانك 10000mAh', category: 'شواحن', supplier: 'البركة للاستيراد', price: 800, cost: 520, stock: 60, dailyDemand: 14, leadTimeDays: 6, moq: 50, volume: 2 },
    { id: 'LP-ECO', name: 'لابتوب اقتصادي 15.6"', category: 'لابتوب', supplier: 'المتحدة للحاسبات', price: 21500, cost: 18700, stock: 6, dailyDemand: 1.5, leadTimeDays: 10, moq: 5, volume: 12 },
    { id: 'MS-GM', name: 'ماوس ألعاب RGB', category: 'إكسسوارات ألعاب', supplier: 'النور للإكسسوارات', price: 650, cost: 330, stock: 40, dailyDemand: 9, leadTimeDays: 8, moq: 40, volume: 1 },
    { id: 'KB-MEC', name: 'كيبورد ميكانيكي', category: 'إكسسوارات ألعاب', supplier: 'النور للإكسسوارات', price: 1500, cost: 900, stock: 18, dailyDemand: 4, leadTimeDays: 8, moq: 20, volume: 3 },
    { id: 'SW-FIT', name: 'ساعة ذكية رياضية', category: 'ساعات', supplier: 'جلوبال تك', price: 1900, cost: 1350, stock: 140, dailyDemand: 1, leadTimeDays: 18, moq: 40, volume: 1 },
    { id: 'SC-GL', name: 'اسكرينة زجاج للموبايل', category: 'إكسسوارات', supplier: 'النور للإكسسوارات', price: 120, cost: 25, stock: 300, dailyDemand: 40, leadTimeDays: 4, moq: 500, volume: 0.2 },
  ],
};
