// Fails when a color is written directly instead of through a token in src/tokens.css.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const RAW = /#[0-9a-f]{3,8}\b|\b(?:rgb|hsl|hwb|lab|lch|oklab|oklch|color)a?\(/gi;
const NAMED = /(?:color|background|border|fill|stroke|outline)[\w-]*['"]?\s*:\s*['"]?[^;,}]*\b(?:blue|yellow|gold|red|green|orange|white|black|navy|purple|pink|gr[ae]y)\b/gi;

const problems = [];
for (const name of readdirSync('src', { recursive: true })) {
  if (!/\.(css|tsx?|jsx?)$/.test(name) || name === 'tokens.css') continue;
  readFileSync(join('src', name), 'utf8').split('\n').forEach((line, i) => {
    const code = line.replace(/var\(--[\w-]+\)/g, '');
    for (const hit of [...code.matchAll(RAW), ...code.matchAll(NAMED)]) {
      problems.push(`src/${name}:${i + 1} uses a raw color: ${hit[0].trim()}`);
    }
  });
}
if (problems.length) {
  console.error(problems.join('\n') + '\nUse a token from src/tokens.css instead.');
  process.exit(1);
}
console.log('Colors: every color comes from a token.');
