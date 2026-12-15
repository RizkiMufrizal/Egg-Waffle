import { Component, computed, input, output, signal } from '@angular/core';
import type { Product } from './sales.service';

@Component({
  selector: 'app-catalog',
  standalone: true,
  templateUrl: './catalog.component.html',
  styleUrl: './catalog.component.scss',
})
export class CatalogComponent {
  products = input.required<Product[]>();
  quantities = input.required<Record<string, number>>();
  money = input.required<Intl.NumberFormat>();
  editing = input(false);
  busy = input(false);
  add = output<Product>();
  edit = output<Product>();
  deleteProduct = output<Product>();
  query = signal('');
  groups = computed(() => {
    const term = this.query().trim().toLowerCase();
    const matches = this.products().filter((p) =>
      p.name.toLowerCase().includes(term),
    );
    return [
      { title: 'Produk Utama', items: matches.filter((p) => !p.is_topping) },
      { title: 'Topping', items: matches.filter((p) => p.is_topping) },
    ].filter((group) => group.items.length);
  });
}
