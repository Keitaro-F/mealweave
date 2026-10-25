import type { Food, Nutrients, Source } from './types';

export const CATALOG_VERSION = '日本食品標準成分表（八訂）増補2023年';
export const CATALOG_VERIFIED_AT = '2026-10-25';

function source(group: number, code: string): Source {
  return {
    name: '文部科学省 食品成分データベース',
    url: `https://fooddb.mext.go.jp/details/details.pl?ITEM_NO=${group}_${code}_7`,
    version: CATALOG_VERSION,
  };
}

function values(energyKcal: number, proteinG: number, fatG: number, carbsG: number, fiberG: number | null, saltG: number | null): Nutrients {
  return { energyKcal, proteinG, fatG, carbsG, fiberG, saltG };
}

/**
 * A deliberately small, verified catalog. All values are per 100 g edible portion.
 * carbsG is the source's 炭水化物, not 利用可能炭水化物 or 糖質.
 * Source-reported energy is retained; energy is not recomputed using a 4/9/4 rule.
 * Values in parentheses are source estimates, including (0); a dash is unknown.
 * Portion buttons are app-defined weight estimates, not MEXT portion standards.
 */
export const FOODS: Food[] = [
  { id: 'mext-01088', name: 'ごはん（精白米・炊飯後）', category: '穀類', aliases: ['白米', 'ご飯', 'ライス', 'うるち米', 'rice'], per100g: values(156, 2.5, 0.3, 37.1, 1.5, 0), source: source(1, '01088'), portionGrams: 150, portionLabel: '茶碗1杯の目安' },
  { id: 'mext-01004', name: 'オートミール（乾燥）', category: '穀類', aliases: ['えんばく', 'オーツ', 'oats'], per100g: values(350, 13.7, 5.7, 69.1, 9.4, 0), source: source(1, '01004'), portionGrams: 30, portionLabel: '1食の重量例' },
  { id: 'mext-13003', name: '普通牛乳', category: '乳類', aliases: ['牛乳', 'ミルク', 'milk'], per100g: values(61, 3.3, 3.8, 4.8, 0, 0.1), source: source(13, '13003'), portionGrams: 200, portionLabel: '200g' },
  { id: 'mext-07107', name: 'バナナ（生・皮を除く）', category: '果実類', aliases: ['バナナ', 'banana'], per100g: values(93, 1.1, 0.2, 22.5, 1.1, 0), source: source(7, '07107'), portionGrams: 100, portionLabel: '可食部100g' },
  { id: 'mext-11220', name: '鶏むね肉（皮なし・生）', category: '肉類', aliases: ['鶏胸肉 生', 'とりむね 生', 'chicken raw'], per100g: values(105, 23.3, 1.9, 0.1, 0, 0.1), source: source(11, '11220'), portionGrams: 100, portionLabel: '生の可食部100g' },
  { id: 'mext-11288', name: '鶏むね肉（皮なし・焼き）', category: '肉類', aliases: ['鶏胸肉 焼き', 'とりむね 焼き', 'chicken cooked'], per100g: values(177, 38.8, 3.3, 0.1, 0, 0.2), source: source(11, '11288'), portionGrams: 100, portionLabel: '焼いた後の可食部100g' },
  { id: 'mext-12005', name: 'ゆで卵（全卵・殻を除く）', category: '卵類', aliases: ['ゆでたまご', 'ゆで卵', 'boiled egg'], per100g: values(134, 12.5, 10.4, 0.3, 0, 0.3), source: source(12, '12005'), portionGrams: 50, portionLabel: '1個の可食部の目安' },
  { id: 'mext-04032', name: '木綿豆腐', category: '豆類', aliases: ['もめん豆腐', '豆腐 木綿', 'tofu'], per100g: values(73, 7, 4.9, 1.5, 1.1, 0), source: source(4, '04032'), portionGrams: 150, portionLabel: '150g' },
  { id: 'mext-06264', name: 'ブロッコリー（花序・ゆで）', category: '野菜類', aliases: ['ゆでブロッコリー', 'broccoli'], per100g: values(30, 3.9, 0.4, 5.2, 4.3, 0), source: source(6, '06264'), portionGrams: 80, portionLabel: '80g' },
  { id: 'mext-06268', name: 'ほうれん草（ゆで・通年平均）', category: '野菜類', aliases: ['ほうれんそう', 'ゆでほうれん草', 'spinach'], per100g: values(23, 2.6, 0.5, 4, 3.6, 0), source: source(6, '06268'), portionGrams: 70, portionLabel: '70g' },
  { id: 'mext-06182', name: '赤色トマト（生）', category: '野菜類', aliases: ['トマト', 'とまと', 'tomato'], per100g: values(20, 0.7, 0.1, 4.7, 1, 0), source: source(6, '06182'), portionGrams: 150, portionLabel: '可食部150g' },
  { id: 'mext-06212', name: 'にんじん（皮つき・生）', category: '野菜類', aliases: ['人参', 'ニンジン', 'carrot'], per100g: values(35, 0.7, 0.2, 9.3, 2.8, 0.1), source: source(6, '06212'), portionGrams: 50, portionLabel: '50g' },
];

export type Micronutrients = {
  potassiumMg: number | null;
  calciumMg: number | null;
  magnesiumMg: number | null;
  ironMg: number | null;
  vitaminCMg: number | null;
  iodineUg: number | null;
  seleniumUg: number | null;
};

function micros(potassiumMg: number, calciumMg: number, magnesiumMg: number, ironMg: number, vitaminCMg: number, iodineUg: number | null, seleniumUg: number | null): Micronutrients {
  return { potassiumMg, calciumMg, magnesiumMg, ironMg, vitaminCMg, iodineUg, seleniumUg };
}

/** Verified additional fields retained for future micronutrient views, not yet aggregated. */
export const FOOD_MICRONUTRIENTS_PER100G: Record<string, Micronutrients> = {
  'mext-01088': micros(29, 3, 7, 0.1, 0, 0, 1),
  'mext-01004': micros(260, 47, 100, 3.9, 0, 0, 18),
  'mext-13003': micros(150, 110, 10, 0, 1, 16, 3),
  'mext-07107': micros(360, 6, 32, 0.3, 16, 0, 1),
  'mext-11220': micros(370, 4, 29, 0.3, 3, 0, 17),
  'mext-11288': micros(570, 7, 47, 0.5, 4, 0, 29),
  'mext-12005': micros(130, 47, 11, 1.5, 0, 20, 25),
  'mext-04032': micros(110, 93, 57, 1.5, 0, 6, 4),
  'mext-06264': micros(210, 41, 17, 0.9, 55, null, 1),
  'mext-06268': micros(490, 69, 40, 0.9, 19, 1, 3),
  'mext-06182': micros(210, 7, 9, 0.2, 15, null, 1),
  'mext-06212': micros(300, 28, 10, 0.2, 6, null, null),
};

/** Preserve qualifiers where numeric conversion loses source meaning. Tr is not zero. */
export const FOOD_SOURCE_QUALIFIERS: Record<string, Record<string, string>> = {
  'mext-01088': { vitaminCMg: '(0)' },
  'mext-01004': { vitaminCMg: '(0)' },
  'mext-13003': { fiberG: '(0)' },
  'mext-11220': { fiberG: '(0)' },
  'mext-11288': { fiberG: '(0)' },
  'mext-06264': { iodineUg: '-' },
  'mext-06182': { iodineUg: 'Tr' },
  'mext-06212': { iodineUg: '-', seleniumUg: '-' },
};
