import { Period, periods, reportRange, SalesReport } from './report';
import { Component, inject, signal, OnInit } from '@angular/core';
import { Line, Product, Sale, SalesService, Staff } from './sales.service';

function localNow() {
  const date = new Date();
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000)
    .toISOString()
    .slice(0, 16);
}

function today() {
  return localNow().slice(0, 10);
}

class DateFilter {
  period: Period | 'Rentang tanggal' = 'Harian';
  date = today();
  end = this.date;

  get range() {
    if (!this.date) return;
    if (this.period !== 'Rentang tanggal') return reportRange(this.date, this.period);
    if (this.end && this.end >= this.date) {
      return { start: this.date, end: this.end };
    }
    return;
  }
}

@Component({
  selector: 'app-root',
  templateUrl: 'app.component.html',
  styleUrls: ['app.component.scss'],
  standalone: false,
})
export class AppComponent implements OnInit {
  private service = inject(SalesService);
  ready = signal(false);
  account = signal('');
  rememberMe = false;
  saleDraft?: Sale;
  busy = signal(false);
  error = signal('');
  notice = signal('');
  username = '';
  password = '';
  readonly pages = ['Produk', 'Keranjang', 'Transaksi', 'Laporan'] as const;
  tab: (typeof this.pages)[number] = 'Produk';
  checkout = false;

  readonly periods = [...periods, 'Rentang tanggal'];
  readonly reportFilter = new DateFilter();
  readonly historyFilter = new DateFilter();
  report?: SalesReport;

  applyFilter() {
    return this.tab === 'Laporan' ? this.loadReport() : this.showPage(1);
  }

  loadReport() {
    this.report = undefined;
    const range = this.reportFilter.range;
    if (!range) return;
    return this.run(async () => {
      const { start, end } = range;
      this.report = await this.service.report(start, end);
    });
  }

  navigate(page: typeof this.tab) {
    this.tab = page;
    this.saleDraft = undefined;
    this.report = undefined;
    this.checkout = false;
    this.notice.set('');
    this.error.set('');
    if (page === 'Transaksi') return this.showToday();
    if (page === 'Laporan') return this.loadReport();
    return;
  }

  changeQuantity(p: Product, delta: number) {
    const quantity = (this.quantities[p.id] ?? 0) + delta;
    this.quantities = { ...this.quantities };
    if (quantity <= 0) {
      delete this.quantities[p.id];
      delete this.selectedToppings[p.id];
    } else this.quantities[p.id] = Math.min(quantity, 9999);
    this.error.set('');
    this.notice.set(
      this.tab === 'Produk' ? p.name + ' ditambahkan ke keranjang.' : '',
    );
  }

  get cartProducts() {
    return this.products.filter(
      (p) => !p.is_topping && this.quantities[p.id] > 0,
    );
  }

  get itemCount() {
    return this.cart.reduce((sum, line) => sum + line.quantity, 0);
  }

  startCheckout() {
    if (!this.cart.length) return;
    [this.date, this.time] = localNow().split('T');
    this.checkout = true;
  }

  products: Product[] = [];
  sales: Sale[] = [];
  readonly pageSize = 20;
  pageNumber = 1;
  pageCount = 0;
  draft?: Partial<Product>;

  get toppings() {
    return this.products.filter((p) => p.is_topping);
  }
  selectedToppings: Partial<Record<string, Set<string>>> = {};

  toggleTopping(id: string, toppingId: string) {
    const selected = (this.selectedToppings[id] ??= new Set<string>());
    if (selected.has(toppingId)) selected.delete(toppingId);
    else selected.add(toppingId);
  }

  cartLine(product: Product): Line {
    const selected = this.selectedToppings[product.id];
    const toppings = selected?.size
      ? this.toppings
          .filter((t) => selected.has(t.id))
          .map(({ id, name, price }) => ({ id, name, price }))
      : [];
    return {
      product_id: product.id,
      price: product.price + toppings.reduce((sum, t) => sum + t.price, 0),
      quantity: this.quantities[product.id],
      ...(toppings.length ? { toppings } : {}),
    };
  }

  quantities: Record<string, number> = {};
  date = today();
  time = '';
  payment = 'cash';
  money = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0,
  });

  private clearAccount() {
    this.account.set('');
    this.rememberMe = false;
    this.products = [];
    this.sales = [];
    this.draft = undefined;
    this.quantities = {};
    this.selectedToppings = {};
    this.navigate('Produk');
    this.payment = 'cash';
  }

  private async openAccount(user: Staff) {
    this.account.set(user.username);
    this.products = await this.service.products();
  }

  async ngOnInit() {
    if (this.service.hasSession) {
      await this.run(async () =>
        this.openAccount(await this.service.restore()),
      );
    }
    this.ready.set(true);
  }

  async run(work: () => Promise<void>) {
    if (this.busy()) return;
    this.busy.set(true);
    this.error.set('');
    this.notice.set('');
    try {
      await work();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (message === 'SESSION_INVALID') {
        this.clearAccount();
        this.error.set('Sesi berakhir. Silakan masuk kembali.');
        return;
      }
      this.error.set(
        message.includes('schema cache')
          ? 'Skema belum tersedia. Jalankan migrasi SQL di Supabase.'
          : message,
      );
    } finally {
      this.busy.set(false);
    }
  }

  login() {
    return this.run(async () => {
      try {
        const user = await this.service.login(
          this.username,
          this.password,
          this.rememberMe,
        );
        await this.openAccount(user);
      } finally {
        this.password = '';
      }
    });
  }

  logout() {
    return this.run(async () => {
      try {
        await this.service.logout();
      } finally {
        this.clearAccount();
        this.username = '';
      }
    });
  }

  refresh() {
    if (this.tab === 'Transaksi') return this.showPage(this.pageNumber);
    if (this.tab === 'Laporan') return this.loadReport();
    this.checkout = false;
    return this.run(async () => {
      this.products = await this.service.products();
    });
  }

  editSale(sale: Sale) {
    this.saleDraft = structuredClone(sale);
    this.notice.set('');
    this.error.set('');
  }

  saveSale(sale: Sale) {
    return this.run(async () => {
      if (
        !sale.transaction_date || !sale.transaction_time ||
        sale.transaction_details.some(
          (line) =>
            !Number.isInteger(line.quantity) ||
            line.quantity < 1 ||
            line.quantity > 9999,
        )
      )
        throw new Error('Periksa tanggal, jam, dan jumlah produk (1–9999).');
      await this.service.updateSale(sale);
      const range = this.historyFilter.range;
      let page = this.pageNumber;
      if (!range || sale.transaction_date < range.start || sale.transaction_date > range.end) {
        this.selectDay(sale.transaction_date);
        page = 1;
      }
      this.notice.set('Transaksi diperbarui.');
      await this.loadHistory(page);
    });
  }

  async deleteSale(sale: Sale) {
    const amount = this.money.format(this.total(sale.transaction_details));
    const date = sale.transaction_date.split('-').reverse().join('/');
    if (
      !confirm(
        `Hapus transaksi ${date} ${sale.transaction_time} · ${sale.payment.toUpperCase()} · ${amount}? Seluruh detailnya akan terhapus permanen.`,
      )
    )
      return;

    await this.run(async () => {
      await this.service.deleteSale(sale.id);
      this.sales = this.sales.filter((item) => item.id !== sale.id);
      this.notice.set('Transaksi dan detailnya sudah dihapus.');
      await this.loadHistory(
        this.sales.length ? this.pageNumber : Math.max(1, this.pageNumber - 1),
      );
    });
  }

  private selectDay(date: string) {
    this.historyFilter.period = 'Harian';
    this.historyFilter.date = date;
    this.historyFilter.end = date;
  }

  showToday() {
    this.selectDay(today());
    return this.showPage(1);
  }

  showPage(page: number) {
    return this.run(() => this.loadHistory(page));
  }

  private async loadHistory(page: number): Promise<void> {
    this.sales = [];
    this.saleDraft = undefined;
    this.pageCount = 0;
    this.pageNumber = 1;
    const range = this.historyFilter.range;
    if (!range) return;
    const { data, count } = await this.service.history(
      (page - 1) * this.pageSize,
      range,
      this.pageSize,
      true,
    );
    this.pageCount = Math.ceil((count ?? data.length) / this.pageSize);
    if (page > 1 && !data.length) return await this.loadHistory(1);
    this.pageNumber = page;
    this.sales = data;
  }

  edit(p?: Product) {
    this.draft = p ? { ...p } : { image: null, is_topping: false };
    this.error.set('');
    this.notice.set('');
  }

  photo(input: HTMLInputElement) {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    return this.run(async () => {
      if (file.size > 10000000)
        throw new Error('Ukuran gambar maksimal 10 MB.');
      const bitmap = await createImageBitmap(file);
      const scale = Math.min(1, 480 / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const ctx = canvas.getContext('2d')!;
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      bitmap.close();
      const image = canvas.toDataURL('image/jpeg', 0.75);
      if (image.length > 240000)
        throw new Error('Pilih gambar yang lebih kecil.');
      if (this.draft) this.draft.image = image;
    });
  }

  save() {
    return this.run(async () => {
      const { id, name, price, image } = this.draft!;
      if (
        !name?.trim() ||
        price == null ||
        !Number.isInteger(price) ||
        price < 0 ||
        price > 2147483647
      )
        throw new Error('Isi nama dan harga rupiah yang valid.');
      const is_topping = !!this.draft!.is_topping;
      if (is_topping && price < 1)
        throw new Error('Biaya topping minimal Rp1.');
      await this.service.save(
        { name: name.trim(), price, image: image ?? null, is_topping },
        id,
      );
      if (
        id &&
        this.products.find((p) => p.id === id)?.is_topping !== is_topping
      )
        this.removeFromCart(id);
      this.draft = undefined;
      this.notice.set('Produk tersimpan.');
      this.products = await this.service.products();
    });
  }

  private removeFromCart(id: string) {
    delete this.quantities[id];
    delete this.selectedToppings[id];
    for (const selected of Object.values(this.selectedToppings))
      selected?.delete(id);
  }

  async deleteProduct(p: Product) {
    if (
      confirm(
        'Hapus ' +
          p.name +
          ' secara permanen? Riwayat transaksi tetap tersimpan.',
      )
    ) {
      await this.run(async () => {
        await this.service.deleteProduct(p.id);
        this.removeFromCart(p.id);
        this.notice.set('Produk dihapus permanen.');
        this.products = this.products.filter((item) => item.id !== p.id);
      });
    }
  }

  get cart(): Line[] {
    return this.cartProducts.map((p) => this.cartLine(p));
  }
  total(lines: Line[]) {
    return lines.reduce((sum, line) => sum + line.price * line.quantity, 0);
  }
  record() {
    if (!this.checkout || this.tab !== 'Keranjang') return;
    return this.run(async () => {
      const items = this.cart;
      if (
        Object.values(this.quantities).some((q) => q < 0) ||
        !this.date || !this.time ||
        !items.length ||
        items.some((i) => !Number.isInteger(i.quantity) || i.quantity > 9999)
      )
        throw new Error('Periksa tanggal, jam, dan jumlah produk.');
      await this.service.record(this.date, this.time, this.payment, items);
      this.quantities = {};
      this.selectedToppings = {};
      this.selectDay(this.date);
      this.date = today();
      this.payment = 'cash';
      this.tab = 'Transaksi';
      this.checkout = false;
      this.notice.set('Transaksi tersimpan.');
      await this.loadHistory(1);
    });
  }
}
