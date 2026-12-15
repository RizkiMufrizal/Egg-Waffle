import type { Sale } from './sales.service';

export const periods = ['Harian', 'Mingguan', 'Bulanan'] as const;
export type Period = (typeof periods)[number];

export function reportRange(date: string, period: Period) {
  const start = new Date(date + 'T00:00:00Z');
  if (period === 'Mingguan') {
    start.setUTCDate(start.getUTCDate() - ((start.getUTCDay() + 6) % 7));
  } else if (period === 'Bulanan') {
    start.setUTCDate(1);
  }
  const end = new Date(start);
  if (period === 'Mingguan') end.setUTCDate(start.getUTCDate() + 6);
  if (period === 'Bulanan') end.setUTCMonth(start.getUTCMonth() + 1, 0);
  const iso = (value: Date) => value.toISOString().slice(0, 10);
  return { start: iso(start), end: iso(end) };
}

interface Ranking {
  name: string;
  purchases: number;
  units: number;
}

export async function summarize(
  fetchPage: (offset: number) => Promise<Sale[]>,
  pageSize: number,
) {
  const products = new Map<string, Ranking>();
  let count = 0;
  let revenue = 0;
  for (;;) {
    const sales = await fetchPage(count);
    count += sales.length;
    for (const sale of sales) {
      for (const line of sale.transaction_details) {
        revenue += line.price * line.quantity;
        // A product occurs at most once per receipt. Pages are newest first.
        const item = products.get(line.product_id) ?? {
          name: line.product_name,
          purchases: 0,
          units: 0,
        };
        item.purchases++;
        item.units += line.quantity;
        products.set(line.product_id, item);
      }
    }
    if (sales.length < pageSize) break;
  }
  const top = [...products.values()]
    .sort(
      (a, b) =>
        b.purchases - a.purchases ||
        b.units - a.units ||
        a.name.localeCompare(b.name, 'id'),
    )
    .slice(0, 5);
  return { count, revenue, top };
}
export type SalesReport = Awaited<ReturnType<typeof summarize>>;
