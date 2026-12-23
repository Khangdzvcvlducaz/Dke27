import { PrismaClient } from '@prisma/client'

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  dbReadyPromise: Promise<void> | undefined
}

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.PRISMA_LOG_QUERIES === '1' ? ['query', 'error'] : ['error'],
  })

globalForPrisma.prisma = db

export function ensureDbReady(): Promise<void> {
  if (process.env.NEXT_PHASE === 'phase-production-build') {
    return Promise.resolve()
  }
  if (!globalForPrisma.dbReadyPromise) {
    globalForPrisma.dbReadyPromise = (async () => {
      try {
        await db.$queryRawUnsafe('PRAGMA journal_mode = WAL;')
        await db.$queryRawUnsafe('PRAGMA synchronous = NORMAL;')
        await db.$queryRawUnsafe('PRAGMA busy_timeout = 5000;')
        await db.$queryRawUnsafe('PRAGMA cache_size = -16000;')
        await db.$queryRawUnsafe('PRAGMA temp_store = MEMORY;')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_order_status_created ON "Order" (status, createdAt)')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_order_day_status ON "Order" (day, status)')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_order_status_paidat ON "Order" (status, paidAt)')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_order_table_status ON "Order" (tableCode, status)')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_orderitem_orderid ON "OrderItem" (orderId)')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_notiflog_orderid_event ON "NotificationLog" (orderId, event)')
        await db.$executeRawUnsafe('CREATE INDEX IF NOT EXISTS idx_session_at ON "Session" (at)')
      } catch (e) {
        globalForPrisma.dbReadyPromise = undefined
        console.warn('[db] SQLite pragma/index init skipped:', (e as Error).message)
      }
    })()
  }
  return globalForPrisma.dbReadyPromise
}

if (process.env.NEXT_PHASE !== 'phase-production-build') {
  void ensureDbReady()
}
