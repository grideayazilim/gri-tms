/* ========================================================================
   TIMESHEET EDITOR MIDDLEWARE
   Puantaja yazma yetkisi olmayan rolleri (Birim Yöneticisi) kayıt uçlarından
   geri çevirir. Arayüz bu rol için hücreleri zaten kapatır; kapı burada
   olmalı ki istek doğrudan API'ye gönderildiğinde de veri değişmesin.
   ======================================================================== */
import type { Request, Response, NextFunction } from 'express';

import { canEditTimesheet } from '@timesheet/shared';
import { forbidden } from '../utils/AppError.js';

export function timesheetEditorMiddleware(req: Request, _res: Response, next: NextFunction): void {
  if (!req.user) {
    throw forbidden('Bu işlem için giriş yapmanız gerekli.');
  }

  if (!canEditTimesheet(req.user.role)) {
    throw forbidden('Hesabınız puantaj görüntüleme yetkisine sahiptir; kayıt girişi yapılamaz.');
  }

  next();
}
