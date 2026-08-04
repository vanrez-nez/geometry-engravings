#!/usr/bin/env node

import { copyFile, readFile, writeFile } from "node:fs/promises";
import { basename, dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { migrateJsonValue } from "../src/model/storage-migration.ts";

interface Options {
  check: boolean;
  inPlace: boolean;
  inputs: string[];
  output?: string;
}

function parseArgs(args: string[]): Options {
  const options: Options = { check: false, inPlace: false, inputs: [] };
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === "--check") options.check = true;
    else if (arg === "--in-place") options.inPlace = true;
    else if (arg === "--output") {
      const output = args[++index];
      if (!output) throw new Error("--output requires a file path");
      options.output = output;
    } else if (arg === "--help" || arg === "-h") {
      printUsage();
      process.exit(0);
    } else if (arg.startsWith("-")) throw new Error(`Unknown option: ${arg}`);
    else options.inputs.push(arg);
  }
  if (options.inputs.length === 0) throw new Error("Provide at least one document or library JSON file.");
  if (options.inPlace && options.output) throw new Error("--in-place and --output cannot be combined.");
  if (options.output && options.inputs.length !== 1) throw new Error("--output can only be used with one input file.");
  if (options.check && (options.inPlace || options.output)) throw new Error("--check cannot be combined with write options.");
  return options;
}

async function migrateFile(inputPath: string, options: Options): Promise<boolean> {
  const input = resolve(inputPath);
  const source = await readFile(input, "utf8");
  const raw = JSON.parse(source) as unknown;
  const migration = migrateJsonValue(raw);
  const serialized = JSON.stringify(migration.value);
  const canonicalBefore = JSON.stringify(raw);
  const changed = canonicalBefore !== serialized;
  const beforeBytes = Buffer.byteLength(source);
  const afterBytes = Buffer.byteLength(serialized);
  const savings = beforeBytes === 0 ? 0 : ((beforeBytes - afterBytes) / beforeBytes) * 100;

  if (options.check) {
    console.log(`${changed ? "MIGRATE" : "OK"} ${input} (${migration.kind}, ${beforeBytes} -> ${afterBytes} bytes, ${savings.toFixed(1)}% smaller)`);
    return changed;
  }

  let output = options.output ? resolve(options.output) : defaultOutputPath(input);
  if (options.inPlace) {
    output = input;
    const backup = await availableBackupPath(input);
    await copyFile(input, backup);
    console.log(`Backup: ${backup}`);
  }
  await writeFile(output, serialized, "utf8");
  console.log(`Migrated ${migration.kind}: ${input} -> ${output} (${beforeBytes} -> ${afterBytes} bytes, ${savings.toFixed(1)}% smaller)`);
  return changed;
}

function defaultOutputPath(input: string): string {
  const extension = extname(input);
  const stem = basename(input, extension);
  return join(dirname(input), `${stem}.v4${extension || ".json"}`);
}

async function availableBackupPath(input: string): Promise<string> {
  const base = `${input}.bak`;
  try {
    await readFile(base);
  } catch {
    return base;
  }
  return `${base}.${Date.now()}`;
}

function printUsage(): void {
  console.log(`Usage: npm run migrate-documents -- [options] <file...>

Options:
  --check          Report files that are not canonical compact v4; write nothing
  --output <file>  Write one input to an explicit output path
  --in-place       Replace each input after creating a .bak backup
  -h, --help       Show this help

Without write options, each input is written to a sibling *.v4.json file.`);
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  let changed = false;
  for (const input of options.inputs) changed = await migrateFile(input, options) || changed;
  if (options.check && changed) process.exitCode = 1;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main().catch((error: unknown) => {
    console.error(`Migration failed: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  });
}
