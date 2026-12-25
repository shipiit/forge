#!/usr/bin/env node
import { startServer } from './start.js';

startServer().catch((err) => {
  console.error(err);
  process.exit(1);
});
