/**
 * Birim Yöneticisi E2E Test — official.spec.ts
 * Birim Yöneticisi (OFFICIAL) kendi biriminin puantajını görür ama kayıt
 * giremez. Gerçek sunucu ve demo seed ile çalışır (mock yok): hem arayüzün
 * hücreleri kapattığı hem de API'nin isteği reddettiği doğrulanır.
 */
import { test, expect } from '../fixtures/coverage';
import { LoginPage } from '../pages/LoginPage';
import { DashboardPage } from '../pages/DashboardPage';
import { TimesheetPage } from '../pages/TimesheetPage';
import { OFFICIAL_USER, URLS } from '../fixtures/test-data';

const API_URL = process.env.VITE_API_URL ?? 'http://localhost:3000/api';
const READ_ONLY_MESSAGE = 'Hesabınız puantaj görüntüleme yetkisine sahiptir; kayıt girişi yapılamaz.';

test.describe('Birim Yöneticisi (yalnızca görüntüleme)', () => {
  test.use({ storageState: { cookies: [], origins: [] } });

  test.beforeEach(async ({ page }) => {
    const loginPage = new LoginPage(page);
    await loginPage.goto();
    await loginPage.login(OFFICIAL_USER.username, OFFICIAL_USER.password);
    await new DashboardPage(page).waitForLoad();
  });

  test('puantajı görür, uyarı bandı çıkmaz, hücre tıklanınca kayıt butonu çıkmaz', async ({ page }) => {
    const timesheetPage = new TimesheetPage(page);
    await timesheetPage.waitForTable();

    await expect(page.getByText(READ_ONLY_MESSAGE)).toHaveCount(0);
    await expect(timesheetPage.lockCheckbox).toHaveCount(0);
    await expect(timesheetPage.tableRows.first()).toBeVisible();

    // Hücreler kırmızı kilit görünümü almaz; salt okunur işaretlidir
    const cell = page.locator('.ts-day-cell--readonly').first();
    await expect(cell).toHaveAttribute('aria-disabled', 'true');
    const before = await cell.textContent();

    // Playwright aria-disabled öğeye tıklamayı reddeder; kullanıcı ise tıklayabilir.
    // force ile gerçek tıklama gönderilir, etkisiz kaldığı aşağıda doğrulanır.
    await cell.click({ force: true });
    await cell.click({ button: 'right', force: true });

    await expect(page.locator('.marker-tooltip')).toHaveCount(0);
    await expect(cell).toHaveText(before ?? '');
    await expect(timesheetPage.saveButton).toHaveCount(0);
  });

  test('arayüz atlansa bile API kaydı reddeder → 403', async ({ page }) => {
    // page.request tarayıcının oturum çerezlerini kullanır; API istemcinin
    // kullandığı adrestedir (httpClient: VITE_API_URL ?? localhost:3000/api)
    const res = await page.request.post(`${API_URL}/timesheets`, { data: { periodId: 'yok', timesheets: [] } });

    expect(res.status()).toBe(403);
    expect((await res.json()).message).toBe(READ_ONLY_MESSAGE);
  });

  test('yönetim sayfalarına erişemez', async ({ page }) => {
    for (const url of [URLS.users, URLS.employees, URLS.locations]) {
      await page.goto(url);
      await expect(page).toHaveURL('/', { timeout: 5_000 });
    }
  });
});
