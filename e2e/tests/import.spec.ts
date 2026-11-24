import { test, expect } from '../fixtures/coverage';
import { EmployeesPage } from '../pages/EmployeesPage';
import path from 'path';
import { readFileSync } from 'fs';

test.describe('Çalışan İçe Aktarma (Import)', () => {
  let employeesPage: EmployeesPage;

  test.beforeEach(async ({ page }) => {
    employeesPage = new EmployeesPage(page);
    await employeesPage.goto();
  });

  test('Excel dosyası ile toplu çalışan içe aktarılabilmeli', async ({ page }) => {
    // Yeni Çalışan Ekle butonuna tıkla
    await page.locator('button', { hasText: '+ Yeni Çalışan Ekle' }).click();

    // Modal açıldığında "Toplu Giriş" sekmesine tıkla
    await page.locator('button', { hasText: 'Toplu Giriş' }).click();

    // Modalın "Toplu Giriş" sekmesinin açıldığını doğrula
    await expect(page.locator('h3', { hasText: 'Excel Dosyası Yükle' })).toBeVisible();

    // Dosya seçimi yap
    const fileInput = page.locator('input[type="file"]');
    const filePath = path.join(__dirname, '..', 'test_import.xlsx');
    await fileInput.setInputFiles(filePath);

    // İşlemi Başlat butonuna tıkla
    await page.locator('button', { hasText: 'İşlemi Başlat' }).click();

    // Başarı mesajını bekle (overlay içindeki ReportModal)
    await expect(page.locator('h2', { hasText: 'İçe Aktarma Tamamlandı' })).toBeVisible({ timeout: 10000 });

    // Modalı kapatmak için Vazgeç'e tıkla
    await page.locator('button', { hasText: 'Vazgeç' }).click();
    await expect(page.locator('.modal-overlay')).not.toBeVisible();
  });

  test('Excel dosyası sürükle-bırak ile içe aktarılabilmeli', async ({ page }) => {
    await page.locator('button', { hasText: '+ Yeni Çalışan Ekle' }).click();
    await page.locator('button', { hasText: 'Toplu Giriş' }).click();
    await expect(page.locator('h3', { hasText: 'Excel Dosyası Yükle' })).toBeVisible();

    /* İşletim sisteminden gerçek sürükleme otomasyonla yapılamaz; tarayıcının kendi
       DataTransfer nesnesiyle aynı bırakma olayları üretilir. */
    const bytes = [...readFileSync(path.join(__dirname, '..', 'test_import.xlsx'))];
    const dataTransfer = await page.evaluateHandle((content) => {
      const transfer = new DataTransfer();
      transfer.items.add(new File([new Uint8Array(content)], 'test_import.xlsx'));
      return transfer;
    }, bytes);

    const uploadBox = page.locator('.upload-box');
    await uploadBox.dispatchEvent('dragenter', { dataTransfer });
    await uploadBox.dispatchEvent('dragover', { dataTransfer });
    await expect(uploadBox).toHaveClass(/upload-box--dragging/);

    await uploadBox.dispatchEvent('drop', { dataTransfer });
    await expect(uploadBox).not.toHaveClass(/upload-box--dragging/);
    await expect(page.getByText('test_import.xlsx')).toBeVisible();

    await page.locator('button', { hasText: 'İşlemi Başlat' }).click();
    await expect(page.locator('h2', { hasText: 'İçe Aktarma Tamamlandı' })).toBeVisible({ timeout: 10000 });
  });
});
