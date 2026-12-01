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
import { getCairoDateKey } from '@zayed-mart/shared';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import { getClientIp } from '../common/crypto.util';
import { AuthContext, CurrentAuth, RequirePermission } from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

const VALID_TICKET_STATUSES = new Set(['open', 'in_progress', 'resolved', 'closed']);
const VALID_PRIORITIES = new Set(['low', 'normal', 'high', 'urgent']);
const VALID_ROUTE_TARGETS = new Set(['chef', 'shortages']);

function resolveBranchId(raw?: unknown): string {
  const clean = typeof raw === 'string' ? raw.trim() : '';
  return clean || 'main';
}

function isResolvedToday(ticket: any, todayCairo: string): boolean {
  if (ticket.status !== 'resolved' && ticket.status !== 'closed') return false;
  if (ticket.resolved_at) {
    const dt = new Date(String(ticket.resolved_at));
    if (!Number.isNaN(dt.getTime())) {
      return getCairoDateKey(dt) === todayCairo;
    }
  }
  return ticket.date_key === todayCairo;
}

@Controller('api/customer-service')
export class CustomerServiceController {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  private async routeTicketToDepartment(params: {
    routeTo: 'chef' | 'shortages';
    ticket: {
      id: string;
      ticket_no: string;
      branch_id: string;
      date_key: string;
      priority: string;
      customer_name: string;
      customer_phone: string;
      invoice_ref: string;
      department_target: string;
      summary: string;
      details: string;
    };
    auth: AuthContext;
    nowIso: string;
  }): Promise<string> {
    const { routeTo, ticket, auth, nowIso } = params;
    const contextNote = [
      ticket.details,
      ticket.customer_name ? `العميل: ${ticket.customer_name}` : '',
      ticket.customer_phone ? `هاتف: ${ticket.customer_phone}` : '',
      ticket.invoice_ref ? `فاتورة: ${ticket.invoice_ref}` : '',
      ticket.ticket_no ? `تذكرة: ${ticket.ticket_no}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    if (routeTo === 'chef') {
      const taskId = crypto.randomUUID();
      const creatorName = auth.user.display_name || auth.actorLabel;
      await this.db.execute(
        `INSERT INTO chef_prep_tasks (
          id, branch_id, date_key, station, item_name, target_qty, done_qty, unit,
          priority, status, source_ticket_id, due_time, assigned_to_name, notes,
          created_by_user_id, created_by_name, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, 1, 0, 'طلب', ?, 'pending', ?, '', '', ?, ?, ?, ?, ?)`,
        [
          taskId,
          ticket.branch_id,
          ticket.date_key,
          ticket.department_target || 'general',
          ticket.summary.slice(0, 160),
          ticket.priority,
          ticket.id,
          contextNote.slice(0, 500),
          auth.user.id,
          creatorName,
          nowIso,
          nowIso,
        ]
      );
      await this.db.execute(
        `UPDATE customer_service_tickets
         SET routed_to = 'chef', routed_ref_id = ?, updated_at = ?
         WHERE id = ?`,
        [taskId, nowIso, ticket.id]
      );
      return taskId;
    }

    const shortageId = crypto.randomUUID();
    const category = ticket.department_target || 'طلب عملاء';
    const urgency =
      ticket.priority === 'urgent' || ticket.priority === 'high' ? 'out_of_stock' : 'low_stock';
    const catalogProductId = await this.db.ensureCatalogProduct({
      name: ticket.summary,
      category,
      unit: '',
    });

    await this.db.execute(
      `INSERT INTO shortages (
        id, product_id, item_name, category, requested_qty, unit, urgency, status, is_suggestion,
        supplier_id, supplier_name, notes, recorded_by, recorded_by_role, updated_by,
        resolved_by, resolved_at, timestamp, updated_at, date_key, synced
      ) VALUES (?, ?, ?, ?, NULL, '', ?, 'open', 0, '', '', ?, ?, ?, '', '', '', ?, ?, ?, 1)`,
      [
        shortageId,
        catalogProductId,
        ticket.summary.slice(0, 160),
        category,
        urgency,
        contextNote.slice(0, 400),
        auth.actorLabel,
        auth.user.role,
        nowIso,
        nowIso,
        ticket.date_key,
      ]
    );
    await this.db.execute(
      `UPDATE customer_service_tickets
       SET routed_to = 'shortages', routed_ref_id = ?, updated_at = ?
       WHERE id = ?`,
      [shortageId, nowIso, ticket.id]
    );
    return shortageId;
  }

  @Get('tickets')
  @RequirePermission('cs:read')
  async getTickets(
    @Query('status') status: string | undefined,
    @Query('category') category: string | undefined,
    @Query('branchId') branchId: string | undefined,
    @Query('branch_id') branchIdSnake: string | undefined,
    @Res() res: Response
  ) {
    try {
      const cleanBranch = resolveBranchId(branchId || branchIdSnake);
      const cleanStatus = String(status || 'all').trim() || 'all';
      const cleanCategory = String(category || 'all').trim() || 'all';

      const branchTickets =
        cleanBranch === 'all'
          ? await this.db.queryAll<any>(
              'SELECT * FROM customer_service_tickets ORDER BY created_at DESC'
            )
          : await this.db.queryAll<any>(
              'SELECT * FROM customer_service_tickets WHERE branch_id = ? ORDER BY created_at DESC',
              [cleanBranch]
            );

      const todayCairo = getCairoDateKey();
      const openCount = branchTickets.filter((t) => t.status === 'open').length;
      const inProgressCount = branchTickets.filter((t) => t.status === 'in_progress').length;
      const resolvedTodayCount = branchTickets.filter((t) =>
        isResolvedToday(t, todayCairo)
      ).length;
      const urgentCount = branchTickets.filter(
        (t) => t.priority === 'urgent' && t.status !== 'resolved' && t.status !== 'closed'
      ).length;

      const tickets = branchTickets.filter((t) => {
        if (cleanStatus !== 'all' && t.status !== cleanStatus) return false;
        if (cleanCategory !== 'all' && t.category !== cleanCategory) return false;
        return true;
      });

      return res.json({
        ok: true,
        tickets,
        stats: {
          openCount,
          inProgressCount,
          resolvedTodayCount,
          urgentCount,
        },
      });
    } catch (err: any) {
      return res
        .status(500)
        .json({ ok: false, error: err?.message || 'تعذر تحميل تذاكر خدمة العملاء' });
    }
  }

  @Post('tickets')
  @RequirePermission('cs:write')
  async createTicket(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const summary = String(body?.summary || '').trim().slice(0, 240);
      if (!summary) {
        return res.status(400).json({ ok: false, error: 'يرجى كتابة ملخص التذكرة أو الشكوى' });
      }

      const cleanBranch = resolveBranchId(body?.branch_id);
      const now = new Date();
      const isoNow = now.toISOString();
      const dateKey = getCairoDateKey(now);
      const id = crypto.randomUUID();
      const ticketNo = `CS-${crypto.randomInt(1000, 10000)}`;
      const category = String(body?.category || 'complaint').trim().slice(0, 60) || 'complaint';
      const rawPriority = String(body?.priority || 'normal').trim();
      const priority = VALID_PRIORITIES.has(rawPriority) ? rawPriority : 'normal';
      const customerName = String(body?.customer_name || '').trim().slice(0, 120);
      const customerPhone = String(body?.customer_phone || '').trim().slice(0, 40);
      const invoiceRef = String(body?.invoice_ref || '').trim().slice(0, 80);
      const departmentTarget = String(body?.department_target || '').trim().slice(0, 120);
      const details = String(body?.details || '').trim().slice(0, 2000);
      const rawRouteTo = String(body?.route_to || '').trim();
      const routeTo = VALID_ROUTE_TARGETS.has(rawRouteTo)
        ? (rawRouteTo as 'chef' | 'shortages')
        : '';
      const creatorName = auth.user.display_name || auth.actorLabel;

      await this.db.execute(
        `INSERT INTO customer_service_tickets (
          id, branch_id, date_key, ticket_no, category, priority, status,
          customer_name, customer_phone, invoice_ref, department_target,
          summary, details, resolution_note, routed_to, routed_ref_id,
          created_by_user_id, created_by_name, resolved_by_name, resolved_at,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?, ?, ?, '', '', '', ?, ?, '', '', ?, ?)`,
        [
          id,
          cleanBranch,
          dateKey,
          ticketNo,
          category,
          priority,
          customerName,
          customerPhone,
          invoiceRef,
          departmentTarget,
          summary,
          details,
          auth.user.id,
          creatorName,
          isoNow,
          isoNow,
        ]
      );

      if (routeTo) {
        await this.routeTicketToDepartment({
          routeTo,
          ticket: {
            id,
            ticket_no: ticketNo,
            branch_id: cleanBranch,
            date_key: dateKey,
            priority,
            customer_name: customerName,
            customer_phone: customerPhone,
            invoice_ref: invoiceRef,
            department_target: departmentTarget,
            summary,
            details,
          },
          auth,
          nowIso: isoNow,
        });
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إنشاء تذكرة خدمة عملاء',
        details: `${ticketNo}: "${summary}"${routeTo ? ` (محوّلة إلى: ${routeTo})` : ''}`,
        ip: getClientIp(req),
      });

      const ticket = await this.db.queryOne(
        'SELECT * FROM customer_service_tickets WHERE id = ?',
        [id]
      );
      await this.realtime.broadcastStoreUpdate('customer_service');
      if (routeTo === 'chef') await this.realtime.broadcastStoreUpdate('chef');
      if (routeTo === 'shortages') await this.realtime.broadcastStoreUpdate('shortages');

      return res.status(201).json({ ok: true, ticket });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر إنشاء التذكرة' });
    }
  }

  @Patch('tickets/:id')
  @RequirePermission('cs:write')
  async updateTicket(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM customer_service_tickets WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'التذكرة غير موجودة' });
      }

      const rawStatus = body?.status !== undefined ? String(body.status).trim() : '';
      const nextStatus = VALID_TICKET_STATUSES.has(rawStatus)
        ? rawStatus
        : String(existing.status || 'open');

      const rawPriority = body?.priority !== undefined ? String(body.priority).trim() : '';
      const nextPriority = VALID_PRIORITIES.has(rawPriority)
        ? rawPriority
        : String(existing.priority || 'normal');

      const nextResolutionNote =
        body?.resolution_note !== undefined
          ? String(body.resolution_note || '').trim().slice(0, 1000)
          : String(existing.resolution_note || '');
      const nextDetails =
        body?.details !== undefined
          ? String(body.details || '').trim().slice(0, 2000)
          : String(existing.details || '');
      const nextDepartmentTarget =
        body?.department_target !== undefined
          ? String(body.department_target || '').trim().slice(0, 120)
          : String(existing.department_target || '');

      const nowIso = new Date().toISOString();
      const isNowResolved = nextStatus === 'resolved' || nextStatus === 'closed';
      const resolverName = auth.user.display_name || auth.actorLabel;
      const nextResolvedByName = isNowResolved
        ? String(existing.resolved_by_name || '').trim() || resolverName
        : '';
      const nextResolvedAt = isNowResolved
        ? String(existing.resolved_at || '').trim() || nowIso
        : '';

      await this.db.execute(
        `UPDATE customer_service_tickets
         SET status = ?,
             priority = ?,
             resolution_note = ?,
             details = ?,
             department_target = ?,
             resolved_by_name = ?,
             resolved_at = ?,
             updated_at = ?
         WHERE id = ?`,
        [
          nextStatus,
          nextPriority,
          nextResolutionNote,
          nextDetails,
          nextDepartmentTarget,
          nextResolvedByName,
          nextResolvedAt,
          nowIso,
          existing.id,
        ]
      );

      const rawRouteTo = String(body?.route_to || '').trim();
      const escalateTo =
        !existing.routed_to && VALID_ROUTE_TARGETS.has(rawRouteTo)
          ? (rawRouteTo as 'chef' | 'shortages')
          : '';

      if (escalateTo) {
        await this.routeTicketToDepartment({
          routeTo: escalateTo,
          ticket: {
            id: existing.id,
            ticket_no: existing.ticket_no,
            branch_id: existing.branch_id || 'main',
            date_key: existing.date_key || getCairoDateKey(),
            priority: nextPriority,
            customer_name: existing.customer_name || '',
            customer_phone: existing.customer_phone || '',
            invoice_ref: existing.invoice_ref || '',
            department_target: nextDepartmentTarget,
            summary: existing.summary,
            details: nextDetails,
          },
          auth,
          nowIso,
        });
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تحديث تذكرة خدمة عملاء',
        details: `${existing.ticket_no}: الحالة ${nextStatus}${escalateTo ? ` | تصعيد إلى ${escalateTo}` : ''}`,
        ip: getClientIp(req),
      });

      const ticket = await this.db.queryOne(
        'SELECT * FROM customer_service_tickets WHERE id = ?',
        [existing.id]
      );
      await this.realtime.broadcastStoreUpdate('customer_service');
      if (escalateTo === 'chef') await this.realtime.broadcastStoreUpdate('chef');
      if (escalateTo === 'shortages') await this.realtime.broadcastStoreUpdate('shortages');

      return res.json({ ok: true, ticket });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر تحديث التذكرة' });
    }
  }

  @Delete('tickets/:id')
  @RequirePermission('cs:write')
  async deleteTicket(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const existing = await this.db.queryOne<any>(
        'SELECT * FROM customer_service_tickets WHERE id = ?',
        [id]
      );
      if (!existing) {
        return res.status(404).json({ ok: false, error: 'التذكرة غير موجودة' });
      }

      await this.db.execute('DELETE FROM customer_service_tickets WHERE id = ?', [existing.id]);

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'حذف تذكرة خدمة عملاء',
        details: `حذف التذكرة ${existing.ticket_no}: "${existing.summary}"`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('customer_service');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ ok: false, error: err?.message || 'تعذر حذف التذكرة' });
    }
  }
}

@Module({
  controllers: [CustomerServiceController],
})
export class CustomerServiceModule {}
