import { defineConfig, devices } from '@playwright/test'

// Two servers: the Vite dev server for the UI (with the API pointed at the
// e2e instance) and the FastAPI backend running against accessguard_e2e.
const UI_PORT = 4173
const API_PORT = 8001

export default defineConfig({
  testDir: './e2e',
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://127.0.0.1:${UI_PORT}`,
    trace: 'on-first-retry',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: [
    {
      command:
        `VITE_API_BASE_URL=http://127.0.0.1:${API_PORT}/api/v1 ` +
        `npx vite --bypass-lock --host 127.0.0.1 --port ${UI_PORT} --strictPort`,
      url: `http://127.0.0.1:${UI_PORT}`,
      reuseExistingServer: true,
      timeout: 30_000,
    },
    {
      command: 'bash backend/scripts/e2e_api.sh',
      url: `http://127.0.0.1:${API_PORT}/health`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
})
