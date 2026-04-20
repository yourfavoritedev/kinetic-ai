import { z } from 'zod';
import type { FoodItem } from './db';
import { nanoid } from 'nanoid';

const OFF_BASE_URL = 'https://world.openfoodfacts.org/api/v2/product';

const OFFProductSchema = z.object({
  product_name: z.string().optional(),
  brands: z.string().optional(),
  nutriments: z
    .object({
      'energy-kcal_100g': z.number().optional(),
      'energy-kcal_serving': z.number().optional(),
    })
    .optional(),
  serving_size: z.string().optional(),
});

const OFFResponseSchema = z.object({
  status: z.number(),
  product: OFFProductSchema.optional(),
});

export async function lookupBarcode(barcode: string): Promise<FoodItem | null> {
  const url = `${OFF_BASE_URL}/${barcode}.json?fields=product_name,brands,nutriments,serving_size`;

  const response = await fetch(url, {
    headers: {
      'User-Agent': 'CalorieTrackerPWA/1.0 (https://github.com/user/calorie-tracker-pwa)',
    },
  });

  if (!response.ok) {
    return null;
  }

  const raw = (await response.json()) as unknown;
  const parsed = OFFResponseSchema.safeParse(raw);

  if (!parsed.success || parsed.data.status !== 1 || !parsed.data.product) {
    return null;
  }

  const product = parsed.data.product;
  const kcalPer100g = product.nutriments?.['energy-kcal_100g'] ?? 0;

  if (!product.product_name || kcalPer100g === 0) {
    return null;
  }

  // Parse serving size (e.g. "30 g" → 30)
  const servingSizeG = product.serving_size
    ? parseFloat(product.serving_size.replace(/[^\d.]/g, '')) || 100
    : 100;

  return {
    id: nanoid(),
    barcode,
    name: product.product_name,
    kcalPer100g,
    servingSizeG,
    brand: product.brands ?? '',
  };
}
