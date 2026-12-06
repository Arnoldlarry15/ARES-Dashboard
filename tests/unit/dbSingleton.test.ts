import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const mockPoolInstances: unknown[] = [];
const mockPrismaInstances: unknown[] = [];

vi.mock('pg', () => ({
  Pool: vi.fn(function MockPool(this: Record<string, unknown>, config: unknown) {
    this.config = config;
    mockPoolInstances.push(this);
  }),
}));

vi.mock('@prisma/adapter-pg', () => ({
  PrismaPg: vi.fn(function MockPrismaPg(this: Record<string, unknown>, pool: unknown) {
    this.pool = pool;
  }),
}));

vi.mock('@prisma/client', () => ({
  PrismaClient: vi.fn(function MockPrismaClient(this: Record<string, unknown>, opts: unknown) {
    this.opts = opts;
    this.user = { findUnique: vi.fn() };
    this.campaign = { findMany: vi.fn() };
    mockPrismaInstances.push(this);
  }),
}));

describe('utils/db production singleton caching', () => {
  const originalNodeEnv = process.env.NODE_ENV;
  const originalDatabaseUrl = process.env.DATABASE_URL;
  const originalPgPoolMax = process.env.PG_POOL_MAX;

  beforeEach(() => {
    vi.resetModules();
    mockPoolInstances.length = 0;
    mockPrismaInstances.length = 0;
    const g = global as unknown as { prisma?: unknown; pgPool?: unknown };
    delete g.prisma;
    delete g.pgPool;
  });

  afterEach(() => {
    process.env.NODE_ENV = originalNodeEnv;
    if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = originalDatabaseUrl;
    if (originalPgPoolMax === undefined) delete process.env.PG_POOL_MAX;
    else process.env.PG_POOL_MAX = originalPgPoolMax;
    const g = global as unknown as { prisma?: unknown; pgPool?: unknown };
    delete g.prisma;
    delete g.pgPool;
  });

  it('reuses a single pg.Pool and PrismaClient across calls in NODE_ENV=production', async () => {
    process.env.NODE_ENV = 'production';
    process.env.DATABASE_URL = 'postgresql://user:pass@ep-example.neon.tech/ares_dashboard?sslmode=require';
    process.env.PG_POOL_MAX = '7';

    const { getPrismaClient, prisma } = await import('../../utils/db');

    const c1 = getPrismaClient();
    const c2 = getPrismaClient();
    const u1 = prisma.user;
    const camp1 = prisma.campaign;

    expect(c1).toBe(c2);
    expect(u1).toBeDefined();
    expect(camp1).toBeDefined();
    expect(mockPoolInstances).toHaveLength(1);
    expect(mockPrismaInstances).toHaveLength(1);

    const poolConfig = (mockPoolInstances[0] as { config: { max: number; idleTimeoutMillis: number } }).config;
    expect(poolConfig.max).toBe(7);
    expect(poolConfig.idleTimeoutMillis).toBe(30_000);
  });
});
