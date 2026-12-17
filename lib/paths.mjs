import { mkdir } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const currentDir = dirname(fileURLToPath(import.meta.url));

export const WORKBENCH_ROOT = resolve(currentDir, '..');
export const WORKSPACE_ROOT = WORKBENCH_ROOT;

export const SKILLS_ROOT = process.env.TIETU_SKILLS_DIR
  ? resolve(process.env.TIETU_SKILLS_DIR)
  : join(WORKBENCH_ROOT, 'tracks-skills');

export const RULES_ROOT = join(WORKBENCH_ROOT, 'rules');
export const LEGACY_OUTPUT_ROOT = join(WORKBENCH_ROOT, 'legacy-output');

export const PUBLIC_DIR = join(WORKBENCH_ROOT, 'public');
export const DATA_DIR = join(WORKBENCH_ROOT, 'data');
export const UPLOADS_DIR = join(DATA_DIR, 'uploads');
export const RENDERS_DIR = join(DATA_DIR, 'renders');
export const TASKS_DIR = join(DATA_DIR, 'tasks');
export const EXPORTS_DIR = join(DATA_DIR, 'exports');

export const MATERIALS_FILE = join(DATA_DIR, 'materials.json');
export const DRAFTS_FILE = join(DATA_DIR, 'drafts.json');
export const SETTINGS_FILE = join(DATA_DIR, 'settings.json');
export const LOGS_FILE = join(DATA_DIR, 'publish-logs.json');

export async function ensureWorkbenchDirs() {
  await Promise.all([
    mkdir(DATA_DIR, { recursive: true }),
    mkdir(UPLOADS_DIR, { recursive: true }),
    mkdir(RENDERS_DIR, { recursive: true }),
    mkdir(TASKS_DIR, { recursive: true }),
    mkdir(EXPORTS_DIR, { recursive: true }),
    mkdir(SKILLS_ROOT, { recursive: true }),
  ]);
}
