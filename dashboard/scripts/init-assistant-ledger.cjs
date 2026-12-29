const { isAbsolute } = require('node:path');
const { initializeAssistantLedger } = require('../lib/assistant-ledger.ts');

const file = process.argv[2];
if (!file || !isAbsolute(file)) throw new Error('Pass the absolute path of a new usage ledger file.');
initializeAssistantLedger(file);
