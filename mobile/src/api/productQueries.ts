// src/api/productQueries.ts
// Read-only product pick-list. Payload taken from
// backend/src/controllers/productController.js. Maintaining the master
// (saveProduct / deleteProduct) is admin desk work and stays on the web.
import { postData } from "./client";
import type { ModelHit, Product } from "../types/api";

const PRODUCT_ENDPOINTS = {
  fetchProducts: "/api/products/fetchProducts",
  lookup: "/api/products/lookup",
} as const;

/** Every active product, name order. 200 is the controller's page ceiling. */
export const fetchProducts = (): Promise<Product[]> =>
  postData<Product>(
    PRODUCT_ENDPOINTS.fetchProducts,
    { PageNumber: 1, PageSize: 200, SearchTerm: null, CategoryId: null, IsActive: true },
    "products",
  );

/** "Type a model number": price, incentive, stock here and the nearest offices holding it. */
export const lookupModel = (Q: string, Top = 8): Promise<ModelHit[]> =>
  postData<ModelHit>(PRODUCT_ENDPOINTS.lookup, { Q, Top }, "models");
