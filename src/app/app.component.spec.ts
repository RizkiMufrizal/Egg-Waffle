import { TestBed } from '@angular/core/testing';
import { AppModule } from './app.module';
import { AppComponent } from './app.component';
import { SalesService } from './sales.service';
import { vi } from 'vitest';

describe('Egg Waffle', () => {
  const login = vi.fn();
  const products = vi.fn().mockResolvedValue([]);
  const signOut = vi.fn().mockResolvedValue({ error: null });
  const staff = { id: 'staff', username: 'staff' };
  const history = vi.fn();
  const record = vi.fn();
  const deleteProduct = vi.fn();
  const deleteSale = vi.fn();
  const sale = {
    id: 'sale-1',
    owner_id: 'me',
    transaction_date: '2026-12-15',
    transaction_time: '14:20',
    payment: 'cash',
    transaction_details: [],
  };
  afterEach(() => {
    vi.restoreAllMocks();
    deleteSale.mockReset();
  });
  function setup() {
    TestBed.configureTestingModule({
      imports: [AppModule],
      providers: [
        {
          provide: SalesService,
          useValue: {
            login,
            products,
            logout: signOut,
            record,
            deleteProduct,
            deleteSale,
            report: async () => ({
              count: 1,
              revenue: 10000,
              top: [{ name: 'Original', purchases: 1, units: 1 }],
            }),
            history,
          },
        },
      ],
    });
    const fixture = TestBed.createComponent(AppComponent);
    const app = fixture.componentInstance;
    app.ready.set(true);
    app.account.set('test@example.com');

    app.products = [
      { id: 'a', owner_id: 'me', name: 'Original', price: 10000, image: null },
      {
        id: 'b',
        owner_id: 'other',
        name: 'Cokelat',
        price: 12000,
        image: null,
      },
    ];
    return { fixture, app };
  }
  it('removes a product from catalog and cart only after confirmed deletion', async () => {
    const { app } = setup();
    const product = app.products[1];
    app.changeQuantity(product, 1);
    vi.spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    await app.deleteProduct(product);
    expect(deleteProduct).not.toHaveBeenCalled();
    deleteProduct.mockRejectedValueOnce(new Error('offline'));
    await app.deleteProduct(product);
    expect(app.products).toContain(product);
    expect(app.cart.length).toBe(1);
    await app.deleteProduct(product);
    expect(deleteProduct).toHaveBeenCalledWith(product.id);
    expect(app.products).not.toContain(product);
    expect(app.cart).toEqual([]);
  });

  it('keeps rejected users out and clears their password', async () => {
    const { app } = setup();
    app.account.set('');
    app.password = 'test-password';
    products.mockClear();
    login.mockRejectedValueOnce(new Error('Gagal masuk'));
    await app.login();
    expect(app.account()).toBe('');
    expect(app.password).toBe('');
    expect(products).not.toHaveBeenCalled();
    expect(app.error()).toContain('Gagal masuk');
  });
  it('uses username and password and closes an invalid session', async () => {
    const { app } = setup();
    app.username = 'staff';
    app.password = 'test-password';
    login.mockResolvedValueOnce(staff);
    await app.login();
    expect(login).toHaveBeenCalledWith('staff', 'test-password', false);
    expect(app.account()).toBe(staff.username);

    products.mockRejectedValueOnce(new Error('SESSION_INVALID'));
    await app.refresh();
    expect(app.account()).toBe('');
    expect(app.products).toEqual([]);
  });

  it('shows shared products and sales with shared controls', async () => {
    const { fixture, app } = setup();
    fixture.detectChanges();
    const root = fixture.nativeElement;
    expect(root.querySelectorAll('.add').length).toBe(2);
    expect(root.querySelectorAll('.actions button').length).toBe(4);
    history.mockResolvedValueOnce({
      data: [sale, { ...sale, id: 'shared', owner_id: 'other' }],
      count: 2,
    });
    await app.navigate('Transaksi');
    fixture.detectChanges();
    expect(root.querySelectorAll('.sale').length).toBe(2);
    expect(root.querySelectorAll('.sale button').length).toBe(4);
  });

  it('separates the historical product price from topping charges', async () => {
    const { fixture, app } = setup();
    history.mockResolvedValueOnce({
      data: [
        {
          ...sale,
          transaction_details: [
            {
              id: 'detail',
              product_id: 'a',
              product_name: 'Waffle',
              quantity: 1,
              price: 20000,
              toppings: [{ name: 'Keju', price: 2000 }],
            },
          ],
        },
      ],
      count: 1,
    });
    await app.navigate('Transaksi');
    fixture.detectChanges();
    const text = (selector: string) =>
      fixture.nativeElement
        .querySelector(selector)
        .textContent.replace(/\s/g, '');
    expect(text('.sale summary')).toContain('Rp20.000');
    expect(text('.sale app-price-breakdown')).toBe(
      'WaffleRp18.000×1=Rp18.000+Keju·Rp2.000×1=Rp2.000',
    );
  });

  it('only removes the confirmed transaction after successful deletion', async () => {
    const { app } = setup();
    const other = { ...sale, id: 'sale-2' };
    app.sales = [sale, other];
    vi.spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValue(true);
    await app.deleteSale(sale);
    expect(deleteSale).not.toHaveBeenCalled();
    deleteSale.mockRejectedValueOnce(new Error('offline'));
    await app.deleteSale(sale);
    expect(app.sales).toEqual([sale, other]);
    history.mockResolvedValueOnce({ data: [other], count: 1 });
    await app.deleteSale(sale);
    expect(deleteSale).toHaveBeenCalledWith(sale.id);
    expect(app.sales).toEqual([other]);
  });

  beforeEach(() => {
    record.mockReset();
    history.mockReset().mockResolvedValue({ data: [], count: 0 });
  });

  it('defaults to today and replaces pages within the selected day', async () => {
    const { app } = setup();
    const today = app.date;
    app.historyFilter.date = '2020-01-01';
    history.mockResolvedValueOnce({ data: [sale], count: 21 });
    await app.navigate('Transaksi');
    expect(history).toHaveBeenCalledWith(
      0,
      { start: today, end: today },
      20,
      true,
    );
    expect(app.pageCount).toBe(2);
    const last = { ...sale, id: 'last' };
    history.mockResolvedValueOnce({ data: [last], count: 21 });
    await app.showPage(2);
    expect(history).toHaveBeenLastCalledWith(
      20,
      { start: today, end: today },
      20,
      true,
    );
    expect(app.sales).toEqual([last]);
    app.historyFilter.date = '2025-01-01';
    await app.showPage(1);
    expect(history).toHaveBeenLastCalledWith(
      0,
      { start: '2025-01-01', end: '2025-01-01' },
      20,
      true,
    );
    expect(app.pageNumber).toBe(1);
    expect(app.sales).toEqual([]);
  });
  it('uses inclusive custom dates on both pages and rejects reversed dates', async () => {
    const { app } = setup();
    const report = vi.spyOn(TestBed.inject(SalesService), 'report');
    const start = '2026-11-30';
    const end = '2026-12-02';
    await app.navigate('Transaksi');
    Object.assign(app.historyFilter, { period: 'Rentang tanggal', date: start, end });
    await app.applyFilter();
    expect(history).toHaveBeenLastCalledWith(0, { start, end }, 20, true);
    history.mockClear();
    app.historyFilter.date = '2026-12-03';
    await app.applyFilter();
    expect(history).not.toHaveBeenCalled();
    Object.assign(app.reportFilter, { period: 'Rentang tanggal', date: start, end });
    await app.navigate('Laporan');
    expect(report).toHaveBeenCalledWith(start, end);
    app.reportFilter.end = '';
    await app.applyFilter();
    expect(app.report).toBeUndefined();
    expect(report).toHaveBeenCalledTimes(1);
  });

  it('shows all four pages in the sidebar', () => {
    const { fixture } = setup();
    fixture.detectChanges();
    expect(
      Array.from(
        fixture.nativeElement.querySelectorAll('nav button:not(.plain)'),
        (b: HTMLElement) => b.textContent?.trim(),
      ),
    ).toEqual(['Produk', 'Keranjang', 'Transaksi', 'Laporan']);
  });
  it('displays the report on its own page', async () => {
    const { app, fixture } = setup();
    await app.navigate('Laporan');
    fixture.detectChanges();
    const text = fixture.nativeElement.textContent;
    expect(text).toContain('Original');
    expect(text).toContain('10.000');
    expect(text).not.toContain('Riwayat transaksi');
  });
  it('groups main products above toppings and hides empty search groups', () => {
    const { app, fixture } = setup();
    app.products.unshift({
      id: 'top',
      owner_id: 'me',
      name: 'Almond',
      price: 2000,
      image: null,
      is_topping: true,
    });
    fixture.detectChanges();
    const catalog = fixture.nativeElement.querySelector('app-catalog');
    const sections = catalog.querySelectorAll('section');
    expect(sections.length).toBe(2);
    expect(sections[0].querySelector('h2').textContent).toBe('Produk Utama');
    expect(sections[0].querySelectorAll('article').length).toBe(2);
    expect(sections[1].querySelector('h3').textContent).toBe('Almond');
    const search = catalog.querySelector('input');
    search.value = 'almond';
    search.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    expect(catalog.querySelectorAll('section').length).toBe(1);
    expect(catalog.querySelector('h2').textContent).toBe('Topping');
  });

  it('filters cards without losing cart items and clears an empty search', () => {
    const { fixture, app } = setup();
    fixture.detectChanges();
    const catalog = fixture.nativeElement.querySelector('app-catalog');
    const search = catalog.querySelector('input');
    const filter = (term: string) => {
      search.value = term;
      search.dispatchEvent(new Event('input'));
      fixture.detectChanges();
    };
    expect(catalog.querySelectorAll('article').length).toBe(2);
    filter('  KELat ');
    expect(catalog.querySelector('h3').textContent).toContain('Cokelat');
    catalog.querySelector('.add').click();
    fixture.detectChanges();
    expect(catalog.querySelector('.add').textContent).toContain('(1)');
    catalog.querySelector('.add').click();
    fixture.detectChanges();
    expect(catalog.querySelector('.add').textContent).toContain('(2)');
    filter('stroberi');
    expect(catalog.textContent).toContain('Produk tidak ditemukan');
    catalog.querySelector('p button').click();
    fixture.detectChanges();
    expect(catalog.querySelectorAll('article').length).toBe(2);
    expect(app.quantities['b']).toBe(2);
  });
  it('keeps the cart across pages and waits for confirmation', async () => {
    const { app } = setup();
    app.changeQuantity(app.products[0], 1);
    app.changeQuantity(app.products[0], 1);
    app.navigate('Keranjang');
    expect(app.itemCount).toBe(2);
    app.changeQuantity(app.products[0], -1);
    await app.record();
    app.startCheckout();
    expect(app.checkout).toBe(true);
    expect(record).not.toHaveBeenCalled();
    app.navigate('Produk');
    expect(app.itemCount).toBe(1);
    expect(app.checkout).toBe(false);
    app.changeQuantity(app.products[0], -1);
    expect(app.cart).toEqual([]);
  });
  it('charges selected toppings per unit and clears them after checkout', async () => {
    const { app, fixture } = setup();
    const product = app.products[0];
    const toppings = [
      { id: 'keju', name: 'Keju', price: 3000 },
      { id: 'oreo', name: 'Oreo', price: 2000 },
    ];
    app.products.push(
      ...toppings.map((t) => ({
        ...t,
        owner_id: 'me',
        image: null,
        is_topping: true,
      })),
    );
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelectorAll('.add').length).toBe(2);
    app.changeQuantity(product, 2);
    app.navigate('Keranjang');
    fixture.changeDetectorRef.markForCheck();
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('.topping-options')).toBeNull();
    fixture.nativeElement.querySelector('main fieldset > .row button').click();
    fixture.detectChanges();
    const choices = fixture.nativeElement.querySelectorAll(
      '.topping-options input',
    );
    expect(choices.length).toBe(2);
    choices[0].click();
    expect(app.total(app.cart)).toBe(26000);
    choices[1].click();
    expect(app.total(app.cart)).toBe(30000);
    choices[1].click();
    fixture.detectChanges();
    expect(fixture.nativeElement.textContent).toContain('Keju');
    await app.record();
    expect(record).toHaveBeenCalledWith(app.date, app.time, 'cash', [
      {
        product_id: 'a',
        quantity: 2,
        price: 13000,
        toppings: [toppings[0]],
      },
    ]);
    app.changeQuantity(product, 1);
    expect(app.total(app.cart)).toBe(10000);
  });

  it('records quantities and resets after success', async () => {
    const { app } = setup();
    app.quantities = { a: 2, b: 1 };
    app.payment = 'qris';
    expect(app.total(app.cart)).toBe(32000);
    app.navigate('Keranjang');
    app.startCheckout();
    expect(app.time).toMatch(/^\d{2}:\d{2}$/);
    app.time = '13:45';
    await app.record();
    expect(record).toHaveBeenCalledWith(app.date, '13:45', 'qris', [
      { product_id: 'a', quantity: 2, price: 10000 },
      { product_id: 'b', quantity: 1, price: 12000 },
    ]);
    expect(app.cart).toEqual([]);
    expect(app.tab).toBe('Transaksi');
  });
  it('rejects empty or fractional sales', async () => {
    const { app } = setup();
    app.navigate('Keranjang');
    app.startCheckout();
    await app.record();
    app.quantities = { a: 0.5 };
    app.navigate('Keranjang');
    app.startCheckout();
    await app.record();
    expect(record).not.toHaveBeenCalled();
  });
  it('retains items on failure', async () => {
    const { app } = setup();
    app.quantities = { a: 1 };
    record.mockRejectedValueOnce(new Error('offline'));
    app.navigate('Keranjang');
    app.startCheckout();
    await app.record();
    expect(app.cart.length).toBe(1);
    expect(app.error()).toBe('offline');
  });
});
