/* ============================================
   PUANTAJ (TIMESHEET) ŞEMALARI
   Puantaj kayıtlarının toplu kaydedilmesi
   ============================================ */
import { z } from 'zod';

import { MARKER_LIST } from '../constants/markers';
import type { MarkerCode } from '../constants/markers';

const markerCodeTuple = MARKER_LIST.map(m => m.code) as [MarkerCode, ...MarkerCode[]];

export const timesheetDaySchema = z.object({
    day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Tarih YYYY-MM-DD formatında olmalıdır'),
    markerCode: z.enum(markerCodeTuple, { message: 'Geçersiz işaretçi kodu' }).nullable(),
    note: z.string().nullable().optional(),
});

export const timesheetRowSchema = z.object({
    employeeId: z.string().min(1, 'Çalışan ID gereklidir'),
    // Bir ayda en fazla 31 gün olabilir
    days: z.array(timesheetDaySchema).max(31, 'Bir ayda en fazla 31 gün olabilir'),
}).superRefine((row, ctx) => {
    /* Aynı gün iki kez gelirse hangisinin geçerli olduğu belirsizleşir; fark
       (diff) ve haftalık sınır hesabı yanlış sonuç verir. */
    const seen = new Set<string>();
    for (const { day } of row.days) {
        if (seen.has(day)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: `Aynı gün birden fazla kez gönderildi: ${day}`, path: ['days'] });
            return;
        }
        seen.add(day);
    }
});

export const timesheetSaveSchema = z.object({
    periodId: z.string().min(1, 'Dönem ID gereklidir'),
    // Sınırsız dizi — tek istekte 100k satır tek transaction'a giriyordu
    timesheets: z.array(timesheetRowSchema).min(1, 'En az bir puantaj verisi gereklidir').max(200, 'Tek seferde en fazla 200 çalışan kaydedilebilir'),
}).superRefine((body, ctx) => {
    // Aynı çalışan iki satırda gelirse ikinci satır birincinin değişikliklerini görmeden işlenir
    const seen = new Set<string>();
    for (const { employeeId } of body.timesheets) {
        if (seen.has(employeeId)) {
            ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Aynı çalışan birden fazla kez gönderildi', path: ['timesheets'] });
            return;
        }
        seen.add(employeeId);
    }
});

export type TimesheetSaveType = z.infer<typeof timesheetSaveSchema>;
