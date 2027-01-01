// Sends one tiny test question to the AI. It never prints your key.
require('dotenv').config();
const { readAi, ask } = require('./src/ai');
const cfg = readAi();
ask(cfg, fetch, 'Reply with the single word OK.', [{ role: 'user', text: 'Test' }])
  .then(() => console.log(`OK       The AI works (${cfg.provider}, ${cfg.model}).`))
  .catch((e) => console.log(`PROBLEM  ${e.message}`));
