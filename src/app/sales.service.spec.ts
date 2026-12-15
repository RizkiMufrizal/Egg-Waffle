import { vi } from 'vitest';
import { SalesService } from './sales.service';

const rpc = vi.hoisted(() => vi.fn());
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ rpc }) }));

describe('Staff sessions', () => {
  const key = 'egg-waffle-session';
  const staff = { id: 'staff', username: 'kasir' };
  afterEach(() => {
    localStorage.removeItem(key);
    sessionStorage.removeItem(key);
    rpc.mockReset();
  });
  for (const remember of [true, false]) {
    it('saves only the token with rememberMe=' + remember, async () => {
      const service = new SalesService();
      rpc.mockReturnValueOnce({
        throwOnError: async () => ({ data: { ...staff, token: 'opaque' } }),
      });
      await service.login('kasir', 'test-only-password', remember);
      expect(rpc).toHaveBeenCalledWith(
        'app_login',
        expect.objectContaining({ remember_me: remember }),
      );
      expect(localStorage.getItem(key)).toBe(remember ? 'opaque' : null);
      expect(sessionStorage.getItem(key)).toBe(remember ? null : 'opaque');
      sessionStorage.removeItem(key);
      const reopened = new SalesService();
      expect(reopened.hasSession).toBe(remember);
      if (remember) {
        rpc.mockResolvedValueOnce({ data: staff });
        expect(await reopened.restore()).toEqual(staff);
        rpc.mockResolvedValueOnce({ data: null });
        await reopened.logout();
        expect(new SalesService().hasSession).toBe(false);
      }
    });
  }
  it('forgets revoked sessions', async () => {
    localStorage.setItem(key, 'revoked');
    rpc.mockResolvedValueOnce({ error: { message: 'SESSION_INVALID' } });
    await expect(new SalesService().restore()).rejects.toThrow(
      'SESSION_INVALID',
    );
    expect(localStorage.getItem(key)).toBeNull();
  });
});
