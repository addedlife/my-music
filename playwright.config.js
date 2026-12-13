import { defineConfig } from '@playwright/test';
const PORT = process.env.PW_PORT || 4173; // set PW_PORT to run alongside another preview server
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 45000,
  expect: { timeout: 7000 },
  fullyParallel: false,
  workers: 2,
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:' + PORT + '/',
    channel: 'chrome',
    acceptDownloads: true,
    launchOptions: { args: ['--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: {
    command: 'npx vite preview --port ' + PORT + ' --strictPort --host 127.0.0.1 --bypass-lock',
    url: 'http://127.0.0.1:' + PORT + '/',
    reuseExistingServer: false,
    timeout: 60000,
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 800 } } },
    { name: 'ipad', use: { viewport: { width: 768, height: 1024 }, hasTouch: true, deviceScaleFactor: 2 } },
    { name: 'phone', grep: /@phone/, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 3 } },
  ],
});
