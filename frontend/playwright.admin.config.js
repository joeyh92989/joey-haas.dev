import { randomBytes } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'
import { e2eBackendBin, E2E_DB_URL } from './e2e/admin-env.js'

/**
 * Local admin suite (#205): signs in as admin against a real backend on an
 * empty `joeyhaas_e2e` database. Run it through `npm run e2e:admin`, which
 * prepares the database first. Needs a build (`VITE_DAILY_SALT=local npm run
 * build`) and the backend venv (E2E_BACKEND_BIN overrides its bin directory).
 */
// E2E_PREVIEW_PORT moves the preview off 4173 when another worktree holds it.
const PORT = process.env.E2E_PREVIEW_PORT ?? '4173'
const AUTH_FILE = 'e2e/.auth/admin.json'

// E2E_SKIP_FILES: comma-separated spec file names to leave out of this run.
function skipFiles() {
  return (process.env.E2E_SKIP_FILES ?? '')
    .split(',')
    .filter(Boolean)
    .map((name) => `**/${name}`)
}

export default defineConfig({
  testDir: './e2e',
  // CI splits the suite across jobs by file (ci.yml): the job that runs
  // "everything else" sets E2E_SKIP_FILES to the files other jobs own, so a
  // new spec file lands in it by default and is never silently dropped.
  testIgnore: skipFiles(),
  testMatch: [
    'admin.setup.js',
    'admin.spec.js',
    'admin-closet.spec.js',
    'admin-site.spec.js',
    'admin-data.spec.js',
    'admin-submissions.spec.js',
  ],
  forbidOnly: !!process.env.CI,
  // E2E_WORKERS sets the worker count (CI sets it on the 4-vCPU runner);
  // unset keeps Playwright's default (half the cores).
  workers: process.env.E2E_WORKERS
    ? Number(process.env.E2E_WORKERS)
    : undefined,
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: 'playwright-report-admin' }],
  ],
  // The suite has no retries, so keep a trace for every failed test (#800):
  // CI uploads the report, traces included, only when a shard fails.
  use: { baseURL: `http://localhost:${PORT}`, trace: 'retain-on-failure' },
  projects: [
    { name: 'setup', testMatch: 'admin.setup.js' },
    {
      name: 'desktop',
      testMatch: [
        'admin.spec.js',
        'admin-closet.spec.js',
        'admin-site.spec.js',
        'admin-data.spec.js',
        'admin-submissions.spec.js',
      ],
      dependencies: ['setup'],
      use: { ...devices['Desktop Chrome'], storageState: AUTH_FILE },
    },
    {
      name: 'phone',
      testMatch: 'admin.spec.js',
      dependencies: ['setup'],
      use: { ...devices['Pixel 5'], storageState: AUTH_FILE },
    },
  ],
  webServer: [
    {
      command: `${e2eBackendBin()}/uvicorn main:app --port 8000`,
      cwd: '../backend',
      // The same URL the app proxies; also fails clearly on a busy :8000
      // (a dev backend would not have E2E_TEST_LOGIN).
      url: 'http://localhost:8000/api/public/status',
      reuseExistingServer: false,
      env: {
        GOOGLE_CLIENT_ID: 'e2e-client-id',
        GOOGLE_CLIENT_SECRET: 'e2e-client-secret',
        SESSION_SECRET: randomBytes(32).toString('hex'),
        ADMIN_EMAIL: 'admin@example.com',
        FRONTEND_URL: `http://localhost:${PORT}`,
        DATABASE_URL: E2E_DB_URL,
        DATABASE_URL_DIRECT: E2E_DB_URL,
        E2E_TEST_LOGIN: '1',
      },
    },
    {
      command: `npm run preview -- --port ${PORT} --strictPort`,
      url: `http://localhost:${PORT}`,
      reuseExistingServer: false,
    },
  ],
})
