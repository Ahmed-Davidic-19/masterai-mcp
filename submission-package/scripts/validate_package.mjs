#!/usr/bin/env node
/**
 * MasterAI Now - submission package validator.
 *
 * Checks the ZIP payload against the rules documented in
 *   https://developers.openai.com/plugins/deploy/submission
 *   https://developers.openai.com/plugins/deploy/submission-errors
 *   https://developers.openai.com/plugins/build/plugins
 *
 * No dependencies: PNG dimensions are read from the IHDR chunk directly.
 *
 * Usage:  node scripts/validate_package.mjs <plugin-dir>
 * Exit:   0 = no blocking errors, 1 = blocking errors
 */

import { readFileSync, statSync, readdirSync, existsSync } from 'node:fs';
import { join, extname } from 'node:path';

const dir = process.argv[2];
if (!dir) {
  console.error('usage: node scripts/validate_package.mjs <plugin-dir>');
  process.exit(2);
}

const errors = [];
const warnings = [];
const notes = [];

const err = (code, msg) => errors.push(`[error] ${code}: ${msg}`);
const warn = (code, msg) => warnings.push(`[warn ] ${code}: ${msg}`);
const ok = (msg) => notes.push(`[ok   ] ${msg}`);

const isHttps = (v) => typeof v === 'string' && v.startsWith('https://');
const hex = (v) => typeof v === 'string' && /^#[0-9A-Fa-f]{6}$/.test(v);

/** The one approved production MCP endpoint for this submission. */
const EXPECTED_MCP_URL = 'https://masterai-mcp.eternalgamedevs.workers.dev/mcp';
const STALE_ENDPOINT = /mcp\.masterainow\.com/i;
/** Listing copy must stay neutral: no offers, tiers or promotions. */
const COMMERCIAL_COPY = /\b(premium|subscription|subscribe|discount|promo(tion)?|sale|upgrade|pricing|paid plan)\b/i;

const readJson = (rel) => {
  const p = join(dir, rel);
  if (!existsSync(p)) {
    err('missing_file', `${rel} is missing`);
    return null;
  }
  let raw;
  try {
    raw = readFileSync(p, 'utf8');
  } catch {
    err('unreadable', `${rel} is not readable UTF-8`);
    return null;
  }
  try {
    const parsed = JSON.parse(raw);
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      err('wrong_type', `${rel} must contain a JSON object`);
      return null;
    }
    return parsed;
  } catch (e) {
    err('json_malformed', `${rel}: ${e.message}`);
    return null;
  }
};

/** WCAG relative luminance / contrast, used for the brandColor checks. */
function luminance(h) {
  const c = [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
  const lin = c.map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(a, b) {
  const la = luminance(a);
  const lb = luminance(b);
  const [hi, lo] = la > lb ? [la, lb] : [lb, la];
  return (hi + 0.05) / (lo + 0.05);
}

const CATEGORIES = [
  'Productivity',
  'Creativity',
  'Developer Tools',
  'Business & Operations',
  'Data & Analytics',
  'Communication',
  'Education & Research',
  'Security',
  'Finance',
  'Healthcare',
  'Travel',
  'Entertainment',
  'Other',
];

// --------------------------------------------------------------------------- //
// plugin.json - package identity
// --------------------------------------------------------------------------- //

const plugin = readJson('plugin.json');

if (plugin) {
  if (plugin.$schema !== 'https://agent-plugins.org/schemas/1.0.0/plugin.schema.json') {
    err('plugin_schema', 'root $schema must be https://agent-plugins.org/schemas/1.0.0/plugin.schema.json');
  }
  if (typeof plugin.name !== 'string' || !plugin.name) {
    err('plugin_name_missing', 'name is required');
  } else {
    if (plugin.name.length > 64) err('plugin_name_too_long', 'name must be <= 64 characters');
    if (!/^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(plugin.name)) {
      err('plugin_name_format', 'name must start with a letter/digit and use only letters, digits, _ or -');
    }
    ok(`plugin name "${plugin.name}"`);
  }
  if (typeof plugin.version !== 'string' || !/^\d+\.\d+\.\d+/.test(plugin.version)) {
    err('plugin_version_not_semver', 'version must be a semantic version such as 1.0.0');
  } else {
    ok(`version ${plugin.version}`);
  }
  if (typeof plugin.description !== 'string' || !plugin.description) {
    err('plugin_description_missing', 'root description is required');
  } else if (plugin.description.length > 4000) {
    err('plugin_description_too_long', 'root description must be <= 4000 characters');
  }
  if (!plugin.author || typeof plugin.author.name !== 'string' || !plugin.author.name) {
    err('plugin_author_missing', 'author.name is required');
  } else if (plugin.author.name.length > 120) {
    err('plugin_author_too_long', 'author.name must be <= 120 characters');
  }
  if (plugin.homepage && !isHttps(plugin.homepage)) {
    err('plugin_homepage_format', 'homepage must be an HTTPS URL');
  }
}

// --------------------------------------------------------------------------- //
// plugin.json - listing interface
// --------------------------------------------------------------------------- //

const ext = plugin?.extensions?.['com.openai'];
if (plugin && (!ext || typeof ext !== 'object')) {
  err('openai_extension_missing', 'extensions.com.openai is required for listing metadata');
}
const ui = ext?.interface ?? {};

const checkText = (key, max, required = true, oneLine = true) => {
  const v = ui[key];
  if (v === undefined || v === null || v === '') {
    if (required) err(`plugin_${key}_missing`, `interface.${key} is required`);
    return;
  }
  if (typeof v !== 'string') {
    err(`plugin_${key}_wrong_type`, `interface.${key} must be a string`);
    return;
  }
  if (oneLine && v.includes('\n')) err(`plugin_${key}_multiline`, `interface.${key} must fit on one line`);
  if (v.length > max) {
    err(`plugin_${key}_too_long`, `interface.${key} is ${v.length} characters, limit is ${max}`);
  } else {
    ok(`interface.${key} (${v.length}/${max} chars)`);
  }
};

checkText('displayName', 30);
checkText('shortDescription', 30);
checkText('longDescription', 4000, true, false);
checkText('developerName', 80);
checkText('category', 60);

// The directory listing must stay educational and free of offers or promotions.
for (const [label, value] of [
  ['plugin.description', plugin?.description],
  ['interface.displayName', ui.displayName],
  ['interface.shortDescription', ui.shortDescription],
  ['interface.longDescription', ui.longDescription],
  ['interface.commerce_description', ext?.review?.commerce_description],
]) {
  if (typeof value === 'string' && COMMERCIAL_COPY.test(value)) {
    err('commercial_language', `${label} contains promotional or pricing language`);
  }
}
ok('listing copy contains no pricing or promotion language');

if (ui.category && !CATEGORIES.includes(ui.category)) {
  err('plugin_category_unknown', `interface.category must be one of: ${CATEGORIES.join(', ')}`);
}
if (ui.capabilities !== undefined) {
  if (!Array.isArray(ui.capabilities)) {
    err('plugin_capabilities_wrong_type', 'capabilities must be an array');
  } else {
    if (ui.capabilities.length > 20) err('plugin_capabilities_too_many', 'at most 20 capabilities');
    ui.capabilities.forEach((c, i) => {
      if (typeof c !== 'string' || c.length === 0) {
        err('plugin_capability_wrong_type', `capabilities[${i}] must be a non-empty string`);
      } else if (c.length > 120) {
        err('plugin_capability_too_long', `capabilities[${i}] must be <= 120 characters`);
      }
    });
    ok(`${ui.capabilities.length} capabilities`);
  }
}

// The four listing URLs are required for a remote MCP submission.
for (const key of ['websiteURL', 'supportURL', 'privacyPolicyURL', 'termsOfServiceURL']) {
  const v = ui[key];
  if (v === undefined) {
    err('plugin_url_missing', `interface.${key} is required for public review of an MCP plugin`);
    continue;
  }
  if (!isHttps(v)) err('plugin_url_format', `interface.${key} must be an HTTPS URL`);
  else if (v.length > 1024) err('plugin_url_too_long', `interface.${key} must be <= 1024 characters`);
  else ok(`interface.${key} = ${v}`);
}

if (ui.defaultPrompt !== undefined) {
  const list = Array.isArray(ui.defaultPrompt) ? ui.defaultPrompt : [ui.defaultPrompt];
  if (list.length > 3) err('plugin_default_prompt_too_many', 'at most three defaultPrompt entries');
  list.forEach((p, i) => {
    if (typeof p !== 'string' || !p) {
      err('plugin_default_prompt_empty', `defaultPrompt[${i}] must be non-empty`);
    } else if (p.length > 128) {
      err('plugin_default_prompt_too_long', `defaultPrompt[${i}] is ${p.length} chars, limit 128`);
    } else if (p.includes('\n')) {
      err('plugin_default_prompt_character_unsupported', `defaultPrompt[${i}] must be one line`);
    }
  });
  ok(`${list.length} default prompts (each <= 128 chars)`);
}

for (const [key, against, label] of [
  ['brandColor', '#FFFFFF', 'white'],
  ['brandColorDark', '#212121', '#212121'],
]) {
  const v = ui[key];
  if (v === undefined) continue;
  if (!hex(v)) {
    err(`plugin_${key}_format`, `interface.${key} must be a six-digit hex colour`);
    continue;
  }
  const ratio = contrast(v, against);
  if (ratio < 2) {
    err(`plugin_${key}_contrast`, `interface.${key} ${v} is ${ratio.toFixed(2)}:1 against ${label}, needs >= 2:1`);
  } else {
    ok(`interface.${key} ${v} = ${ratio.toFixed(2)}:1 against ${label}`);
  }
}

// --------------------------------------------------------------------------- //
// plugin.json - branding assets
// --------------------------------------------------------------------------- //

const pngSize = (abs) => {
  const buf = readFileSync(abs);
  if (buf.length < 24 || buf.toString('ascii', 1, 4) !== 'PNG') return null;
  return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
};

const checkAsset = (key) => {
  const rel = ui[key];
  if (rel === undefined) return;
  if (typeof rel !== 'string' || !rel) {
    err('declared_asset_path_empty', `interface.${key} must be a non-empty path`);
    return;
  }
  if (!rel.startsWith('./')) {
    err('branding_asset_path_missing_root_prefix', `interface.${key} must start with ./`);
  }
  if (rel.includes('..')) {
    err('declared_asset_path_unsafe', `interface.${key} must not traverse outside the package`);
  }
  const abs = join(dir, rel);
  if (!existsSync(abs)) {
    err('declared_asset_file_missing', `interface.${key} -> ${rel} does not exist in the package`);
    return;
  }
  const st = statSync(abs);
  if (!st.isFile()) {
    err('declared_asset_not_regular_file', `interface.${key} -> ${rel} is not a regular file`);
    return;
  }
  const e = extname(abs).toLowerCase();
  if (!['.png', '.jpg', '.jpeg', '.webp', '.svg'].includes(e)) {
    err('image_file_format_unsupported', `${rel} must be png, jpg, jpeg, webp or svg`);
    return;
  }
  if (st.size > 5 * 1024 * 1024) {
    err('image_file_too_large', `${rel} is ${(st.size / 1048576).toFixed(2)} MiB, limit 5 MiB`);
  }
  if (e !== '.png') {
    ok(`interface.${key} -> ${rel} (${e}, ${(st.size / 1024).toFixed(0)} KiB)`);
    return;
  }
  const dim = pngSize(abs);
  if (!dim) {
    err('raster_image_decode_failed', `${rel} is not a readable PNG`);
    return;
  }
  // logo and composerIcon must be square; dark variants are checked the same way
  if (dim.w !== dim.h) err('raster_image_not_square', `${rel} is ${dim.w}x${dim.h}, must be square`);
  if (dim.w < 48 || dim.h < 48) err('raster_image_dimensions_too_small', `${rel} must be at least 48x48`);
  if (dim.w > 4096 || dim.h > 4096) err('raster_image_dimensions_too_large', `${rel} must be at most 4096px per side`);
  ok(`interface.${key} -> ${rel} (${dim.w}x${dim.h}, ${(st.size / 1024).toFixed(0)} KiB)`);
};

for (const key of ['logo', 'composerIcon']) {
  if (ui[key] === undefined) err('plugin_logo_path_missing', `interface.${key} is required`);
}
for (const key of ['logo', 'composerIcon', 'logoDark', 'composerIconDark']) checkAsset(key);

if (ui.screenshots !== undefined) {
  warn('screenshot_configuration_excluded', 'interface.screenshots requires custom UI; this plugin ships none, so leave it out');
}
if (ext && (ext.apps !== undefined || existsSync(join(dir, '.app.json')))) {
  err('app_configuration_excluded', 'ZIP uploads must not include apps/.app.json; the remote server is submitted through With MCP');
}
if (ext && ext.hooks !== undefined) {
  err('hooks_not_allowed', 'plugins with lifecycle hooks are not eligible for the public directory');
}

// --------------------------------------------------------------------------- //
// review information
// --------------------------------------------------------------------------- //

const review = ext?.review;
if (!review) {
  warn('review_missing', 'extensions.com.openai.review is optional in the ZIP but required before MCP review');
} else {
  const pos = review.test_cases?.positive;
  const neg = review.test_cases?.negative;
  if (!Array.isArray(pos) || pos.length < 5) {
    err('review_positive_cases', 'five positive test cases are required for initial MCP review');
  } else {
    ok(`${pos.length} positive test cases`);
  }
  if (!Array.isArray(neg) || neg.length < 3) {
    err('review_negative_cases', 'three negative test cases are required for initial MCP review');
  } else {
    ok(`${neg.length} negative test cases`);
  }
  if (!review.demo_recording_url) {
    err('review_demo_recording_url', 'review.demo_recording_url is required for MCP review');
  } else if (!isHttps(review.demo_recording_url)) {
    err('review_demo_recording_url_format', 'review.demo_recording_url must be an HTTPS URL');
  }
  if (review.test_credentials !== undefined || review.reviewer_instructions !== undefined) {
    err('review_credentials_in_package', 'credentials and reviewer instructions must never be in the package');
  }
}

// --------------------------------------------------------------------------- //
// mcp.json
// --------------------------------------------------------------------------- //

const mcp = readJson('mcp.json');
if (mcp) {
  if (mcp.$schema !== 'https://agent-plugins.org/schemas/1.0.0/mcp.schema.json') {
    err('mcp_schema', 'mcp.json $schema must be https://agent-plugins.org/schemas/1.0.0/mcp.schema.json');
  }
  const servers = mcp.mcpServers;
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) {
    err('mcp_servers_missing', 'mcp.json must contain an mcpServers object');
  } else {
    const names = Object.keys(servers);
    if (names.length !== 1) {
      err('mcp_server_count', `only one MCP server can be connected per plugin, found ${names.length}`);
    }
    for (const name of names) {
      const s = servers[name];
      if (!s || typeof s !== 'object') {
        err('mcp_server_wrong_type', `mcpServers.${name} must be an object`);
        continue;
      }
      if (s.type !== 'streamable-http') {
        err('mcp_transport', `mcpServers.${name}.type must be "streamable-http", found ${JSON.stringify(s.type)}`);
      }
      if (typeof s.url !== 'string' || !s.url.startsWith('https://')) {
        err('mcp_url', `mcpServers.${name}.url must be a public HTTPS endpoint`);
      } else if (s.url !== EXPECTED_MCP_URL) {
        err(
          'mcp_url_wrong_endpoint',
          `mcpServers.${name}.url must be exactly ${EXPECTED_MCP_URL}, found ${s.url}`,
        );
      }
      if (s.headers && Object.keys(s.headers).length > 0) {
        err('mcp_headers_not_allowed', 'public submission rejects non-empty server headers');
      }
      if (s.clientSecret !== undefined) {
        err('mcp_secret_in_package', 'clientSecret must not be included in mcp.json');
      }
      ok(`MCP server "${name}" -> ${s.url} (${s.type})`);
    }
  }
}

// --------------------------------------------------------------------------- //
// skills/
// --------------------------------------------------------------------------- //

const skillsDir = join(dir, 'skills');
if (!existsSync(skillsDir)) {
  err('archive_plugin_files_missing', 'the archive must contain at least one valid skill under skills/');
} else {
  const skills = readdirSync(skillsDir).filter((d) => !d.startsWith('.'));
  if (skills.length === 0) err('archive_plugin_files_missing', 'skills/ contains no skill directory');
  for (const name of skills) {
    const skillFile = join(skillsDir, name, 'SKILL.md');
    if (!existsSync(skillFile)) {
      err('skill_manifest_missing', `skills/${name}/SKILL.md is missing`);
      continue;
    }
    const raw = readFileSync(skillFile, 'utf8');
    if (!raw.startsWith('---')) {
      err('skill_frontmatter_missing', `skills/${name}/SKILL.md must start with YAML front matter`);
      continue;
    }
    const end = raw.indexOf('\n---', 3);
    if (end === -1) {
      err('skill_frontmatter_unclosed', `skills/${name}/SKILL.md front matter is not closed`);
      continue;
    }
    const fm = raw.slice(3, end);
    const body = raw.slice(end + 4).trim();
    const field = (key) => {
      const m = fm.match(new RegExp(`^${key}:\\s*(.+)$`, 'm'));
      return m ? m[1].trim() : '';
    };
    const sName = field('name');
    const sDesc = field('description');
    if (!sName) err('skill_name_missing', `skills/${name}: name is required`);
    if (!sDesc) err('skill_description_missing', `skills/${name}: description is required`);
    if (sDesc.length > 1024) err('skill_description_too_long', `skills/${name}: description must be <= 1024 characters`);
    if (!body) err('skill_body_empty', `skills/${name}: instructions must not be empty`);
    if (plugin?.name && sName && `${plugin.name}:${sName}`.length > 64) {
      err('skill_identity_too_long', `${plugin.name}:${sName} exceeds 64 characters`);
    }
    ok(`skill "${sName}" (${sDesc.length} char description, ${body.length} char body)`);
  }
}

// --------------------------------------------------------------------------- //
// secret scan + stray files
// --------------------------------------------------------------------------- //

const SECRET_PATTERNS = [
  [/sk-[A-Za-z0-9]{16,}/, 'OpenAI-style API key'],
  [/eyJ[A-Za-z0-9_-]{20,}\.[A-Za-z0-9_-]{20,}/, 'JWT'],
  [/SUPABASE_SERVICE_ROLE_KEY/, 'Supabase service role key reference'],
  [/POLAR_ACCESS_TOKEN|POLAR_WEBHOOK_SECRET/, 'payment secret reference'],
  [/CERTIFICATE_SIGNING_SECRET|REVALIDATE_SECRET/, 'signing secret reference'],
  [/Bearer\s+[A-Za-z0-9._-]{20,}/, 'bearer token'],
];

const walk = (d, out = []) => {
  for (const entry of readdirSync(d, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) {
      if (entry.isDirectory()) err('hidden_directory', `${join(d, entry.name)} is a hidden directory inside the package`);
      continue;
    }
    const p = join(d, entry.name);
    if (entry.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
};

const files = walk(dir);
for (const file of files) {
  const e = extname(file).toLowerCase();
  if (!['.json', '.md', '.txt', '.yaml', '.yml'].includes(e)) continue;
  const raw = readFileSync(file, 'utf8');
  if (STALE_ENDPOINT.test(raw)) {
    err('stale_endpoint', `${file}: references the retired mcp.masterainow.com endpoint`);
  }
  for (const [re, label] of SECRET_PATTERNS) {
    const m = raw.match(re);
    if (m) err('secret_detected', `${file}: possible ${label} ("${m[0].slice(0, 12)}...")`);
  }
}
ok(`secret scan complete across ${files.length} file(s)`);

// --------------------------------------------------------------------------- //
// report
// --------------------------------------------------------------------------- //

console.log(`MasterAI Now package validation: ${dir}\n`);
for (const line of notes) console.log(line);
for (const line of warnings) console.log(line);
for (const line of errors) console.log(line);
console.log(`\n${errors.length} error(s), ${warnings.length} warning(s), ${notes.length} check(s) passed`);
process.exit(errors.length ? 1 : 0);
