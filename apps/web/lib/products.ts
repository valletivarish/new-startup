/** Every product, in one list: HRVoice is the one in use today; the rest are named and marked as not ready. */
export const PRODUCTS = [
  {
    id: "hrvoice",
    name: "HRVoice",
    does: "Calls for hiring, appointments, orders, enquiries and feedback",
    ready: true,
  },
  {
    id: "customervoice",
    name: "CustomerVoice",
    does: "Customer support calls",
    ready: false,
  },
  {
    id: "salesvoice",
    name: "SalesVoice",
    does: "Sales calls to new customers",
    ready: false,
  },
  {
    id: "receptionvoice",
    name: "ReceptionVoice",
    does: "Front desk and reception calls",
    ready: false,
  },
] as const;

export type ProductId = (typeof PRODUCTS)[number]["id"];
export const DEFAULT_PRODUCT: ProductId = "hrvoice";

export function productOf(id: unknown) {
  return PRODUCTS.find((p) => p.id === id) ?? PRODUCTS[0];
}

/** The product whose area this app path is in: /products/<id> for the others, HRVoice everywhere else. */
export function productOfPath(pathname: string) {
  return productOf(pathname.match(/^\/products\/([^/]+)/)?.[1] ?? DEFAULT_PRODUCT);
}

/** Where a product's area starts. */
export const productHome = (p: { id: string; ready: boolean }) => (p.ready ? '/jobs' : `/products/${p.id}`);
