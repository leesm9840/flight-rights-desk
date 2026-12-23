#!/usr/bin/env node
// Check a known-answer case file before you publish it. Reads the file only; calls nothing.
// Run: node tools/check-cases.mjs path/to/known-answers.json
import { readFileSync } from "node:fs";
import { validate, describe } from "../known-answers.js";

const path = process.argv[2];
if (!path) { console.error("Usage: node tools/check-cases.mjs <case-file.json>"); process.exit(2); }
let file;
try { file = JSON.parse(readFileSync(path, "utf8")); } catch (error) { console.error(`Cannot read ${path}: ${error.message}`); process.exit(2); }
const problems = validate(file);
if (problems.length) { for (const p of problems) console.error(`- ${p}`); process.exit(1); }
console.log(`${path}: ${file.cases.length} cases for the action "${file.desk.action}"${file.desk.base ? ` at ${file.desk.base}` : " of the desk that hosts the file"}.`);
for (const c of file.cases) console.log(`  ${c.id}: ${c.expect.map(describe).join("; ")}`);
