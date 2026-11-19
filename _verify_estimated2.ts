import { readEstimatedOpeningDisplayPg } from './app/lib/db/read/estimatedOpening';

async function main() {
  for (const product of ['cashout', 'sendmoney'] as const) {
    const result = await readEstimatedOpeningDisplayPg(product);
    console.log(`${product}: fileName=${result.lastImport?.fileName}  shopCount=${result.lastImport?.shopCount}  uploadedAt=${result.uploadedAt?.toISOString()}  shopRows.length=${result.shopRows.length}`);
  }
}

main().then(() => process.exit(0)).catch((e) => { console.error(e); process.exit(1); });
