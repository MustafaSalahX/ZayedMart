import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { getCairoDateKey, normalizeRequestedQty } from '@zayed-mart/shared';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getClientIp } from '../common/crypto.util';
import { AuthContext, CurrentAuth, RequirePermission } from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

const DATE_KEY_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_TASK_STATUSES = new Set(['pending', 'in_progress', 'done']);
const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const VALID_LOG_TYPES = new Set(['expiry', 'waste', 'hygiene', 'temp']);
const VALID_LOG_STATUSES = new Set(['ok', 'warning', 'critical']);

function resolveDateKey(raw?: unknown): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  return DATE_KEY_REGEX.test(clean) ? clean : getCairoDateKey();
}

function resolveBranchId(raw?: unknown): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  return clean || 'main';
}

function parseNonNegativeNumber(raw: unknown, fallback: number): number {
  if (raw === undefined || raw === null || raw === '') return fallback;
  const num = Number(raw);
  if (!Number.isFinite(num) || num < 0) return fallback;
  return Math.round(num * 100) / 100;
}

@Controller('api/chef')
export class ChefController {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  @Get('overview')
  @RequirePermission('chef:read')
  async getOverview(
    @Query('date') date: string | undefined,
    @Query('branchId') branchId: string | undefined,
    @Query('branch_id') branchIdSnake: string | undefined,
    @Res() res: Response
  ) {
    try {
      const dateKey = resolveDateKey(date);
      const cleanBranch = resolveBranchId(branchId || branchIdSnake);
      const isAllBranches = cleanBranch === 'all';

      const [prepTasks, kitchenLogs] = await Promise.all([
        isAllBranches
          ? this.db.queryAll<any>(
              `SELECT * FROM chef_prep_tasks
               WHERE (date_key = ? OR (source_ticket_id != '' AND status != 'done'))
               ORDER BY
                 CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                 created_at DESC`,
              [dateKey]
            )
          : this.db.queryAll<any>(
              `SELECT * FROM chef_prep_tasks
               WHERE branch_id = ? AND (date_key = ? OR (source_ticket_id != '' AND status != 'done'))
               ORDER BY
                 CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
                 created_at DESC`,
              [cleanBranch, dateKey]
            ),
        isAllBranches
          ? this.db.queryAll<any>(
              `SELECT * FROM chef_kitchen_logs
               WHERE date_key = ?
               ORDER BY created_at DESC`,
              [dateKey]
            )
          : this.db.queryAll<any>(
              `SELECT * FROM chef_kitchen_logs
               WHERE branch_id = ? AND date_key = ?
               ORDER BY created_at DESC`,
              [cleanBranch, dateKey]
            ),
      ]);

      const customOrders = prepTasks.filter((t) => Boolean(t.source_ticket_id));
      const totalTasks = prepTasks.length;
      const doneTasks = prepTasks.filter((t) => t.status === 'done').length;
      const inProgressTasks = prepTasks.filter((t) => t.status === 'in_progress').length;
      const pendingTasks = prepTasks.filter((t) => t.status === 'pending').length;
      const completionPct = totalTasks > 0 ? Math.round((doneTasks / totalTasks) * 100) : 0;
      const wasteLogsToday = kitchenLogs.filter((l) => l.log_type === 'waste').length;
      const expiryAlertsToday = kitchenLogs.filter((l) => l.log_type === 'expiry').length;
      const openCustomOrders = customOrders.filter((t) => t.status !== 'done').length;

      return res.json({
        ok: true,
        dateKey,
        prepTasks,
        kitchenLogs,
        customOrders,
        stats: {
          totalTasks,
          doneTasks,
          inProgressTasks,
          pendingTasks,
          completionPct,
          wasteLogsToday,
          expiryAlertsToday,
          openCustomOrders,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحميل بيانات المطبخ' });
    }
  }

  @Post('prep-tasks')
  @RequirePermission('chef:write')
  async createPrepTask(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const cleanName = String(body?.item_name || '').trim().slice(0, 160);
      if (!cleanName) {
        return res.status(400).json({ ok: false, error: 'يرجى إدخال اسم الصنف المطلوب تحضيره' });
      }

      const cleanBranch = resolveBranchId(body?.branch_id);
      const dateKey = resolveDateKey(body?.date_key);
      const station = String(body?.station || 'general').trim().slice(0, 60) || 'general';
      const targetQty = parseNonNegativeNumber(body?.target_qty, 1);
      const doneQty = parseNonNegativeNumber(body?.done_qty, 0);
      const unit = String(body?.unit ?? 'كجم').trim().slice(0, 40) || 'كجم';
      const rawPriority = String(body?.priority || 'normal').trim();
      const priority = VALID_PRIORITIES.has(rawPriority) ? rawPriority : 'normal';
      const rawStatus = String(body?.status || '').trim();
      let status = VALID_TASK_STATUSES.has(rawStatus) ? rawStatus : 'pending';
      if (!VALID_TASK_STATUSES.has(rawStatus)) {
        if (targetQty > 0 && doneQty >= targetQty) status = 'done';
        else if (doneQty > 0) status = 'in_progress';
      }

      const sourceTicketId = String(body?.source_ticket_id || '').trim();
      const dueTime = String(body?.due_time || '').trim().slice(0, 20);
      const assignedToName = String(body?.assigned_to_name || '').trim().slice(0, 120);
      const notes = String(body?.notes || '').trim().slice(0, 500);
      const nowIso = new Date().toISOString();
      const id = crypto.randomUUID();
      const creatorName = auth.user.display_name || auth.actorLabel;

      await this.db.execute(
        `INSERT INTO chef_prep_tasks (
          id, branch_id, date_key, station, item_name, target_qty, done_qty, unit,
          priority, status, source_ticket_id, due_time, assigned_to_name, notes,
          created_by_user_id, created_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          cleanBranch,
          dateKey,
          station,
          cleanName,
          targetQty,
          doneQty,
          unit,
          priority,
          status,
          sourceTicketId,
          dueTime,
          assignedToName,
          notes,
          auth.user.id,
          creatorName,
          nowIso,
          nowIso,
        ]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إضافة مهمة تحضير مطبخ',
        details: `"${cleanName}" (${targetQty} ${unit}) — المحطة: ${station}`,
        ip: getClientIp(req),
      });

      const task = await this.db.queryOne('SELECT * FROM chef_prep_tasks WHERE id = ?', [id]);
      await this.realtime.broadcastStoreUpdate('chef');
      return res.status(201).json({ ok: true, task });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر إضافة مهمة التحضير' });
    }
  }

  @Patch('prep-tasks/:id')
  @RequirePermission('chef:write')
  async updatePrepTask(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM chef_prep_tasks WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'مهمة التحضير غير موجودة' });
      }

      const nextTargetQty =
        body?.target_qty !== undefined
          ? parseNonNegativeNumber(body.target_qty, Number(existing.target_qty ?? 1))
          : Number(existing.target_qty ?? 1);
      const nextDoneQty =
        body?.done_qty !== undefined
          ? parseNonNegativeNumber(body.done_qty, Number(existing.done_qty ?? 0))
          : Number(existing.done_qty ?? 0);

      const rawStatus = body?.status !== undefined ? String(body.status).trim() : '';
      const hasExplicitStatus = VALID_TASK_STATUSES.has(rawStatus);
      let nextStatus = hasExplicitStatus ? rawStatus : String(existing.status || 'pending');

      if (!hasExplicitStatus) {
        if (nextTargetQty > 0 && nextDoneQty >= nextTargetQty) {
          nextStatus = 'done';
        } else if (nextDoneQty > 0 && nextStatus === 'pending') {
          nextStatus = 'in_progress';
        }
      }

      const rawPriority = body?.priority !== undefined ? String(body.priority).trim() : '';
      const nextPriority = VALID_PRIORITIES.has(rawPriority)
        ? rawPriority
        : String(existing.priority || 'normal');

      const nextStation =
        body?.station !== undefined
          ? String(body.station || '').trim().slice(0, 60) || existing.station
          : existing.station;
      const nextAssigned =
        body?.assigned_to_name !== undefined
          ? String(body.assigned_to_name || '').trim().slice(0, 120)
          : existing.assigned_to_name;
      const nextDueTime =
        body?.due_time !== undefined
          ? String(body.due_time || '').trim().slice(0, 20)
          : existing.due_time;
      const nextNotes =
        body?.notes !== undefined
          ? String(body.notes || '').trim().slice(0, 500)
          : existing.notes;
      const nextItemName =
        body?.item_name !== undefined && String(body.item_name).trim()
          ? String(body.item_name).trim().slice(0, 160)
          : existing.item_name;
      const nextUnit =
        body?.unit !== undefined && String(body.unit).trim()
          ? String(body.unit).trim().slice(0, 40)
          : existing.unit;

      const nowIso = new Date().toISOString();

      await this.db.execute(
        `UPDATE chef_prep_tasks
         SET item_name = ?,
             station = ?,
             target_qty = ?,
             done_qty = ?,
             unit = ?,
             priority = ?,
             status = ?,
             due_time = ?,
             assigned_to_name = ?,
             notes = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          nextItemName,
          nextStation,
          nextTargetQty,
          nextDoneQty,
          nextUnit,
          nextPriority,
          nextStatus,
          nextDueTime,
          nextAssigned,
          nextNotes,
          nowIso,
          existing.id,
        ]
      );

      let linkedTicketUpdated = false;
      if (existing.source_ticket_id && nextStatus === 'done') {
        const ticket = await this.db.queryOne<any>(
          'SELECT id, resolution_note FROM customer_service_tickets WHERE id = ?',
          [existing.source_ticket_id]
        );
        if (ticket) {
          const prevNote = String(ticket.resolution_note || '').trim();
          if (!prevNote.includes('[جاهز من المطبخ]')) {
            const nextResolutionNote = prevNote
              ? `${prevNote} [جاهز من المطبخ]`
              : '[جاهز من المطبخ]';
            await this.db.execute(
              'UPDATE customer_service_tickets SET resolution_note = ?, updated_at = ? WHERE id = ?',
              [nextResolutionNote, nowIso, ticket.id]
            );
            linkedTicketUpdated = true;
          }
        }
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تحديث مهمة تحضير مطبخ',
        details: `"${nextItemName}" — الحالة: ${nextStatus} (${nextDoneQty}/${nextTargetQty} ${nextUnit})`,
        ip: getClientIp(req),
      });

      const task = await this.db.queryOne('SELECT * FROM chef_prep_tasks WHERE id = ?', [
        existing.id,
      ]);
      await this.realtime.broadcastStoreUpdate('chef');
      if (linkedTicketUpdated || (existing.source_ticket_id && nextStatus === 'done')) {
        await this.realtime.broadcastStoreUpdate('customer_service');
      }
      return res.json({ ok: true, task });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحديث مهمة التحضير' });
    }
  }

  @Delete('prep-tasks/:id')
  @RequirePermission('chef:write')
  async deletePrepTask(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM chef_prep_tasks WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'مهمة التحضير غير موجودة' });
      }

      await this.db.execute('DELETE FROM chef_prep_tasks WHERE id = ?', [existing.id]);

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'حذف مهمة تحضير مطبخ',
        details: `حذف "${existing.item_name}"`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('chef');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر حذف مهمة التحضير' });
    }
  }

  @Post('kitchen-logs')
  @RequirePermission('chef:write')
  async createKitchenLog(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const logType = String(body?.log_type || '').trim();
      if (!VALID_LOG_TYPES.has(logType)) {
        return res.status(400).json({
          ok: false,
          error: 'نوع السجل غير صالح (المسموح: expiry | waste | hygiene | temp)',
        });
      }

      const title = String(body?.title || '').trim().slice(0, 180);
      if (!title) {
        return res.status(400).json({ ok: false, error: 'يرجى إدخال عنوان السجل' });
      }

      const cleanBranch = resolveBranchId(body?.branch_id);
      const dateKey = resolveDateKey(body?.date_key);
      const itemName = String(body?.item_name || '').trim().slice(0, 160);
      const quantity = parseNonNegativeNumber(body?.quantity, 0);
      const unit = String(body?.unit || '').trim().slice(0, 40);
      const temperatureC =
        body?.temperature_c !== undefined && body?.temperature_c !== null
          ? String(body.temperature_c).trim().slice(0, 20)
          : '';
      const expiryDate = String(body?.expiry_date || '').trim().slice(0, 30);
      const rawStatus = String(body?.status || 'ok').trim();
      const status = VALID_LOG_STATUSES.has(rawStatus) ? rawStatus : 'ok';
      const notes = String(body?.notes || '').trim().slice(0, 500);
      const nowIso = new Date().toISOString();
      const id = crypto.randomUUID();
      const recorderName = auth.user.display_name || auth.actorLabel;

      await this.db.execute(
        `INSERT INTO chef_kitchen_logs (
          id, branch_id, date_key, log_type, title, item_name, quantity, unit,
          temperature_c, expiry_date, status, notes, recorded_by_user_id,
          recorded_by_name, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          id,
          cleanBranch,
          dateKey,
          logType,
          title,
          itemName,
          quantity,
          unit,
          temperatureC,
          expiryDate,
          status,
          notes,
          auth.user.id,
          recorderName,
          nowIso,
        ]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: `تسجيل سجل مطبخ (${logType})`,
        details: `${title}${itemName ? ` — ${itemName}` : ''}`,
        ip: getClientIp(req),
      });

      const log = await this.db.queryOne('SELECT * FROM chef_kitchen_logs WHERE id = ?', [id]);
      await this.realtime.broadcastStoreUpdate('chef');
      return res.status(201).json({ ok: true, log });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر حفظ سجل المطبخ' });
    }
  }

  @Delete('kitchen-logs/:id')
  @RequirePermission('chef:write')
  async deleteKitchenLog(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM chef_kitchen_logs WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'السجل غير موجود' });
      }

      await this.db.execute('DELETE FROM chef_kitchen_logs WHERE id = ?', [existing.id]);

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'حذف سجل مطبخ',
        details: `حذف "${existing.title}" (${existing.log_type})`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('chef');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر حذف سجل المطبخ' });
    }
  }

  @Post('request-ingredient')
  @RequirePermission('chef:write')
  async requestIngredient(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const cleanName = String(body?.item_name || '').trim().slice(0, 160);
      if (!cleanName) {
        return res.status(400).json({ ok: false, error: 'يرجى إدخال اسم الخامة المطلوبة' });
      }

      const qtyCheck = normalizeRequestedQty(body?.qty_needed ?? body?.requested_qty ?? null);
      if (qtyCheck.ok === false) {
        return res.status(400).json({ ok: false, error: qtyCheck.error });
      }

      const cleanUnit = String(body?.unit || '').trim().slice(0, 40);
      const cleanNotes = String(body?.notes || '').trim().slice(0, 400);
      const category = 'خامات المطبخ';
      const urgency = body?.urgent ? 'out_of_stock' : 'low_stock';
      const now = new Date();
      const isoNow = now.toISOString();
      const dateKey = getCairoDateKey(now);
      const id = crypto.randomUUID();

      const catalogProductId = await this.db.ensureCatalogProduct({
        name: cleanName,
        category,
        unit: cleanUnit,
      });

      await this.db.execute(
        `INSERT INTO shortages (
          id, product_id, item_name, category, requested_qty, unit, urgency, status, is_suggestion,
          supplier_id, supplier_name, notes, recorded_by, recorded_by_role, updated_by,
          resolved_by, resolved_at, timestamp, updated_at, date_key, synced
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', 0, '', '', ?, ?, ?, '', '', '', ?, ?, ?, 1)`,
        [
          id,
          catalogProductId,
          cleanName,
          category,
          qtyCheck.value,
          cleanUnit,
          urgency,
          cleanNotes,
          auth.actorLabel,
          auth.user.role,
          isoNow,
          isoNow,
          dateKey,
        ]
      );

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'طلب خامة مطبخ للنواقص',
        details: `"${cleanName}" (${category})${qtyCheck.value !== null ? ` — الكمية: ${qtyCheck.value} ${cleanUnit}` : ''}`,
        ip: getClientIp(req),
      });

      const shortage = await this.db.queryOne('SELECT * FROM shortages WHERE id = ?', [id]);
      await this.realtime.broadcastStoreUpdate('shortages');
      await this.realtime.broadcastStoreUpdate('chef');
      return res.status(201).json({ ok: true, shortage });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر إرسال طلب الخامة' });
    }
  }
}

@Module({
  controllers: [ChefController],
})
export class ChefModule {}
