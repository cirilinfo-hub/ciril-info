import { describe, expect, it, vi } from 'vitest';
import { AuthService } from './auth.service.js';
import { addTour } from './tours.js';

describe('addTour', () => {
  it('adds a tour', () => expect(addTour([], 'customer')).toEqual(['customer']));
  it('adds it only once', () => expect(addTour(['customer'], 'customer')).toEqual(['customer']));
  it('keeps the others', () => expect(addTour(['customer'], 'admin')).toEqual(['customer', 'admin']));
  it('does not change the list it was given', () => {
    const seen = ['customer'];
    addTour(seen, 'admin');
    expect(seen).toEqual(['customer']);
  });
});

describe('AuthService.markTourSeen', () => {
  const run = async (seen: string[], tour: 'customer' | 'admin') => {
    const db = {
      user: {
        findUniqueOrThrow: vi.fn(async () => ({ toursSeen: seen })),
        update: vi.fn(async (_a: unknown) => undefined),
      },
    };
    const out = await AuthService.prototype.markTourSeen.call({ db } as never, { id: 'u1' } as never, tour);
    return { out, db };
  };
  it('saves a new tour for that user only', async () => {
    const { out, db } = await run([], 'customer');
    expect(out).toEqual({ toursSeen: ['customer'] });
    expect(db.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { toursSeen: ['customer'] } });
  });
  it('writes nothing when it was already recorded', async () => {
    const { out, db } = await run(['customer'], 'customer');
    expect(out).toEqual({ toursSeen: ['customer'] });
    expect(db.user.update).not.toHaveBeenCalled();
  });
});
