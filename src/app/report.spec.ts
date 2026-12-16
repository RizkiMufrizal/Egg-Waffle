import { reportRange, summarize } from './report';

describe('Sales report', () => {
  it('uses calendar dates including Sunday, new year and leap day', () => {
    expect(reportRange('2026-12-15', 'Harian')).toEqual({
      start: '2026-12-15',
      end: '2026-12-15',
    });
    expect(reportRange('2027-01-03', 'Mingguan')).toEqual({
      start: '2026-12-28',
      end: '2027-01-03',
    });
    expect(reportRange('2024-02-12', 'Bulanan')).toEqual({
      start: '2024-02-01',
      end: '2024-02-29',
    });
  });
  it('handles empty periods', async () => {
    expect(await summarize(async () => [], 100)).toEqual({
      count: 0,
      revenue: 0,
      top: [],
    });
  });
  it('counts receipts across pages, uses historical prices and ranks by frequency then quantity', async () => {
    const line = (name: string, quantity: number) => ({
      id: name,
      product_id: name,
      product_name: name,
      quantity,
      price: 1000,
    });
    const sale = {
      id: 'one',
      owner_id: 'cashier',
      payment: 'cash',
      transaction_date: '2026-12-15',
    transaction_time: '14:20',
      transaction_details: ['A', 'B', 'C', 'D', 'E', 'F'].map((name, i) =>
        line(name, i + 1),
      ),
    };
    const rows = [
      sale,
      {
        ...sale,
        id: 'two',
        transaction_details: [
          { ...line('A', 1), product_name: 'old', price: 500 },
        ],
      },
    ];
    const result = await summarize(
      async (offset) => rows.slice(offset, offset + 1),
      1,
    );
    expect(result.count).toBe(2);
    expect(result.revenue).toBe(21500);
    expect(result.top.map((p) => p.name)).toEqual(['A', 'F', 'E', 'D', 'C']);
    expect(result.top[0]).toEqual({ name: 'A', units: 2, purchases: 2 });
  });
});
