import bcrypt from 'bcryptjs';
import {
  AppSetting,
  Role,
  User,
  Category,
  Size,
  CommonItem,
  UniformType,
  CategoryUniformMap,
  StockOpening,
  StockArrival,
  ManualStockEdit,
  Issue,
  PlanningScenario,
  Note,
  ActivityLog,
} from '../models/index.js';
import { seedDatabaseIfNeeded } from '../seed/seedData.js';

export async function getBootstrapState(_req, res, next) {
  try {
    const [
      settingsDoc,
      roles,
      users,
      categories,
      sizes,
      commonItems,
      uniformTypes,
      mappingDocs,
      stockOpening,
      stockArrivals,
      manualStockEdits,
      issues,
      planningScenarios,
      notes,
      activityLogs,
    ] = await Promise.all([
      AppSetting.findOne({ key: 'default' }),
      Role.find({}),
      User.find({}),
      Category.find({}),
      Size.find({}).sort({ sortOrder: 1 }),
      CommonItem.find({}),
      UniformType.find({}),
      CategoryUniformMap.find({}),
      StockOpening.find({}),
      StockArrival.find({}).sort({ date: -1 }),
      ManualStockEdit.find({}).sort({ editedAt: -1 }),
      Issue.find({}).sort({ issueDate: -1 }),
      PlanningScenario.find({}).sort({ updatedAt: -1 }),
      Note.find({}).sort({ createdAt: -1 }),
      ActivityLog.find({}).sort({ timestamp: -1 }).limit(250),
    ]);

    const categoryUniformMap = {};
    mappingDocs.forEach((doc) => {
      categoryUniformMap[doc.categoryId] = doc.assignments || [];
    });

    const settingsObj = settingsDoc ? settingsDoc.toJSON() : null;
    const activeUserId = settingsObj?.activeUserId || users[0]?.id || 'usr_superadmin';
    if (settingsObj) {
      delete settingsObj.key;
      delete settingsObj.activeUserId;
    }

    return res.json({
      status: 'ok',
      data: {
        version: 3,
        activeUserId,
        settings: settingsObj || undefined,
        roles: roles.map((r) => r.toJSON()),
        users: users.map((u) => u.toJSON()),
        categories: categories.map((c) => c.toJSON()),
        sizes: sizes.map((s) => s.toJSON()),
        commonItems: commonItems.map((c) => c.toJSON()),
        uniformTypes: uniformTypes.map((u) => u.toJSON()),
        categoryUniformMap,
        stockOpening: stockOpening.map((o) => o.toJSON()),
        stockArrivals: stockArrivals.map((a) => a.toJSON()),
        manualStockEdits: manualStockEdits.map((m) => m.toJSON()),
        issues: issues.map((i) => i.toJSON()),
        planningScenarios: planningScenarios.map((p) => p.toJSON()),
        notes: notes.map((n) => n.toJSON()),
        activityLogs: activityLogs.map((l) => l.toJSON()),
      },
    });
  } catch (err) {
    return next(err);
  }
}

/**
 * Safe non-destructive bulkWrite upsert helper.
 * NEVER runs deleteMany({}) across an entire collection!
 * Records are only removed when their IDs are explicitly supplied in `deletedIds`.
 */
async function safeUpsertByKey(Model, items, keyField, explicitDeletedIds = []) {
  if (Array.isArray(explicitDeletedIds) && explicitDeletedIds.length > 0) {
    await Model.deleteMany({ [keyField]: { $in: explicitDeletedIds } });
  }
  if (!Array.isArray(items) || items.length === 0) return;

  const ops = items
    .filter((doc) => doc && doc[keyField] !== undefined && doc[keyField] !== null)
    .map((doc) => {
      // Strip Mongoose timestamps so update creates fresh updatedAt cleanly
      const { createdAt: _c, updatedAt: _u, _id, ...cleanDoc } = doc;
      return {
        updateOne: {
          filter: { [keyField]: cleanDoc[keyField] },
          update: { $set: cleanDoc },
          upsert: true,
        },
      };
    });

  if (ops.length > 0) {
    await Model.bulkWrite(ops, { ordered: false });
  }
}

async function safeUpsertStockOpenings(items = []) {
  if (!Array.isArray(items) || items.length === 0) return;
  const ops = items
    .filter((doc) => doc && doc.uniformTypeId && doc.sizeId)
    .map((doc) => {
      const { createdAt: _c, updatedAt: _u, _id, ...cleanDoc } = doc;
      return {
        updateOne: {
          filter: { uniformTypeId: cleanDoc.uniformTypeId, sizeId: cleanDoc.sizeId },
          update: { $set: cleanDoc },
          upsert: true,
        },
      };
    });
    if (ops.length > 0) {
      await StockOpening.bulkWrite(ops, { ordered: false });
    }
}

/**
 * Non-destructive state sync using atomic per-document upserts.
 * Prevents stale/empty browser tabs from EVER wiping MongoDB records.
 */
export async function syncFullState(req, res, next) {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object' || !Array.isArray(payload.users)) {
      return res.status(400).json({ status: 'error', message: 'Invalid state payload.' });
    }

    const deletedIds = payload.deletedIds || {};

    // Preserve existing password hashes for users whose password wasn't explicitly changed
    const existingUsers = await User.find({}).select('id passwordHash').lean();
    const existingHashMap = new Map(existingUsers.map((u) => [u.id, u.passwordHash]));

    const userDocs = [];
    for (const u of payload.users || []) {
      const { password, passwordHash: _ignoredHash, ...rest } = u;
      let hash = existingHashMap.get(u.id);
      if (password) {
        hash = await bcrypt.hash(String(password), 10);
      } else if (!hash) {
        // Skip creating orphan user with unknown password rather than inventing a weak password
        continue;
      }
      userDocs.push({ ...rest, passwordHash: hash });
    }

    // Never allow deleting Super Admin via sync
    const safeDeletedUsers = (deletedIds.users || []).filter(
      (id) => id !== 'usr_superadmin'
    );
    const safeDeletedRoles = (deletedIds.roles || []).filter(
      (id) => id !== 'role_super_admin'
    );

    // Permanently enforce full permissions on Super Admin role during every sync
    const full = { view: true, create: true, edit: true, delete: true, export: true };
    const lockedSuperAdminPerms = {
      dashboard: { ...full },
      uniformDashboard: { ...full },
      issue: { ...full },
      traineeHistory: { ...full },
      reports: { ...full },
      stock: { ...full },
      plans: { ...full },
      notes: { ...full },
      admin: { ...full },
    };
    const safeRoles = (payload.roles || []).map((r) =>
      r?.id === 'role_super_admin'
        ? { ...r, name: 'Super Admin', system: true, permissions: lockedSuperAdminPerms }
        : r
    );

    const mappingDocs = Object.entries(payload.categoryUniformMap || {}).map(
      ([categoryId, assignments]) => ({
        categoryId,
        assignments: Array.isArray(assignments) ? assignments : [],
      })
    );

    // Run sync operations in controlled batches to prevent Atlas M0 connection saturation
    const batch1 = [
      safeUpsertByKey(Role, safeRoles, 'id', safeDeletedRoles),
      safeUpsertByKey(User, userDocs, 'id', safeDeletedUsers),
      safeUpsertByKey(Category, payload.categories || [], 'id', deletedIds.categories || []),
      safeUpsertByKey(Size, payload.sizes || [], 'id', deletedIds.sizes || []),
      safeUpsertByKey(CommonItem, payload.commonItems || [], 'id', deletedIds.commonItems || []),
    ];
    await Promise.all(batch1);

    const batch2 = [
      safeUpsertByKey(UniformType, payload.uniformTypes || [], 'id', deletedIds.uniformTypes || []),
      safeUpsertByKey(
        CategoryUniformMap,
        mappingDocs,
        'categoryId',
        deletedIds.categories || []
      ),
      safeUpsertStockOpenings(payload.stockOpening || []),
      safeUpsertByKey(StockArrival, payload.stockArrivals || [], 'id', deletedIds.stockArrivals || []),
      safeUpsertByKey(ManualStockEdit, payload.manualStockEdits || [], 'id', []),
    ];
    await Promise.all(batch2);

    const batch3 = [
      safeUpsertByKey(Issue, payload.issues || [], 'id', deletedIds.issues || []),
      safeUpsertByKey(PlanningScenario, payload.planningScenarios || [], 'id', deletedIds.planningScenarios || []),
      safeUpsertByKey(Note, payload.notes || [], 'id', deletedIds.notes || []),
      safeUpsertByKey(ActivityLog, (payload.activityLogs || []).slice(0, 250), 'id', []),
    ];

    if (payload.settings && typeof payload.settings === 'object') {
      const settingsUpdate = {
        key: 'default',
        ...payload.settings,
        activeUserId: payload.activeUserId || 'usr_superadmin',
      };
      batch3.push(
        AppSetting.findOneAndUpdate(
          { key: 'default' },
          { $set: settingsUpdate },
          { upsert: true, new: true }
        )
      );
    }

    await Promise.all(batch3);

    return res.json({ status: 'ok', syncedAt: new Date().toISOString() });
  } catch (err) {
    return next(err);
  }
}

export async function resetAndReseed(_req, res, next) {
  try {
    await seedDatabaseIfNeeded({ force: true });
    return getBootstrapState(_req, res, next);
  } catch (err) {
    return next(err);
  }
}
