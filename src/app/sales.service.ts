import { summarize } from './report';
import { Injectable } from '@angular/core';
import { createClient } from '@supabase/supabase-js';
import { supabaseKey, supabaseUrl } from '../environments/supabase';

export interface Topping {
  id?: string;
  name: string;
  price: number;
}

export interface Product {
  is_topping?: boolean;
  owner_id: string;
  id: string;
  name: string;
  price: number;
  image: string | null;
}
export interface Line {
  toppings?: Topping[];
  product_id: string;
  price: number;
  quantity: number;
}
export interface Sale {
  owner_id: string;
  id: string;
  transaction_date: string;
  transaction_time: string;
  payment: string;
  transaction_details: (Line & { id: string; product_name: string })[];
}

export interface Staff {
  id: string;
  username: string;
}

@Injectable({ providedIn: 'root' })
export class SalesService {
  private db = createClient(supabaseUrl, supabaseKey, {
    accessToken: async () => null,
  });
  private readonly sessionName = 'egg-waffle-session';

  private token =
    sessionStorage.getItem(this.sessionName) ??
    localStorage.getItem(this.sessionName);

  private forgetSession() {
    for (const storage of [sessionStorage, localStorage]) {
      if (storage.getItem(this.sessionName) === this.token)
        storage.removeItem(this.sessionName);
    }
    this.token = null;
  }

  get hasSession() {
    return !!this.token;
  }

  async login(
    username: string,
    password: string,
    rememberMe: boolean,
  ): Promise<Staff> {
    const { data } = await this.db
      .rpc('app_login', {
        login_name: username.trim(),
        login_password: password,
        remember_me: rememberMe,
      })
      .throwOnError();
    if (!data?.token)
      throw new Error(
        'Gagal masuk. Periksa username, password, dan status akun.',
      );
    this.forgetSession();
    const storage = rememberMe ? localStorage : sessionStorage;
    storage.setItem(this.sessionName, data.token);
    this.token = data.token;
    return { id: data.id, username: data.username };
  }

  private async request<T>(
    name: string,
    args: Record<string, unknown> = {},
  ): Promise<T> {
    const session_key = this.token;
    if (!session_key) throw new Error('SESSION_INVALID');
    const { data, error } = await this.db.rpc(name, { ...args, session_key });
    if (error) {
      if (error.message === 'SESSION_INVALID') this.forgetSession();
      throw new Error(error.message);
    }
    return data as T;
  }

  restore() {
    return this.request<Staff>('app_session');
  }

  async logout() {
    try {
      await this.request<void>('app_logout');
    } finally {
      this.forgetSession();
    }
  }

  async products() {
    const rows: Product[] = [];
    for (;;) {
      const data = await this.request<Product[]>('app_products', {
        row_offset: rows.length,
      });
      rows.push(...data);
      if (data.length < 50) return rows;
    }
  }

  save(product: Omit<Product, 'id' | 'owner_id'>, id?: string) {
    return this.request<void>('app_save_product', {
      product_id: id ?? null,
      product,
    });
  }

  deleteProduct(id: string) {
    return this.request<void>('app_delete_product', {
      product_id: id,
    });
  }

  record(saleDate: string, saleTime: string, method: string, items: Line[]) {
    return this.request<string>('record_sale', {
      sale_date: saleDate,
      sale_time: saleTime,
      method,
      items,
    });
  }

  updateSale(sale: Sale) {
    return this.request<void>('app_update_sale', {
      sale_id: sale.id,
      sale_date: sale.transaction_date,
      sale_time: sale.transaction_time,
      method: sale.payment,
      items: sale.transaction_details.map(({ id, quantity }) => ({
        id,
        quantity,
      })),
    });
  }

  deleteSale(id: string) {
    return this.request<void>('app_delete_sale', { sale_id: id });
  }

  report(start: string, end: string) {
    const pageSize = 100;
    return summarize(
      async (offset) =>
        (await this.history(offset, { start, end }, pageSize)).data,
      pageSize,
    );
  }

  async history(
    offset: number,
    range: { start: string; end: string },
    limit: number,
    withCount = false,
  ) {
    return this.request<{ data: Sale[]; count: number | null }>('app_history', {
      start_date: range.start,
      end_date: range.end,
      row_offset: offset,
      page_size: limit,
      with_count: withCount,
    });
  }
}
