import { PrismaClient } from '@prisma/client';
import { PrismaPg } from '@prisma/adapter-pg';

const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }) });

async function main() {
  const rows = await prisma.$queryRaw<any[]>`
    SELECT migration_name, finished_at, rolled_back_at, checksum
    FROM _prisma_migrations
    ORDER BY started_at
  `;
  console.log(JSON.stringify(rows, null, 2));
}

main().finally(() => prisma.$disconnect());
