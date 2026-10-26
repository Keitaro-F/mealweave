export type NutrientKey = 'energyKcal' | 'proteinG' | 'fatG' | 'carbsG' | 'fiberG' | 'saltG';

export type Nutrients = Record<NutrientKey, number | null>;
export type Source = { name: string; url: string; version?: string };
export type Food = {
  id: string;
  name: string;
  category: string;
  aliases: string[];
  per100g: Nutrients;
  source: Source;
  portionGrams?: number;
  portionLabel?: string;
};
export type MealSlot = 'breakfast' | 'lunch' | 'dinner' | 'snack';
export type CustomFood = { name: string; per100g: Nutrients; sourceUrl?: string };
export type MyFoodInput = CustomFood & {
  aliases: string[];
  portionGrams: number;
  portionLabel: string;
  notes: string;
};
export type MyFood = MyFoodInput & {
  id: string;
  revision: number;
  createdAt: string;
  updatedAt: string;
};
export type MealItemInput = {
  foodId: string;
  grams: number;
  quantityBasis: 'weighed' | 'estimated';
  /** Only allowed when foodId is 'custom'; these values are declared, not verified. */
  customFood?: CustomFood;
};
export type MealInput = {
  date: string;
  slot: MealSlot;
  title: string;
  items: MealItemInput[];
  notes: string;
  sourceText?: string;
};
export type ExtraNutrientKey = 'potassiumMg' | 'calciumMg' | 'magnesiumMg' | 'ironMg' | 'vitaminCMg' | 'iodineUg' | 'seleniumUg';
export type ExtraNutrientValue = {
  value: number | null;
  unit: 'mg' | 'µg';
  /** Original value/qualifier per 100 g, even though value is scaled to meal grams. */
  sourcePer100gValue: string;
};
export type MealItem = MealItemInput & {
  foodName: string;
  nutrients: Nutrients;
  source: Source;
  extraNutrients?: Partial<Record<ExtraNutrientKey, ExtraNutrientValue>>;
};
export type Meal = Omit<MealInput, 'items'> & {
  id: string;
  items: MealItem[];
  createdAt: string;
  updatedAt: string;
  revision: number;
  requestId: string;
};
export type DayMark = 'complete' | 'skipped';
export type AppState = {
  meals: Meal[];
  goals: Nutrients;
  days: Record<string, DayMark>;
  storage: 'local' | 'supabase';
};
export type Summary = {
  totals: Nutrients;
  knownCounts: Record<NutrientKey, number>;
  itemCount: number;
};
