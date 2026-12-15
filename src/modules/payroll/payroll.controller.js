const { sources, reconcile } = require('./sources');
const { isDeepStrictEqual } = require('util');
const db = require('../../models');
const { randomUUID, createHash } = require('crypto');
const { check, required, money, date, month, run, payment } = require('./review');
const hash = (...values) => createHash('sha256').update(JSON.stringify(values)).digest('hex');
function allow(ok) {
  if (!ok) throw Object.assign(new Error('Akses payroll ditolak'), { status: 403 });
}
function endpoint(action) {
  return async (req, res, next) => {
    res.set('Cache-Control', 'no-store');
    try {
      const body = req.method === 'GET' ? req.query : req.body || {};
      const { companyId, sub } = req.user;
      const user = await db.User.findByPk(sub);
      allow(
        companyId &&
          user &&
          user.activeCompanyId === companyId &&
          user.role === req.user.role &&
          (!body.companyId || body.companyId === companyId) &&
          (!req.get('x-company-id') || req.get('x-company-id') === companyId),
      );
      const { periodKey } = body;
      if (action !== 'access') month(periodKey);
      const hr = req.can('payroll','create') || req.can('payroll','update');
      const finance = req.can('payroll','approve') || req.can('payroll','pay');
      const manager = req.can('payroll');
      if (action === 'access') return res.json({ ok: true, data: { hr, finance } });
      const self = body.self === true || body.self === 'true';
      const own = self || !manager;
      if(action==='approve')allow(req.can('payroll','approve'));
      if(action==='payments')allow(req.can('payroll','pay'));
      if(action==='calculate')allow(hr);
      if(own)allow(req.can('employeePayslip'));
      if(action==='print')allow(req.can(own?'employeePayslip':'payroll','print'));
      allow(
        !own ||
          (user.employeeId && (await db.Employee.findOne({ where: { id: user.employeeId, companyId } }))),
      );
      if (own && body.employeeId) allow(body.employeeId === user.employeeId);
      const data = await db.sequelize.transaction(async (transaction) => {
        const company = await db.Company.findByPk(companyId, {
          transaction,
          lock: transaction.LOCK.UPDATE,
          attributes: ['id', 'name', 'phone', 'email', 'address'],
        });
        allow(company);
        const where = { companyId, periodKey };
        const kinds = own
          ? ['final', 'payment', 'instruction']
          : ['final', 'draft', 'payment', 'instruction'];
        const events = await db.PayrollEvent.findAll({
          where: { ...where, kind: kinds },
          order: [['id', 'ASC']],
          transaction,
        });
        const add = (kind, payload, token = randomUUID()) =>
          db.PayrollEvent.create(
            { ...where, actor: sub, kind, payload, token, issuedAt: new Date() },
            { transaction },
          );
        const finals = events.filter((e) => e.kind === 'final');
        const latest = finals.at(-1);
        const payments = events.filter((e) => e.kind === 'payment');
        const pending = events.filter(
          (e) =>
            e.kind === 'instruction' && !payments.some((p) => p.payload.reference === e.payload.reference),
        );
        const draft = events.findLast((e) => e.kind === 'draft' && e.id > (latest?.id || 0));
        const staff = async () =>
          db.Employee.findAll({
            where: { companyId },
            attributes: ['id', 'fullName', 'department', 'jobTitle', 'employmentStatus', 'joinDate'],
            order: [['id', 'ASC']],
            transaction,
          });
        const evidence = () => sources(companyId, periodKey, transaction);
        const calculate = async (input) => {
          const employees = await staff();
          const result = run(
            periodKey,
            input,
            employees.map((e) => e.id),
          );
          const records = await evidence();
          return {
            ...result,
            sourceHash: hash(
              records,
              employees.map((e) => e.toJSON()),
            ),
            conflicts: reconcile(input, employees, records, periodKey),
          };
        };
        if (action === 'review') {
          const versions = finals
            .map((e) => {
              const { rows, ...meta } = e.payload;
              return {
                ...meta,
                id: e.id,
                actor: e.actor,
                issuedAt: e.issuedAt,
                rows: rows
                  .filter((r) => !own || r.employeeId === user.employeeId)
                  .map((r) => {
                    const confirmations = payments
                      .filter((p) => p.payload.version === e.id && p.payload.employeeId === r.employeeId)
                      .map((p) => ({
                        amount: p.payload.amount,
                        date: p.payload.date,
                        method: p.payload.method,
                        ...(!own && { reference: p.payload.reference }),
                      }));
                    const state = payment(r, confirmations);
                    const instruction = pending.find(
                      (p) => p.payload.version === e.id && p.payload.employeeId === r.employeeId,
                    );
                    if (instruction) {
                      state.status = 'Dalam proses';
                      if (!own) state.instruction = instruction.payload;
                    }
                    return { ...r, payment: state };
                  }),
                ...(own && { total: undefined, bonus: undefined, reason: undefined, approval: undefined }),
              };
            })
            .filter((v) => v.rows.length);
          if (own) return { versions, own: true, hasCurrent: !!latest && versions.at(-1)?.id === latest.id };
          const legacy = [];
          for (const model of [db.PayrollSnapshot, db.PayslipArchive]) {
            for (const item of await model.findAll({ where, transaction })) {
              const amount = item.payload?.takeHomePay;
              legacy.push({
                id: item.id,
                employeeId: item.employeeId,
                source: model.name,
                amount,
                issue:
                  Number.isSafeInteger(amount) && amount >= 0
                    ? 'Periksa kelayakan dan bukti bayar'
                    : 'Nominal takeHomePay tidak valid',
              });
            }
          }
          for (const item of legacy) {
            const other = legacy.filter((x) => x !== item && x.employeeId === item.employeeId);
            if (other.length)
              item.issue += other.some((x) => x.amount !== item.amount)
                ? ' · Nominal berbeda'
                : ' · Periksa duplikasi';
          }
          for (const item of legacy) delete item.amount;
          const lastInput = events.find((e) => e.id === latest?.payload.draftId)?.payload.input;
          return {
            versions,
            hr,
            finance,
            legacy,
            evidence: await evidence(),
            lastInput,
            employees: await staff(),
            draft: draft && { id: draft.id, actor: draft.actor, ...draft.payload },
          };
        }
        if (action === 'print') {
          const v = finals.find((e) => e.id === body.version);
          allow(v && v.payload.rows.some((r) => r.employeeId === body.employeeId));
          await add('print', { version: v.id, employeeId: body.employeeId });
          return { logged: true };
        }
        allow(!own);
        if (action === 'calculate') {
          allow(req.can('payroll',draft || latest ? 'update':'create'));
          check(body.save === undefined || typeof body.save === 'boolean', 'Status simpan tidak valid');
          const result = await calculate(body.input);
          if (!body.save) return result;
          check(
            !payments.length && !pending.length,
            'Rekonsiliasi pembayaran terdahulu diperlukan sebelum koreksi',
          );
          const reason = required(body.reason, 'Alasan penyimpanan atau koreksi');
          const token = hash(companyId, periodKey, sub, 'draft', required(body.requestId, 'ID permintaan'));
          if (draft?.token === token) {
            check(
              draft.payload.reason === reason && isDeepStrictEqual(draft.payload.input, body.input),
              'Isi permintaan berubah',
            );
            return { id: draft.id };
          }
          check(body.previous === (draft?.id || latest?.id || 0), 'Draf berubah. Muat ulang.');
          const event = await add('draft', { input: body.input, result, reason }, token);
          return { id: event.id };
        }
        if (action === 'approve') {
          check(draft && draft.id === body.draftId, 'Draf tidak tersedia atau telah berubah');
          allow(draft.actor !== sub);
          check(
            !payments.length && !pending.length,
            'Rekonsiliasi pembayaran terdahulu diperlukan sebelum koreksi',
          );
          const result = await calculate(draft.payload.input);
          check(
            isDeepStrictEqual(result, draft.payload.result),
            'Sumber atau hasil berubah. HR perlu memeriksa ulang.',
          );
          check(result.rows.length, 'Tidak ada peserta reguler');
          const { conflicts, sourceHash, ...approved } = result;
          const event = await add('final', {
            ...approved,
            company: company.toJSON(),
            draftId: draft.id,
            approval: draft.payload.input.approval,
            reason: draft.payload.reason,
            version: finals.length + 1,
          });
          return { id: event.id };
        }
        const reference = required(body.reference, 'Referensi transaksi');
        check(
          body.instruction === undefined || typeof body.instruction === 'boolean',
          'Tahap pembayaran tidak valid',
        );
        const kind = body.instruction === true ? 'instruction' : 'payment';
        const token = hash(companyId, kind, reference);
        const today = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Jakarta' }).format(new Date());
        check(date(body.date) <= today, 'Tanggal transaksi belum terjadi');
        const payload = {
          version: body.version,
          employeeId: body.employeeId,
          reference,
          method: required(body.method, 'Metode'),
          amount: money(body.amount, 'Pembayaran'),
          date: date(body.date),
        };
        const prior = await db.PayrollEvent.findOne({ where: { token }, transaction });
        if (prior) {
          check(
            prior.periodKey === periodKey &&
              Object.keys(payload).every((k) => payload[k] === prior.payload[k]),
            'Referensi transaksi berbeda isi',
          );
          return { id: prior.id };
        }
        check(latest && latest.id === body.version && !draft, 'Versi tidak aktif atau sedang dikoreksi');
        const row = latest.payload.rows.find((r) => r.employeeId === body.employeeId);
        check(row && payload.amount > 0, 'Periksa penerima dan nominal');
        const open = pending.find((p) => p.payload.employeeId === row.employeeId);
        if (open)
          check(
            kind === 'payment' &&
              open.payload.reference === reference &&
              open.payload.amount === payload.amount &&
              open.payload.method === payload.method &&
              open.payload.date <= payload.date,
            'Cocokkan instruksi yang masih dalam proses',
          );
        const instruction = await db.PayrollEvent.findOne({
          where: { token: hash(companyId, 'instruction', reference) },
          transaction,
        });
        if (instruction) check(open?.id === instruction.id, 'Referensi instruksi telah digunakan');
        if (kind === 'instruction')
          check(
            !(await db.PayrollEvent.findOne({
              where: { token: hash(companyId, 'payment', reference) },
              transaction,
            })),
            'Transaksi telah dikonfirmasi',
          );
        payment(row, [
          ...payments.map((p) => p.payload).filter((p) => p.employeeId === row.employeeId),
          payload,
        ]);
        const event = await add(kind, payload, token);
        return { id: event.id };
      });
      res.json({ ok: true, data });
    } catch (e) {
      if ([403, 422].includes(e.status))
        return res.status(e.status).json({ ok: false, error: { message: e.message } });
      next(e);
    }
  };
}
for (const action of ['access', 'review', 'calculate', 'approve', 'payments', 'print'])
  exports[action] = endpoint(action);
