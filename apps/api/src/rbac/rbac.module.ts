import {
  Body,
  Controller,
  Delete,
  Get,
  Module,
  Param,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ALL_PERMISSIONS,
  DEFAULT_ROLE_PERMISSIONS,
  normalizeDigits,
  ROLES_METADATA,
} from '@zayed-mart/shared';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';
import {
  decryptPasswordForAdmin,
  encryptPasswordForAdmin,
  getClientIp,
  hashPin,
} from '../common/crypto.util';
import {
  AuthContext,
  CurrentAuth,
  RequireAnyPermission,
  RequirePermission,
} from '../common/decorators';
import { DatabaseService } from '../database/database.service';
import { RealtimeService } from '../realtime/realtime.service';

const CUSTOM_ROLE_SLUG_REGEX = /^[a-z0-9][a-z0-9_-]{1,39}$/;

@Controller('api')
export class RbacController {
  constructor(
    private readonly db: DatabaseService,
    private readonly realtime: RealtimeService
  ) {}

  private async loadActiveCustomRoles(): Promise<any[]> {
    return this.db
      .queryAll<any>('SELECT * FROM custom_roles WHERE is_active = 1 ORDER BY created_at ASC')
      .catch(() => []);
  }

  private async resolveRoleMeta(roleId: string): Promise<{
    id: string;
    label: string;
    shortLabel: string;
    icon: string;
    color: string;
    description: string;
    isCustom: boolean;
  } | null> {
    const clean = String(roleId || '').trim();
    if (!clean) return null;
    if (ROLES_METADATA[clean]) {
      return { ...ROLES_METADATA[clean], isCustom: false };
    }
    const custom = await this.db
      .queryOne<any>('SELECT * FROM custom_roles WHERE id = ? AND is_active = 1 LIMIT 1', [clean])
      .catch(() => null);
    if (!custom) return null;
    return {
      id: custom.id,
      label: custom.label,
      shortLabel: custom.short_label || custom.label,
      icon: custom.icon || 'badge',
      color: custom.color || '#22A05B',
      description: custom.description || '',
      isCustom: true,
    };
  }

  @Get('rbac/overview')
  @RequireAnyPermission(['users:manage', 'roles:manage', 'audit:view'])
  async getOverview(@CurrentAuth() auth: AuthContext) {
    const canManageUsers = auth.has('users:manage');
    const secretHex = await this.db.getSessionSecret();
    const rawUsers = canManageUsers
      ? await this.db.queryAll<any>(
          `SELECT * FROM system_users ORDER BY is_active DESC, created_at ASC`
        )
      : [];
    if (
      canManageUsers &&
      this.db.needsProfileAvatarFallback &&
      !this.db.schemaCaps.systemUsersRoleProfiles
    ) {
      const avatarMap = await this.db.loadProfileAvatarsMap();
      this.db.applyProfileAvatarMap(avatarMap, { users: rawUsers });
    }

    const users = rawUsers.map((u) => {
      const {
        pin_salt: _pinSalt,
        pin_hash: _pinHash,
        pin_cipher,
        custom_permissions_json,
        preferences_json: _prefs,
        ...rest
      } = u;
      let customPerms: string[] = [];
      try {
        customPerms = JSON.parse(custom_permissions_json || '[]');
      } catch {
        customPerms = [];
      }
      return {
        ...rest,
        avatar_url: String(u.avatar_url || '').trim(),
        avatar_preset: String(u.avatar_preset || '').trim(),
        password_changed_at: u.password_changed_at || '',
        username_changed_at: u.username_changed_at || '',
        custom_permissions: Array.isArray(customPerms) ? customPerms : [],
        password_value: decryptPasswordForAdmin(pin_cipher, secretHex),
      };
    });

    const [policiesRows, customRoleRows] = await Promise.all([
      this.db.queryAll<any>('SELECT role, permissions_json FROM role_policies'),
      this.loadActiveCustomRoles(),
    ]);

    const policies: Record<string, string[]> = {};
    for (const r of policiesRows) {
      try {
        policies[r.role] = JSON.parse(r.permissions_json);
      } catch {
        policies[r.role] = [];
      }
    }
    policies.owner = ALL_PERMISSIONS.map((p) => p.id);

    const mergedRolesMeta: Record<string, any> = { ...ROLES_METADATA };
    const customRoles = customRoleRows.map((r) => {
      const shortLabel = String(r.short_label || r.label || r.id).trim();
      if (!Array.isArray(policies[r.id])) {
        policies[r.id] = [];
      }
      const meta = {
        id: r.id,
        label: r.label,
        shortLabel,
        short_label: shortLabel,
        icon: r.icon || 'badge',
        color: r.color || '#22A05B',
        description: r.description || '',
        isCustom: true,
        is_system: Number(r.is_system || 0),
        is_active: Number(r.is_active ?? 1),
        created_at: r.created_at || '',
        updated_at: r.updated_at || '',
      };
      mergedRolesMeta[r.id] = {
        id: meta.id,
        label: meta.label,
        shortLabel: meta.shortLabel,
        icon: meta.icon,
        color: meta.color,
        description: meta.description,
        isCustom: true,
      };
      return meta;
    });

    const activeSessionsRow = await this.db.queryOne<{ c: any }>(
      'SELECT COUNT(*) as c FROM user_sessions WHERE revoked = 0 AND expires_at > ?',
      [new Date().toISOString()]
    );
    const auditLogs = await this.db.queryAll<any>(
      'SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT 500'
    );

    return {
      rolesMeta: mergedRolesMeta,
      customRoles,
      permissionsCatalog: ALL_PERMISSIONS,
      policies,
      defaultPolicies: DEFAULT_ROLE_PERMISSIONS,
      users,
      activeSessionsCount: Number(activeSessionsRow?.c || 0),
      auditLogs,
    };
  }

  @Post('rbac/roles')
  @RequireAnyPermission(['users:manage', 'roles:manage'])
  async createCustomRole(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const rawSlug = String(body?.id ?? body?.slug ?? '').trim();
      if (!CUSTOM_ROLE_SLUG_REGEX.test(rawSlug)) {
        return res.status(400).json({
          error: 'معرف الدور (slug) غير صالح — يجب أن يبدأ بحرف أو رقم إنجليزي صغير ويحتوي فقط على (a-z, 0-9, _, -) بطول 2 إلى 40',
        });
      }
      if (ROLES_METADATA[rawSlug] || rawSlug === 'none' || rawSlug === 'all') {
        return res.status(400).json({
          error: 'لا يمكن استخدام معرف دور أساسي محجوز في النظام',
        });
      }

      const label = String(body?.label || '').trim();
      if (!label) {
        return res.status(400).json({ error: 'يرجى كتابة اسم الدور' });
      }

      const existing = await this.db
        .queryOne<any>('SELECT * FROM custom_roles WHERE id = ? LIMIT 1', [rawSlug])
        .catch(() => null);
      if (existing && Number(existing.is_active) === 1) {
        return res.status(409).json({ error: 'يوجد دور مخصص بهذا المعرف بالفعل' });
      }

      const shortLabel = String(body?.short_label ?? body?.shortLabel ?? label).trim() || label;
      const description = String(body?.description || '').trim();
      const icon = String(body?.icon || 'badge').trim() || 'badge';
      const color = String(body?.color || '#22A05B').trim() || '#22A05B';
      const validPermIds = new Set(ALL_PERMISSIONS.map((p) => p.id));
      const permissions = Array.isArray(body?.permissions)
        ? Array.from(new Set(body.permissions.filter((p: string) => validPermIds.has(p))))
        : [];

      const nowIso = new Date().toISOString();
      await this.db.execute(
        `INSERT INTO custom_roles (
          id, label, short_label, description, icon, color, is_system, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, 0, 1, ?, ?)
        ON CONFLICT (id) DO UPDATE SET
          label = EXCLUDED.label,
          short_label = EXCLUDED.short_label,
          description = EXCLUDED.description,
          icon = EXCLUDED.icon,
          color = EXCLUDED.color,
          is_active = 1,
          updated_at = EXCLUDED.updated_at`,
        [rawSlug, label, shortLabel, description, icon, color, nowIso, nowIso]
      );

      await this.db.execute(
        `INSERT INTO role_policies (role, permissions_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (role) DO UPDATE SET permissions_json = EXCLUDED.permissions_json, updated_at = EXCLUDED.updated_at`,
        [rawSlug, JSON.stringify(permissions), nowIso]
      );

      this.db.invalidateAuthCache();

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إنشاء دور مخصص جديد',
        details: `إنشاء الدور المخصص "${label}" (${rawSlug}) بعدد ${permissions.length} صلاحية`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('rbac_role_create');
      return res.status(201).json({
        ok: true,
        role: {
          id: rawSlug,
          label,
          short_label: shortLabel,
          shortLabel,
          description,
          icon,
          color,
          isCustom: true,
          is_system: 0,
          is_active: 1,
          permissions,
          created_at: nowIso,
          updated_at: nowIso,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Put('rbac/roles/:roleId')
  @RequireAnyPermission(['users:manage', 'roles:manage'])
  async updateCustomRole(
    @Param('roleId') rawRoleId: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const roleId = String(rawRoleId || '').trim();
      if (roleId === 'owner') {
        return res.status(400).json({
          error: 'دور المالك محمي ولا يمكن تعديله أو سحب صلاحية إدارة المستخدمين منه',
        });
      }
      if (ROLES_METADATA[roleId]) {
        return res.status(400).json({
          error: 'لا يمكن تعديل بيانات الدور الافتراضي — استخدم تحديث الصلاحيات',
        });
      }

      const existing = await this.db
        .queryOne<any>('SELECT * FROM custom_roles WHERE id = ? AND is_active = 1 LIMIT 1', [roleId])
        .catch(() => null);
      if (!existing) {
        return res.status(404).json({ error: 'الدور المخصص غير موجود' });
      }

      const nextLabel =
        body?.label !== undefined ? String(body.label || '').trim() : existing.label;
      if (!nextLabel) {
        return res.status(400).json({ error: 'اسم الدور لا يمكن أن يكون فارغاً' });
      }

      const nextShortLabel =
        body?.short_label !== undefined || body?.shortLabel !== undefined
          ? String(body?.short_label ?? body?.shortLabel ?? '').trim() || nextLabel
          : existing.short_label || nextLabel;
      const nextDescription =
        body?.description !== undefined
          ? String(body.description || '').trim()
          : existing.description || '';
      const nextIcon =
        body?.icon !== undefined ? String(body.icon || '').trim() || 'badge' : existing.icon || 'badge';
      const nextColor =
        body?.color !== undefined
          ? String(body.color || '').trim() || '#22A05B'
          : existing.color || '#22A05B';

      const nowIso = new Date().toISOString();
      await this.db.execute(
        `UPDATE custom_roles
         SET label = ?, short_label = ?, description = ?, icon = ?, color = ?, updated_at = ?
         WHERE id = ?`,
        [nextLabel, nextShortLabel, nextDescription, nextIcon, nextColor, nowIso, roleId]
      );

      let nextPermissions: string[] | undefined;
      if (Array.isArray(body?.permissions)) {
        const validPermIds = new Set(ALL_PERMISSIONS.map((p) => p.id));
        nextPermissions = Array.from(
          new Set(body.permissions.filter((p: string) => validPermIds.has(p)))
        );
        await this.db.execute(
          `INSERT INTO role_policies (role, permissions_json, updated_at)
           VALUES (?, ?, ?)
           ON CONFLICT (role) DO UPDATE SET permissions_json = EXCLUDED.permissions_json, updated_at = EXCLUDED.updated_at`,
          [roleId, JSON.stringify(nextPermissions), nowIso]
        );
      } else {
        nextPermissions = await this.db.getRolePermissions(roleId);
      }

      this.db.invalidateAuthCache();

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تعديل دور مخصص',
        details: `تعديل الدور المخصص "${nextLabel}" (${roleId}) — ${nextPermissions.length} صلاحية`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('rbac_role_update');
      return res.json({
        ok: true,
        role: {
          id: roleId,
          label: nextLabel,
          short_label: nextShortLabel,
          shortLabel: nextShortLabel,
          description: nextDescription,
          icon: nextIcon,
          color: nextColor,
          isCustom: true,
          is_system: Number(existing.is_system || 0),
          is_active: 1,
          permissions: nextPermissions,
          created_at: existing.created_at || '',
          updated_at: nowIso,
        },
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Delete('rbac/roles/:roleId')
  @RequireAnyPermission(['users:manage', 'roles:manage'])
  async deleteCustomRole(
    @Param('roleId') rawRoleId: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const roleId = String(rawRoleId || '').trim();
      if (ROLES_METADATA[roleId]) {
        return res.status(400).json({ error: 'لا يمكن حذف دور أساسي في النظام' });
      }

      const existing = await this.db
        .queryOne<any>('SELECT * FROM custom_roles WHERE id = ? AND is_active = 1 LIMIT 1', [roleId])
        .catch(() => null);
      if (!existing) {
        return res.status(404).json({ error: 'الدور المخصص غير موجود' });
      }
      if (Number(existing.is_system) === 1) {
        return res.status(400).json({ error: 'لا يمكن حذف دور نظامي' });
      }

      const activeUsersRow = await this.db.queryOne<{ c: any }>(
        'SELECT COUNT(*) as c FROM system_users WHERE role = ? AND is_active = 1',
        [roleId]
      );
      if (Number(activeUsersRow?.c || 0) > 0) {
        return res.status(400).json({
          error: 'لا يمكن حذف الدور لأنه مرتبط بمستخدمين نشطين حالياً — يرجى تغيير أدوارهم أولاً',
        });
      }

      const nowIso = new Date().toISOString();
      await this.db.execute(
        'UPDATE custom_roles SET is_active = 0, updated_at = ? WHERE id = ?',
        [nowIso, roleId]
      );
      this.db.invalidateAuthCache();

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'حذف دور مخصص',
        details: `تعطيل وحذف الدور المخصص "${existing.label}" (${roleId})`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('rbac_role_delete');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('rbac/users')
  @RequirePermission('users:manage')
  async createUser(
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const {
        username,
        display_name,
        role = 'security',
        password,
        pin,
        avatar_color = '#0B57D0',
        avatar_url = '',
        avatar_preset = '',
        custom_permissions = [],
      } = body || {};

      const rawPass = normalizeDigits(String(password ?? pin ?? '').trim());
      if (!display_name?.trim()) {
        return res.status(400).json({ error: 'يرجى كتابة اسم المستخدم أو وصف الصلاحية' });
      }
      const roleMeta = await this.resolveRoleMeta(role);
      if (!roleMeta) {
        return res.status(400).json({ error: 'الدور المحدد غير صالح' });
      }
      if (!rawPass) {
        return res.status(400).json({ error: 'يرجى تحديد كلمة المرور' });
      }

      const conflict = await this.db.findPasswordConflict(rawPass);
      if (conflict) {
        return res.status(400).json({
          error: `كلمة المرور هذه مخصصة بالفعل لـ "${conflict.display_name}" — اختر كلمة مرور مختلفة ليتم تحديد الدور تلقائياً عند الدخول`,
        });
      }

      const cleanUsername = username?.trim()
        ? username.trim().toLowerCase().replace(/\s+/g, '_')
        : `${role}_${crypto.randomBytes(3).toString('hex')}`;

      const exists = await this.db.queryOne(
        'SELECT id FROM system_users WHERE LOWER(username) = LOWER(?)',
        [cleanUsername]
      );
      if (exists) {
        return res.status(400).json({ error: 'المعرف مستخدم بالفعل' });
      }

      const validPermIds = new Set(ALL_PERMISSIONS.map((p) => p.id));
      const cleanCustomPerms = Array.isArray(custom_permissions)
        ? custom_permissions.filter((p) => validPermIds.has(p))
        : [];

      const { saltHex, hashHex } = hashPin(rawPass);
      const cipher = encryptPasswordForAdmin(rawPass, await this.db.getSessionSecret());
      const id = body?.id ? String(body.id) : crypto.randomUUID();
      const now = new Date().toISOString();

      if (this.db.schemaCaps.systemUsersRoleProfiles) {
        await this.db.execute(
          `INSERT INTO system_users (
            id, username, display_name, role, pin_salt, pin_hash, pin_cipher, avatar_color, avatar_url, avatar_preset, is_active, custom_permissions_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
          [
            id,
            cleanUsername,
            display_name.trim(),
            role,
            saltHex,
            hashHex,
            cipher,
            avatar_color,
            String(avatar_url || '').trim(),
            String(avatar_preset || '').trim(),
            JSON.stringify(cleanCustomPerms),
            now,
            now,
          ]
        );
      } else {
        await this.db.execute(
          `INSERT INTO system_users (
            id, username, display_name, role, pin_salt, pin_hash, pin_cipher, avatar_color, is_active, custom_permissions_json, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
          [
            id,
            cleanUsername,
            display_name.trim(),
            role,
            saltHex,
            hashHex,
            cipher,
            avatar_color,
            JSON.stringify(cleanCustomPerms),
            now,
            now,
          ]
        );
        if (String(avatar_url || '').trim() || String(avatar_preset || '').trim()) {
          await this.db.saveProfileAvatar(
            'user',
            id,
            {
              avatar_url: String(avatar_url || '').trim(),
              avatar_preset: String(avatar_preset || '').trim(),
              avatar_color,
            },
            now
          );
        }
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'إنشاء كلمة مرور وصلاحية جديدة',
        details: `إنشاء كلمة مرور لـ "${display_name.trim()}" بدور (${roleMeta.label})`,
        ip: getClientIp(req),
      });

      await this.realtime.broadcastStoreUpdate('rbac_user_add');
      return res.status(201).json({ ok: true, id });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Put('rbac/users/:id')
  @RequirePermission('users:manage')
  async updateUser(
    @Param('id') id: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const rawTarget = await this.db.queryOne<any>(
        'SELECT * FROM system_users WHERE id = ?',
        [id]
      );
      if (!rawTarget) {
        return res.status(404).json({ error: 'الحساب غير موجود' });
      }
      const { userRow: target } = await this.db.hydrateUserBundle(
        rawTarget,
        null,
        null,
        rawTarget.role
      );

      const {
        username,
        display_name = target.display_name,
        role = target.role,
        password,
        pin,
        is_active = target.is_active,
        avatar_color = target.avatar_color,
        avatar_url = target.avatar_url || '',
        avatar_preset = target.avatar_preset || '',
        custom_permissions,
      } = body || {};

      const roleMeta = await this.resolveRoleMeta(role);
      if (!roleMeta) {
        return res.status(400).json({ error: 'الدور غير صالح' });
      }

      if (auth.user.role !== 'owner' && (target.role === 'owner' || role === 'owner')) {
        return res.status(403).json({
          error: 'غير مصرح بتعديل حساب المالك أو منح صلاحية المالك',
        });
      }

      if (target.role === 'owner' && (role !== 'owner' || !is_active)) {
        const activeOwnersRow = await this.db.queryOne<{ c: any }>(
          "SELECT COUNT(*) as c FROM system_users WHERE role = 'owner' AND is_active = 1"
        );
        if (Number(activeOwnersRow?.c || 0) <= 1) {
          return res.status(400).json({
            error: 'لا يمكن إيقاف أو تغيير دور حساب المدير الوحيد النشط في النظام!',
          });
        }
      }

      const nowIso = new Date().toISOString();
      let nextUsername = target.username;
      let usernameChangedAt = target.username_changed_at || '';
      if (username !== undefined && String(username).trim()) {
        const cleanUser = String(username).trim().toLowerCase().replace(/\s+/g, '_');
        if (!/^[a-z0-9._-]{3,32}$/.test(cleanUser)) {
          return res.status(400).json({
            error: 'اسم المستخدم يجب أن يكون بين 3 و 32 حرفاً إنجليزياً أو أرقاماً أو (. _ -)',
          });
        }
        if (cleanUser !== String(target.username || '').toLowerCase()) {
          const exists = await this.db.queryOne(
            'SELECT id FROM system_users WHERE LOWER(username) = LOWER(?) AND id != ?',
            [cleanUser, target.id]
          );
          if (exists) {
            return res.status(409).json({ error: 'اسم المستخدم محجوز بالفعل لحساب آخر' });
          }
          nextUsername = cleanUser;
          usernameChangedAt = nowIso;
        }
      }

      const rawPass = normalizeDigits(String(password ?? pin ?? '').trim());
      let saltHex = target.pin_salt;
      let hashHex = target.pin_hash;
      let cipher = target.pin_cipher || '';
      let passwordChangedAt = target.password_changed_at || '';
      let nextSessionVersion = Number(target.session_version || 1);

      if (rawPass.length > 0) {
        const conflict = await this.db.findPasswordConflict(rawPass, target.id);
        if (conflict) {
          return res.status(400).json({
            error: `كلمة المرور هذه مستخدمة بالفعل لـ "${conflict.display_name}" — اختر كلمة مرور مميزة لكل صلاحية`,
          });
        }
        const hashed = hashPin(rawPass);
        saltHex = hashed.saltHex;
        hashHex = hashed.hashHex;
        cipher = encryptPasswordForAdmin(rawPass, await this.db.getSessionSecret());
        passwordChangedAt = nowIso;
      }

      let nextCustomPermsJson = target.custom_permissions_json || '[]';
      if (Array.isArray(custom_permissions)) {
        const validPermIds = new Set(ALL_PERMISSIONS.map((p) => p.id));
        nextCustomPermsJson = JSON.stringify(
          custom_permissions.filter((p) => validPermIds.has(p))
        );
      }

      const shouldBumpVersion = Boolean(!is_active || role !== target.role || rawPass.length > 0);
      if (shouldBumpVersion) {
        nextSessionVersion += 1;
      }

      if (this.db.schemaCaps.systemUsersRoleProfiles) {
        await this.db.execute(
          `UPDATE system_users
           SET username = ?, display_name = ?, role = ?, pin_salt = ?, pin_hash = ?, pin_cipher = ?,
               avatar_color = ?, avatar_url = ?, avatar_preset = ?, is_active = ?,
               custom_permissions_json = ?, session_version = ?, password_changed_at = ?, username_changed_at = ?, updated_at = ?
           WHERE id = ?`,
          [
            nextUsername,
            display_name.trim(),
            role,
            saltHex,
            hashHex,
            cipher,
            avatar_color,
            String(avatar_url || '').trim(),
            String(avatar_preset || '').trim(),
            is_active ? 1 : 0,
            nextCustomPermsJson,
            nextSessionVersion,
            passwordChangedAt,
            usernameChangedAt,
            nowIso,
            target.id,
          ]
        );
      } else {
        await this.db.execute(
          `UPDATE system_users
           SET username = ?, display_name = ?, role = ?, pin_salt = ?, pin_hash = ?, pin_cipher = ?,
               avatar_color = ?, is_active = ?, custom_permissions_json = ?, updated_at = ?
           WHERE id = ?`,
          [
            nextUsername,
            display_name.trim(),
            role,
            saltHex,
            hashHex,
            cipher,
            avatar_color,
            is_active ? 1 : 0,
            nextCustomPermsJson,
            nowIso,
            target.id,
          ]
        );
        if (
          body?.avatar_url !== undefined ||
          body?.avatar_preset !== undefined ||
          body?.avatar_color !== undefined
        ) {
          await this.db.saveProfileAvatar(
            'user',
            target.id,
            {
              avatar_url: String(avatar_url || '').trim(),
              avatar_preset: String(avatar_preset || '').trim(),
              avatar_color,
            },
            nowIso
          );
        }
      }

      if (target.employee_id) {
        if (this.db.schemaCaps.employeesAvatars) {
          await this.db.execute(
            `UPDATE employees
             SET name = ?,
                 system_role = ?,
                 login_enabled = ?,
                 avatar_color = ?,
                 avatar_url = ?,
                 avatar_preset = ?,
                 updated_at = ?
             WHERE id = ?`,
            [
              display_name.trim(),
              role,
              is_active ? 1 : 0,
              avatar_color,
              String(avatar_url || '').trim(),
              String(avatar_preset || '').trim(),
              nowIso,
              target.employee_id,
            ]
          );
        } else {
          await this.db.execute(
            `UPDATE employees
             SET name = ?,
                 system_role = ?,
                 login_enabled = ?,
                 avatar_color = ?,
                 updated_at = ?
             WHERE id = ?`,
            [
              display_name.trim(),
              role,
              is_active ? 1 : 0,
              avatar_color,
              nowIso,
              target.employee_id,
            ]
          );
          if (
            body?.avatar_url !== undefined ||
            body?.avatar_preset !== undefined ||
            body?.avatar_color !== undefined
          ) {
            await this.db.saveProfileAvatar(
              'employee',
              target.employee_id,
              {
                avatar_url: String(avatar_url || '').trim(),
                avatar_preset: String(avatar_preset || '').trim(),
                avatar_color,
              },
              nowIso
            );
          }
        }
      }

      let freshToken: string | undefined;
      if (shouldBumpVersion) {
        await this.db.execute(
          'UPDATE user_sessions SET revoked = 1 WHERE user_id = ? AND revoked = 0',
          [target.id]
        );
        if (target.id === auth.user.id && is_active) {
          freshToken = await this.db.issueSessionForUser(
            { id: target.id, session_version: nextSessionVersion },
            getClientIp(req),
            String(req.headers['user-agent'] || '')
          );
        }
      }
      this.db.invalidateAuthCache();

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تحديث كلمة مرور / صلاحية',
        details: `تحديث "${display_name.trim()}" (${roleMeta.label}) - نشط: ${is_active ? 'نعم' : 'لا'}`,
        ip: getClientIp(req),
        severity: !is_active ? 'warning' : 'info',
      });

      await this.realtime.broadcastStoreUpdate('rbac_user_update');
      return res.json({ ok: true, ...(freshToken ? { token: freshToken } : {}) });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Delete('rbac/users/:id')
  @RequirePermission('users:manage')
  async deleteUser(
    @Param('id') id: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      const rawTarget = await this.db.queryOne<any>(
        'SELECT * FROM system_users WHERE id = ?',
        [id]
      );
      if (!rawTarget) {
        return res.status(404).json({ error: 'الحساب غير موجود' });
      }
      const { userRow: target } = await this.db.hydrateUserBundle(
        rawTarget,
        null,
        null,
        rawTarget.role
      );

      if (target.role === 'owner' && Number(target.is_active) === 1) {
        const activeOwnersRow = await this.db.queryOne<{ c: any }>(
          "SELECT COUNT(*) as c FROM system_users WHERE role = 'owner' AND is_active = 1"
        );
        if (Number(activeOwnersRow?.c || 0) <= 1) {
          return res.status(400).json({
            error: 'لا يمكن حذف كلمة مرور المدير الوحيد النشط في النظام!',
          });
        }
      }

      await this.db.execute('UPDATE user_sessions SET revoked = 1 WHERE user_id = ?', [
        target.id,
      ]);
      await this.db.execute('DELETE FROM system_users WHERE id = ?', [target.id]);
      if (target.employee_id) {
        await this.db.execute('UPDATE employees SET login_enabled = 0 WHERE id = ?', [
          target.employee_id,
        ]);
      }

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'حذف كلمة مرور وصلاحية',
        details: `حذف حساب "${target.display_name}" (${ROLES_METADATA[target.role]?.label || target.role}) وإبطال جلساته`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('rbac_user_delete');
      return res.json({ ok: true });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Put('rbac/policies/:role')
  @RequireAnyPermission(['users:manage', 'roles:manage'])
  async updateRolePolicy(
    @Param('role') role: string,
    @Body() body: any,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      if (role === 'owner') {
        return res.status(400).json({ error: 'دور المالك يحتفظ دائماً بكافة الصلاحيات' });
      }
      const roleMeta = await this.resolveRoleMeta(role);
      if (!roleMeta) {
        return res.status(400).json({ error: 'الدور غير معروف' });
      }

      const validPermIds = new Set(ALL_PERMISSIONS.map((p) => p.id));
      const incoming = Array.isArray(body?.permissions) ? body.permissions : [];
      const sanitized = Array.from(new Set(incoming.filter((p: string) => validPermIds.has(p))));
      const nowIso = new Date().toISOString();

      await this.db.execute(
        `INSERT INTO role_policies (role, permissions_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (role) DO UPDATE SET permissions_json = EXCLUDED.permissions_json, updated_at = EXCLUDED.updated_at`,
        [role, JSON.stringify(sanitized), nowIso]
      );
      this.db.invalidateAuthCache();

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'تحديث مصفوفة صلاحيات RBAC',
        details: `تعديل صلاحيات دور (${roleMeta.label}) إلى ${sanitized.length} صلاحية`,
        ip: getClientIp(req),
        severity: 'warning',
      });

      await this.realtime.broadcastStoreUpdate('rbac_policy_update');
      return res.json({ ok: true, permissions: sanitized });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('rbac/policies/:role/reset')
  @RequireAnyPermission(['users:manage', 'roles:manage'])
  async resetRolePolicy(
    @Param('role') role: string,
    @CurrentAuth() auth: AuthContext,
    @Req() req: Request,
    @Res() res: Response
  ) {
    try {
      if (role === 'owner') {
        return res.status(400).json({ error: 'دور المالك يحتفظ دائماً بكافة الصلاحيات' });
      }
      const roleMeta = await this.resolveRoleMeta(role);
      if (!roleMeta) {
        return res.status(400).json({ error: 'الدور غير معروف' });
      }
      const defaults = DEFAULT_ROLE_PERMISSIONS[role] || [];
      const nowIso = new Date().toISOString();

      await this.db.execute(
        `INSERT INTO role_policies (role, permissions_json, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT (role) DO UPDATE SET permissions_json = EXCLUDED.permissions_json, updated_at = EXCLUDED.updated_at`,
        [role, JSON.stringify(defaults), nowIso]
      );
      this.db.invalidateAuthCache();

      await this.db.recordAuditLog({
        userId: auth.user.id,
        userName: auth.user.display_name,
        role: auth.user.role,
        action: 'استعادة الصلاحيات الافتراضية للدور',
        details: `إعادة ضبط صلاحيات دور (${roleMeta.label}) إلى الإعدادات الافتراضية (${defaults.length} صلاحية)`,
        ip: getClientIp(req),
        severity: 'info',
      });

      await this.realtime.broadcastStoreUpdate('rbac_policy_reset');
      return res.json({ ok: true, permissions: defaults });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }

  @Post('rbac/sessions/revoke-all')
  @RequirePermission('users:manage')
  async revokeAllSessions(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    const result = await this.db.execute(
      'UPDATE user_sessions SET revoked = 1 WHERE revoked = 0 AND id != ?',
      [auth.sessionId]
    );
    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: 'إبطال كافة الجلسات النشطة',
      details: `تم تسجيل خروج إجباري لـ (${result.changes}) جهاز/جلسة أخرى`,
      ip: getClientIp(req),
      severity: 'critical',
    });
    await this.realtime.broadcastStoreUpdate('sessions_revoked');
    return { ok: true, revokedCount: result.changes };
  }

  @Get('audit-logs')
  @RequireAnyPermission(['audit:view', 'users:manage', 'reports:view'])
  async getAuditLogs(
    @Query('limit') rawLimit: string | undefined,
    @Query('search') rawSearch: string | undefined,
    @Query('role') rawRole: string | undefined
  ) {
    const limit = Math.min(2000, Math.max(50, Number(rawLimit) || 500));
    const search = String(rawSearch || '').trim();
    const roleFilter = String(rawRole || '').trim();

    let logs = await this.db.queryAll<any>(
      `SELECT * FROM audit_logs ORDER BY timestamp DESC LIMIT ${limit}`
    );

    if (roleFilter && roleFilter !== 'all') {
      logs = logs.filter((l) => l.role === roleFilter);
    }
    if (search) {
      const q = search.toLowerCase();
      logs = logs.filter(
        (l) =>
          (l.user_name || '').toLowerCase().includes(q) ||
          (l.action || '').toLowerCase().includes(q) ||
          (l.details || '').toLowerCase().includes(q)
      );
    }

    return { ok: true, auditLogs: logs };
  }

  @Delete('audit-logs')
  @RequirePermission('users:manage')
  async clearAuditLogs(@CurrentAuth() auth: AuthContext, @Req() req: Request) {
    await this.db.execute('DELETE FROM audit_logs');
    await this.db.recordAuditLog({
      userId: auth.user.id,
      userName: auth.user.display_name,
      role: auth.user.role,
      action: 'تصفير سجل التدقيق الشامل (Master Log)',
      details: 'تم مسح سجل التدقيق القديم بواسطة الأدمن',
      ip: getClientIp(req),
      severity: 'warning',
    });
    await this.realtime.broadcastStoreUpdate('audit_cleared');
    return { ok: true };
  }
}

@Module({
  controllers: [RbacController],
})
export class RbacModule {}
