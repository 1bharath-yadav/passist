#!/usr/bin/env node
// Imports the old Passist service's history.jsonl into the new session store. Safe to re-run.
import { importLegacyHistory } from '../src/session/index.mjs'

const result = await importLegacyHistory({ legacyPath: process.argv[2] || undefined })
console.log(result.found
  ? `legacy history: imported ${result.imported} turns into ${result.sessions} sessions (${result.duplicates} already present, ${result.skipped} unusable)`
  : 'legacy history: nothing to import')
