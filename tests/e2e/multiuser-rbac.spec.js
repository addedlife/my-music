import { test, expect } from '@playwright/test';

test.describe('Multi-user auth gates, RBAC, and Admin page', () => {
  test('Sign-in gate shows Google, Apple, and Email sign-in options', async ({ page }) => {
    await page.goto('/?demo=1&role=signin');
    await expect(page.getByTestId('auth-signin')).toBeVisible();
    await expect(page.getByTestId('signin-google')).toBeVisible();
    await expect(page.getByTestId('signin-apple')).toBeVisible();
    await expect(page.getByTestId('signin-email-form')).toBeVisible();
  });

  test('Pending and Revoked accounts are blocked from library access', async ({ page }) => {
    await page.goto('/?demo=1&role=pending');
    await expect(page.getByTestId('auth-pending')).toBeVisible();
    await expect(page.getByTestId('track-row')).toHaveCount(0);

    await page.goto('/?demo=1&role=revoked');
    await expect(page.getByTestId('auth-revoked')).toBeVisible();
    await expect(page.getByTestId('track-row')).toHaveCount(0);
  });

  test('Listener can browse and rate library, but cannot see Admin, Upmaster, Suno Exporter, Edit, or Delete', async ({ page }) => {
    await page.goto('/?demo=1&role=listener');
    await page.waitForSelector('[data-testid="track-row"]');

    // No Admin tab, no Upmaster buttons in track rows
    await expect(page.getByTestId('tab-admin')).toHaveCount(0);
    await expect(page.getByTestId('row-upmaster')).toHaveCount(0);

    // Listener can rate & heart a song
    const firstRow = page.getByTestId('track-row').first();
    await firstRow.getByTestId('row-heart').click();
    await expect(firstRow.getByTestId('row-heart')).toHaveAttribute('aria-pressed', 'true');

    // Track menu hides Upmaster, Edit, Delete, Show in Drive, Open in Suno
    await firstRow.getByTestId('row-more').click();
    await expect(page.getByTestId('track-menu')).toBeVisible();
    await expect(page.getByTestId('menu-upmaster')).toHaveCount(0);
    await expect(page.getByTestId('menu-edit')).toHaveCount(0);
    await expect(page.getByTestId('menu-delete')).toHaveCount(0);
    await expect(page.getByTestId('menu-show-drive')).toHaveCount(0);
    await expect(page.getByTestId('menu-open-suno')).toHaveCount(0);

    // Settings hides Suno Exporter, Google Drive setup, and MusicManager AI webhook, shows Account card
    await page.getByTestId('tab-offline').click();
    await expect(page.getByTestId('account-panel')).toBeVisible();
    await expect(page.getByTestId('suno-exporter')).toHaveCount(0);
    await expect(page.getByTestId('mm-ai-panel')).toHaveCount(0);
    await expect(page.getByTestId('open-setup')).toHaveCount(0);
    await expect(page.getByTestId('sync-new')).toHaveCount(0);
  });

  test('Admin sees Admin tab, can approve pending user and invite new listener, and retains Upmaster + Suno Exporter', async ({ page }) => {
    await page.goto('/?demo=1&role=admin');
    await page.waitForSelector('[data-testid="track-row"]');

    // Admin retains Upmaster button and Admin tab
    await expect(page.getByTestId('row-upmaster').first()).toBeVisible();
    await expect(page.getByTestId('tab-admin')).toBeVisible();

    // Open Admin tab
    await page.getByTestId('tab-admin').click();
    await expect(page.getByTestId('admin-pending-section')).toBeVisible();
    await expect(page.getByTestId('admin-invite-section')).toBeVisible();

    // Approve pending user
    await page.getByTestId('approve-listener-demo-pending-1').click();
    await expect(page.getByTestId('admin-pending-section')).toHaveCount(0);

    // Invite a new listener
    await page.getByTestId('invite-email-input').fill('yossi@example.com');
    await page.getByTestId('invite-submit').click();
    await expect(page.getByTestId('invite-row-yossi@example.com')).toBeVisible();

    // Settings still shows Suno Exporter for admin
    await page.getByTestId('tab-offline').click();
    await expect(page.getByTestId('suno-exporter')).toBeVisible();
  });
});
