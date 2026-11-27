#!/usr/bin/env node
// Thin launcher. Node >= 24 strips TypeScript types natively (no build step).
import { main } from '../src/cli/main.ts';
main(process.argv.slice(2)).then((code) => { process.exitCode = code; });
