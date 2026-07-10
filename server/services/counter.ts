import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';

const COUNTER_PATH = join(process.cwd(), 'keys', 'issuance-counter.json');

export function nextIssuance(): { certificateId: string; statusIndex: number } {
  const n = existsSync(COUNTER_PATH)
    ? (JSON.parse(readFileSync(COUNTER_PATH, 'utf-8')).next as number)
    : 1;
  writeFileSync(COUNTER_PATH, JSON.stringify({ next: n + 1 }));
  return { certificateId: `VPDF-2026-${String(n).padStart(5, '0')}`, statusIndex: n };
}
