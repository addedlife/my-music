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

  test('Listener can toggle Show MusicMan’s Ratings via Yes/No popup, see blue stars & heart, and filter by blue or yellow stars', async ({ page }) => {
    await page.goto('/?demo=1&role=listener');
    await page.waitForSelector('[data-testid="view-library"]');
    // On by default for listener + Highest Rated (combined) by default; no separate MusicMan’s Rating in Sort menu until Split is enabled in Settings
    const pill = page.locator('[data-testid="pill-mm-ratings"]');
    await expect(pill).toBeVisible();
    await expect(pill).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('[data-testid="sort-label"]')).toHaveText('Highest Rated');
    await page.locator('[data-testid="sort-btn"]').click();
    await expect(page.locator('[data-testid="sort-mmRating"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    // Overlaid blue stars appear directly on regular star controls (no extra pill badge per row)
    await expect(page.locator('.stars.has-mm').first()).toBeVisible();
    await expect(page.locator('.star.mm .mm-star-bg svg path').first()).toBeVisible();
    await expect(page.locator('[data-testid="mm-row-ratings"]')).toHaveCount(0);

    // Enable Split ratings in Settings -> MusicMan’s Rating appears in Sort menu
    await page.locator('[data-tab="offline"]').first().click();
    await expect(page.locator('[data-testid="toggle-split-mm-ratings"]')).toBeVisible();
    await page.locator('[data-testid="toggle-split-mm-ratings"]').check();
    await page.locator('[data-tab="library"]').first().click();
    await page.locator('[data-testid="sort-btn"]').click();
    await expect(page.locator('[data-testid="sort-mmRating"]')).toBeVisible();
    await page.keyboard.press('Escape');

    // Toggle Show MusicMan’s Ratings off -> blue stars gone & MusicMan’s Rating hidden from Sort menu
    await pill.click();
    await expect(page.locator('.stars.has-mm')).toHaveCount(0);
    await page.locator('[data-testid="sort-btn"]').click();
    await expect(page.locator('[data-testid="sort-mmRating"]')).toHaveCount(0);
    await page.keyboard.press('Escape');
    await pill.click();
    await expect(page.getByText('Show MusicMan’s ratings with blue stars and heart?')).toBeVisible();
    await page.getByRole('button', { name: 'Yes' }).click();
    await expect(page.locator('.stars.has-mm').first()).toBeVisible();

    // Spacious Filters popover shows quick filter chips + both yellow and blue star rating filters
    await page.locator('[data-testid="filters-btn"]').click();
    await expect(page.locator('[data-testid="filter-chip-mm-rated"]')).toBeVisible();
    await expect(page.locator('[data-testid="filter-chip-mm-liked"]')).toBeVisible();
    await expect(page.locator('[data-testid="filter-rating"]')).toBeVisible();
    await expect(page.locator('[data-testid="filter-mm-rating"]')).toBeVisible();
    await expect(page.locator('[data-testid="filter-mm-liked"]')).toBeVisible();

    // Filter by MusicMan 5 blue stars
    await page.locator('[data-testid="filter-mm-rating"]').selectOption('5');
    await page.locator('[data-testid="filters-done"]').click();
    await expect(page.locator('[data-testid="track-row"]').first()).toBeVisible();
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
