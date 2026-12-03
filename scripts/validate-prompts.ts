// Validates every prompts/*.json library file against prompts/library.schema.json.
// Plain Node, no dependencies: a small recursive interpreter for the handful of
// JSON Schema keywords the prompt schema actually uses.
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

type Schema = {
  type?: string;
  pattern?: string;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  minItems?: number;
  uniqueItems?: boolean;
  required?: string[];
  additionalProperties?: boolean;
  properties?: Record<string, Schema>;
  items?: Schema;
};

function validate(value: unknown, schema: Schema, path: string, errors: string[]): void {
  if (schema.type === "object") {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      errors.push(`${path}: expected an object`);
      return;
    }
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) {
      if (!(key in obj)) errors.push(`${path}: missing required field "${key}"`);
    }
    if (schema.additionalProperties === false) {
      const allowed = new Set(Object.keys(schema.properties ?? {}).concat("$schema"));
      for (const key of Object.keys(obj)) {
        if (!allowed.has(key)) errors.push(`${path}: unexpected field "${key}"`);
      }
    }
    for (const [key, propSchema] of Object.entries(schema.properties ?? {})) {
      if (key in obj) validate(obj[key], propSchema, `${path}.${key}`, errors);
    }
    return;
  }

  if (schema.type === "array") {
    if (!Array.isArray(value)) {
      errors.push(`${path}: expected an array`);
      return;
    }
    if (schema.minItems !== undefined && value.length < schema.minItems) {
      errors.push(`${path}: expected at least ${schema.minItems} items, got ${value.length}`);
    }
    if (schema.uniqueItems && new Set(value).size !== value.length) {
      errors.push(`${path}: items must be unique`);
    }
    if (schema.items) {
      value.forEach((item, i) => validate(item, schema.items!, `${path}[${i}]`, errors));
    }
    return;
  }

  if (schema.type === "string") {
    if (typeof value !== "string") {
      errors.push(`${path}: expected a string`);
      return;
    }
    if (schema.minLength !== undefined && value.length < schema.minLength) {
      errors.push(`${path}: shorter than ${schema.minLength} characters`);
    }
    if (schema.maxLength !== undefined && value.length > schema.maxLength) {
      errors.push(`${path}: longer than ${schema.maxLength} characters`);
    }
    if (schema.pattern !== undefined && !new RegExp(`^(?:${schema.pattern})$`).test(value)) {
      errors.push(`${path}: "${value}" doesn't match pattern ${schema.pattern}`);
    }
    return;
  }

  if (schema.type === "integer") {
    if (typeof value !== "number" || !Number.isInteger(value)) {
      errors.push(`${path}: expected an integer`);
      return;
    }
    if (schema.minimum !== undefined && value < schema.minimum) {
      errors.push(`${path}: must be >= ${schema.minimum}`);
    }
  }
}

const promptsDir = join(import.meta.dirname, "..", "prompts");
const schema = JSON.parse(readFileSync(join(promptsDir, "library.schema.json"), "utf8")) as Schema;

const files = readdirSync(promptsDir).filter((f) => f.endsWith(".json") && f !== "library.schema.json");
if (files.length === 0) {
  console.error("No prompt library files found in prompts/");
  process.exit(1);
}

let failed = false;
const seenIds = new Set<string>();

for (const file of files) {
  const path = join(promptsDir, file);
  const errors: string[] = [];
  let data: unknown;
  try {
    data = JSON.parse(readFileSync(path, "utf8"));
  } catch (e) {
    console.error(`✗ ${file}: invalid JSON (${(e as Error).message})`);
    failed = true;
    continue;
  }
  validate(data, schema, file, errors);

  // Cross-file check beyond the schema: SPEC §10 says prompt IDs are never reused,
  // and pooling libraries (D20) depends on every prompt ID being globally unique.
  const lib = data as { id?: string; prompts?: { id: string }[] };
  for (const p of lib.prompts ?? []) {
    if (seenIds.has(p.id)) errors.push(`${file}: prompt id "${p.id}" is reused across libraries`);
    seenIds.add(p.id);
  }

  if (errors.length > 0) {
    failed = true;
    console.error(`✗ ${file}:`);
    for (const e of errors) console.error(`    ${e}`);
  } else {
    console.log(`✓ ${file} (${lib.prompts?.length ?? 0} prompts)`);
  }
}

if (failed) {
  console.error("\nPrompt library validation failed.");
  process.exit(1);
}
console.log("\nAll prompt libraries are valid.");
