import { fileRecords } from '@runeditrun/rer/modules/portability/files';

const [path, ...extra] = process.argv.slice(2);
if (!path || extra.length) {
  console.error('Usage: node scripts/archive-inventory.mjs FILE.rer');
  process.exitCode = 2;
} else {
  try {
    let manifest, closing;
    for await (const record of fileRecords(path)) {
      if (record.kind === 'manifest') manifest = record;
      if (record.kind === 'closing') closing = record;
    }
    if (manifest.product !== 'workforce/lanyard') throw new Error('Unexpected archive product');
    console.log(JSON.stringify({
      product: manifest.product,
      exportedAt: manifest.exportedAt,
      archiveHash: closing.archiveHash,
      tables: Object.fromEntries(manifest.tables.map(({ name, count }) => [name, count])),
      objects: manifest.objects.length,
      payloads: manifest.payloads.length,
      excludedTables: manifest.excludedTables,
      excludedColumns: manifest.excludedColumns,
      requiredConfiguration: manifest.requiredConfiguration,
    }, null, 2));
  } catch {
    console.error('Could not verify this Lanyard archive. Check the file and keep the original backup.');
    process.exitCode = 1;
  }
}
