import { Component, computed, input } from '@angular/core';
import type { Topping } from './sales.service';

@Component({
  selector: 'app-price-breakdown',
  standalone: true,
  template: `
    <strong>{{ name() }}</strong>
    <div>{{ calculation(basePrice()) }}</div>
    @for (topping of toppings(); track $index) {
      <div class="topping">
        + {{ topping.name }} · {{ calculation(topping.price) }}
      </div>
    }
  `,
  styles: `
    :host {
      display: block;
      line-height: 1.5;
    }
    div {
      font-size: 14px;
    }
    .topping {
      color: #70595d;
    }
  `,
})
export class PriceBreakdownComponent {
  name = input.required<string>();
  price = input.required<number>();
  quantity = input.required<number>();
  toppings = input<Topping[]>();
  money = input.required<Intl.NumberFormat>();

  // The receipt stores the unit price including all toppings at checkout.
  basePrice = computed(() => {
    const toppings = this.toppings() ?? [];
    return (
      this.price() - toppings.reduce((sum, topping) => sum + topping.price, 0)
    );
  });

  calculation(price: number) {
    const quantity = this.quantity();
    const money = this.money();
    return `${money.format(price)} × ${quantity} = ${money.format(price * quantity)}`;
  }
}
