/**
 * OpenAPI 3.0 specification for the Attendance Calculator backend.
 *
 * Served via swagger-ui-express:
 *   - UI   : GET /api-docs
 *   - JSON : GET /api-docs.json
 *
 * The spec is generated from a static object (not JSDoc scanning) so it
 * stays accurate without annotating every route file. When adding a new
 * endpoint, add the path entry here following the existing pattern.
 */
const swaggerJSDoc = require('swagger-jsdoc');

const swaggerDefinition = {
  openapi: '3.0.3',
  info: {
    title: 'Attendance Calculator API — CV. SUA UNTUNG ABADI',
    version: '1.0.0',
    description: [
      'Backend for Attendance Calculator (Express + MySQL2 + Sequelize + bcrypt + multer + R2).',
      '',
      'Base URL: `/api/v1`. All responses use the envelope `{ ok: true, data, meta }`',
      'or `{ ok: false, error: { code, message, details } }`.',
      '',
      'Web clients send `X-Attendance-Client: web` with credentials. Login and refresh set an HttpOnly accessToken cookie.',
      'API clients can use `Authorization: Bearer <accessToken>`. Refresh via HttpOnly',
      '`refreshToken` cookie. Send `companyId` as query/body or `x-company-id` header',
      'for company-scoped endpoints.',
    ].join('\n'),
  },
  servers: [
    { url: 'http://localhost:3000/api/v1', description: 'Local dev' },
    { url: '/api/v1', description: 'Same-origin (proxied)' },
  ],
  tags: [
    { name: 'Health', description: 'Health checks' },
    { name: 'Auth', description: 'bcrypt + JWT login, refresh, session' },
    { name: 'Users', description: 'User accounts linked to employees (email integrated with employees.email). Writes ADMIN only, read ADMIN/HR' },
    { name: 'Companies', description: 'Multi-company master' },
    { name: 'Employees', description: 'Employee registry + xlsx import' },
    { name: 'Attendance', description: 'Upload pipeline, periods, records, manual overrides' },
    { name: 'PhotoAttendance', description: 'Selfie + GPS check-in/out with geofence, admin verification queue' },
    { name: 'Cards', description: 'Yellow/red card overrides' },
    { name: 'Settings', description: 'Per-company app settings' },
    { name: 'Departments', description: 'Departments master' },
    { name: 'ContractTypes', description: 'Contract types master' },
    { name: 'PositionAllowances', description: 'Position allowances' },
    { name: 'PayrollComponents', description: 'Payroll component definitions' },
    { name: 'Payroll', description: 'Calculate, snapshots, payslip archives' },
    { name: 'THR', description: 'THR settings, calculation, adjustments, payments' },
    { name: 'KPI', description: 'KPI masters, config, scores, evaluation' },
    { name: 'Discipline', description: 'Discipline / sanction records' },
    { name: 'Leave', description: 'Leave requests (CUTI/SAKIT/IZIN)' },
    { name: 'Points', description: 'Point ledger (penalty/reward)' },
    { name: 'Evaluations', description: 'Probation evaluations' },
    { name: 'SOP', description: 'SOP catalog' },
    { name: 'Regulations', description: 'Per-company regulation HTML' },
    { name: 'Analytics', description: 'Aggregates over attendance records' },
    { name: 'Backup', description: 'Full export / transactional import' },
  ],
  components: {
    securitySchemes: {
      webSession:{type:'apiKey',in:'cookie',name:'accessToken'},
      webClient:{type:'apiKey',in:'header',name:'X-Attendance-Client',description:'web'},
      bearerAuth: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
    },
    parameters: {
      CompanyIdQuery: {
        in: 'query', name: 'companyId', schema: { type: 'string' },
        description: 'Must match the authenticated account’s active company.',
      },
      CompanyIdHeader: {
        in: 'header', name: 'x-company-id', schema: { type: 'string' },
        description: 'Alternative company scope header.',
      },
      PeriodKeyQuery: {
        in: 'query', name: 'periodKey', schema: { type: 'string' },
        description: 'Period filter: `YYYY-MM`, `DAY_YYYY-MM-DD`, `YEAR_YYYY`, `WEEK_...`, `PRESET_...`, or `ALL`.',
      },
      PageQuery: { in: 'query', name: 'page', schema: { type: 'integer', default: 1 } },
      LimitQuery: { in: 'query', name: 'limit', schema: { type: 'integer', default: 20 } },
    },
    schemas: {
      Envelope: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', example: true },
          data: { type: 'object', description: 'Payload (shape varies per endpoint).' },
          meta: { type: 'object', description: 'Pagination / extra meta.' },
        },
      },
      ErrorEnvelope: {
        type: 'object',
        properties: {
          ok: { type: 'boolean', example: false },
          error: {
            type: 'object',
            properties: {
              code: { type: 'string', example: 'VALIDATION_ERROR' },
              message: { type: 'string', example: 'Validasi gagal' },
              details: { type: 'array', items: { type: 'object' } },
            },
          },
        },
      },
      User: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          username: { type: 'string' },
          email: { type: 'string' },
          displayName: { type: 'string' },
          role: { type: 'string', enum: ['ADMIN', 'HR', 'MANAGER', 'STAFF'] },
          activeCompanyId: { type: 'string' },
          employeeId: { type: 'string', description: 'Linked employees.id — email must match employees.email' },
        },
      },
      Company: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          name: { type: 'string' },
          phone: { type: 'string' },
          address: { type: 'string' },
          email: { type: 'string' },
          logo: { type: 'string', description: 'R2 URL' },
          isDefault: { type: 'boolean' },
        },
      },
      Employee: {
        type: 'object',
        properties: {
          id: { type: 'string', example: 'EMP-0001' },
          companyId: { type: 'string' },
          fullName: { type: 'string' },
          attendanceAliases: { type: 'array', items: { type: 'string' } },
          department: { type: 'string', example: 'WAREHOUSE' },
          jobTitle: { type: 'string', example: 'Staf' },
          email: { type: 'string' },
          phone: { type: 'string' },
          emergencyContact: { type: 'string', nullable: true },
          birthPlace: { type: 'string' },
          birthDate: { type: 'string', format: 'date', nullable: true },
          joinDate: { type: 'string', format: 'date', nullable: true },
          contractEndDate: { type: 'string', format: 'date', nullable: true },
          employmentStatus: { type: 'string', example: 'Active' },
          wfhEnabled: { type: 'boolean' },
          baseSalary: { type: 'number', example: 1755000 },
          dailySalary: { type: 'number', example: 85000 },
          overtimeRate: { type: 'number', deprecated: true, description:'Legacy only. Overtime is computed per day.' },
          probationPkwtt: { type:'boolean', description:'Verified PKWTT for probation' },
          allowance: { type: 'number' },
          payrollType: { type: 'string', example: 'Monthly' },
          photo: { type: 'string' },
          notes: { type: 'string' },
        },
      },
      AttendancePeriod: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          companyId: { type: 'string' },
          key: { type: 'string', example: '2026-07' },
          label: { type: 'string', example: 'Juli 2026' },
          fileName: { type: 'string' },
          fileUrl: { type: 'string' },
          periodStart: { type: 'string', format: 'date' },
          periodEnd: { type: 'string', format: 'date' },
          uploadedBy: { type: 'string' },
        },
      },
      AttendanceRecord: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          periodId: { type: 'string' },
          companyId: { type: 'string' },
          employeeId: { type: 'string' },
          date: { type: 'string', format: 'date' },
          checkIn: { type: 'string', example: '09:00' },
          checkOut: { type: 'string', example: '18:00' },
          rawTimestamps: { type: 'array', items: { type: 'string' } },
          status: { type: 'string', example: 'Hadir' },
          dataStatus: { type: 'string', example: 'No Data' },
          isManualOverride: { type: 'boolean' },
          manualReason: { type: 'string' },
        },
      },
      PhotoCheckin: {
        type: 'object',
        properties: {
          id: { type: 'string', format: 'uuid' },
          companyId: { type: 'string' },
          employeeId: { type: 'string' },
          employeeName: { type: 'string' },
          type: { type: 'string', enum: ['CHECK_IN', 'CHECK_OUT'] },
          date: { type: 'string', format: 'date' },
          time: { type: 'string', example: '08:55' },
          photoUrl: { type: 'string', nullable: true, description: 'Browser-accessible photo URL. Signed R2 links expire after one hour. Null when no photo is available.' },
          latitude: { type: 'number' },
          longitude: { type: 'number' },
          distanceMeters: { type: 'integer', description: 'Haversine distance to office (null when office unset).' },
          insideGeofence: { type: 'boolean' },
          status: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] },
          submittedBy: { type: 'string' },
          verifiedBy: { type: 'string' },
          verifiedAt: { type: 'string', format: 'date-time' },
          verifyNote: { type: 'string' },
          note: { type: 'string' },
        },
      },
      Leave: {
        type: 'object',
        properties: {
          employeeId: { type: 'string' },
          employeeName: { type: 'string' },
          type: { type: 'string', enum: ['CUTI', 'SAKIT', 'IZIN'] },
          startDate: { type: 'string', format: 'date' },
          endDate: { type: 'string', format: 'date' },
          paidType: { type: 'string', enum: ['PAID', 'UNPAID'], default: 'PAID' },
          reason: { type: 'string' },
          attachment: { type: 'string', description: 'R2 URL (or multipart `attachment` file on create).' },
          status: { type: 'string', enum: ['APPROVED', 'PENDING', 'REJECTED'] },
        },
      },
      Discipline: {
        type: 'object',
        properties: {
          employeeId: { type: 'string' },
          employeeName: { type: 'string' },
          date: { type: 'string', format: 'date' },
          violationType: { type: 'string' },
          severity: { type: 'string', enum: ['Ringan', 'Sedang', 'Berat'] },
          cardType: { type: 'string' },
          description: { type: 'string' },
          status: { type: 'string', enum: ['Aktif', 'Selesai', 'Kedaluwarsa'] },
          resolvedDate: { type: 'string', format: 'date' },
        },
      },
      PointTransaction: {
        type: 'object',
        properties: {
          employeeId: { type: 'string' },
          employeeName: { type: 'string' },
          type: { type: 'string', enum: ['penalty', 'reward'] },
          masterId: { type: 'string' },
          name: { type: 'string' },
          point: { type: 'integer' },
          category: { type: 'string' },
          cardType: { type: 'string', enum: ['yellow', 'red'] },
          description: { type: 'string' },
          date: { type: 'string', format: 'date' },
        },
      },
      KpiMaster: {
        type: 'object',
        properties: {
          id: { type: 'string' },
          department: { type: 'string' },
          jobTitle: { type: 'string' },
          name: { type: 'string' },
          description: { type: 'string' },
          target: { type: 'number' },
          unit: { type: 'string' },
          weight: { type: 'number' },
          assessmentMethod: { type: 'string' },
          dataSource: { type: 'string' },
          status: { type: 'string' },
        },
      },
      KpiScore: {
        type: 'object',
        required: ['employeeId', 'periodKey', 'kpiId'],
        properties: {
          employeeId: { type: 'string' },
          periodKey: { type: 'string', example: '2026-07', description: 'YYYY-MM (DAY_ prefix auto-normalized to month).' },
          kpiId: { type: 'string' },
          actualValue: { type: 'number' },
          scorePoin: { type: 'number' },
          isCustom: { type: 'boolean' },
          customMeta: { type: 'object' },
          companyId: { type: 'string' },
        },
      },
    },
  },
  paths: {
    // ── Health ──────────────────────────────────────────────
    '/health': {
      get: {
        tags: ['Health'], summary: 'Health check (root)',
        security: [],
        responses: { 200: { description: 'OK' } },
      },
    },
    // ── Auth ────────────────────────────────────────────────
    '/auth/register': {
      post: {
        tags: ['Auth'], summary: 'Create user (bootstrap)',
        description: 'Requires ADMIN. Body: username*, password* (min 3), email, displayName, role, activeCompanyId.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['username', 'password'],
                properties: {
                  username: { type: 'string' }, email: { type: 'string' },
                  password: { type: 'string' }, displayName: { type: 'string' },
                  role: { type: 'string', enum: ['ADMIN', 'HR', 'MANAGER', 'STAFF'] },
                  activeCompanyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Created → { user }' },
          400: { description: 'VALIDATION_ERROR' },
          401: { description: 'NO_TOKEN / FORBIDDEN' },
        },
      },
    },
    '/auth/login': {
      post: {
        tags: ['Auth'], summary: 'Login (username OR email) → accessToken + httpOnly refresh cookie',
        security: [],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['password'],
                properties: {
                  username: { type: 'string', description: 'Username atau email — salah satu dari username/email wajib diisi.' },
                  email: { type: 'string', description: 'Alternatif dari username.' },
                  password: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          200: { description: 'Returns user and faceEnrollmentRequired. Web clients receive authenticated and session cookies. Other clients receive accessToken.' },
          400: { description: 'VALIDATION_ERROR' },
          401: { description: 'INVALID_CREDENTIALS' },
          429: { description: 'RATE_LIMIT (20/min)' },
        },
      },
    },
    '/auth/refresh': {
      post: {
        tags: ['Auth'], summary: 'Rotate access token via refresh cookie/body',
        security: [],
        requestBody: {
          content: {
            'application/json': {
              schema: { type: 'object', properties: { refreshToken: { type: 'string', description: 'Fallback if cookie absent.' } } },
            },
          },
        },
        responses: {
          200: { description: 'Refreshed session, user and faceEnrollmentRequired.' },
          401: { description: 'NO_REFRESH / EXPIRED' },
        },
      },
    },
    '/auth/logout': {
      post: {
        tags: ['Auth'], summary: 'Logout (revoke session, clear cookie)',
        security: [],
        responses: { 200: { description: 'OK → { message }' } },
      },
    },
    '/auth/me': {
      get: {
        tags: ['Auth'], summary: 'Current user',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'Returns user and faceEnrollmentRequired. When true, prompt for one-time registration when the employee starts photo attendance.', content: {
          'application/json': { example: { ok: true, data: {
            user: { id: 'user-1', employeeId: 'EMP-2', role: 'STAFF' }, faceEnrollmentRequired: true,
          } } },
        } }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['Auth'], summary: 'Update displayName / password (needs currentPassword)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { displayName: { type: 'string' }, password: { type: 'string' }, currentPassword: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { user }' }, 401: { description: 'INVALID_CREDENTIALS' } },
      },
    },
    // ── Users ─────────────────────────────────────────────
    '/users': {
      get: {
        tags: ['Users'], summary: 'List users + search + pagination (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'query', name: 'q', schema: { type: 'string' }, description: 'Search username/displayName/email.' },
          { in: 'query', name: 'role', schema: { type: 'string', enum: ['ADMIN', 'HR', 'MANAGER', 'STAFF'] } },
          { in: 'query', name: 'companyId', schema: { type: 'string' }, description: 'Filter by activeCompanyId.' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: { 200: { description: 'OK → { users }, meta { page, limit, total }' } },
      },
      post: {
        tags: ['Users'], summary: 'Create user linked to employee (ADMIN)',
        description: 'employeeId* required. Email is integrated with employees.email: omit `email` to inherit it, or send one that matches — otherwise 400 EMAIL_MISMATCH. displayName defaults to employee fullName, activeCompanyId defaults to employee company.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['username', 'password', 'employeeId'],
                properties: {
                  username: { type: 'string' }, password: { type: 'string' },
                  email: { type: 'string' }, displayName: { type: 'string' },
                  role: { type: 'string', enum: ['ADMIN', 'HR', 'MANAGER', 'STAFF'] },
                  activeCompanyId: { type: 'string' }, employeeId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Created → { user }' },
          400: { description: 'EMAIL_MISMATCH / EMAIL_REQUIRED' },
          404: { description: 'EMPLOYEE_NOT_FOUND / COMPANY_NOT_FOUND' },
          409: { description: 'USERNAME_EXISTS / EMAIL_EXISTS / EMPLOYEE_ALREADY_LINKED' },
        },
      },
    },
    '/users/{id}': {
      get: {
        tags: ['Users'], summary: 'User detail incl. linked employee (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { user }' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['Users'], summary: 'Update user (ADMIN). Email change must stay in sync with linked employee email',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  displayName: { type: 'string' }, email: { type: 'string' },
                  role: { type: 'string', enum: ['ADMIN', 'HR', 'MANAGER', 'STAFF'] },
                  activeCompanyId: { type: 'string' }, employeeId: { type: 'string' },
                  password: { type: 'string', description: 'Admin reset (no current password needed).' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { user }' }, 400: { description: 'EMAIL_MISMATCH / CANNOT_DEMOTE_SELF' } },
      },
      delete: {
        tags: ['Users'], summary: 'Delete user, revoke sessions (ADMIN, not self, not last ADMIN)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' }, 400: { description: 'CANNOT_DELETE_SELF / LAST_ADMIN' } },
      },
    },
    '/users/{id}/reset-password': {
      post: {
        tags: ['Users'], summary: 'Reset password + revoke sessions (ADMIN)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: { type: 'object', required: ['newPassword'], properties: { newPassword: { type: 'string' } } },
            },
          },
        },
        responses: { 200: { description: 'OK → { message }' }, 404: { description: 'NOT_FOUND' } },
      },
    },
    // ── Companies ───────────────────────────────────────────
    '/companies': {
      get: {
        tags: ['Companies'], summary: 'List companies',
        security: [{ bearerAuth: [] }],
        responses: { 200: { description: 'OK → { companies }' } },
      },
      post: {
        tags: ['Companies'], summary: 'Create company (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['name'],
                properties: {
                  name: { type: 'string' }, phone: { type: 'string' },
                  address: { type: 'string' }, email: { type: 'string' },
                  logo: { type: 'string' }, isDefault: { type: 'boolean' },
                  companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Created → { company }' }, 403: { description: 'FORBIDDEN' } },
      },
    },
    '/companies/recap': {
      get:{tags:['Companies'],summary:'Combined attendance for unrestricted ADMIN/HR',
        security:[{bearerAuth:[]},{webSession:[],webClient:[]}],
        parameters:[{in:'query',name:'periodKey',required:true,schema:{type:'string',example:'2026-12'}}],
        responses:{200:{description:'data.rows contains id, name, active, covered, days and reviews'},403:{description:'Restricted account'}}},
    },
    '/companies/{id}': {
      get: {
        tags: ['Companies'], summary: 'Company detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { company }' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['Companies'], summary: 'Update company (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Company' } } } },
        responses: { 200: { description: 'OK → { company }' } },
      },
      delete: {
        tags: ['Companies'], summary: 'Delete company (ADMIN, blocked if last)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/companies/{id}/activate': {
      post: {
        tags: ['Companies'], summary: 'Set active company for current user',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { user/activeCompany }' } },
      },
    },
    '/companies/{id}/logo': {
      post: {
        tags: ['Companies'], summary: 'Upload company logo (ADMIN/HR, multipart → R2)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: { type: 'object', properties: { logo: { type: 'string', format: 'binary' } } },
            },
          },
        },
        responses: { 200: { description: 'OK → { company/logoUrl }' } },
      },
    },
    // ── Employees ───────────────────────────────────────────
    '/employees': {
      get: {
        tags: ['Employees'], summary: 'List + search + pagination',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'q', schema: { type: 'string' }, description: 'Search fullName/id/email.' },
          { in: 'query', name: 'status', schema: { type: 'string' }, description: 'employmentStatus filter.' },
          { in: 'query', name: 'department', schema: { type: 'string' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: { 200: { description: 'OK → { employees }, meta { page, limit, total }' } },
      },
      post: {
        tags: ['Employees'], summary: 'Create employee (ADMIN/HR, auto EMP-XXXX)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/Employee' } } },
        },
        responses: { 201: { description: 'Created → { employee }' }, 409: { description: 'DUPLICATE id' } },
      },
    },
    '/employees/import': {
      post: {
        tags: ['Employees'], summary: 'Bulk import from .xlsx (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object', required: ['file'],
                properties: { file: { type: 'string', format: 'binary' }, companyId: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { imported, totalRows }' }, 400: { description: 'NO_FILE / PARSE_ERROR / NO_DATA' } },
      },
    },
    '/employees/data-review': {
      get:{tags:['Employees'],summary:'Review roster, accounts, payroll and master data',security:[{bearerAuth:[]},{webSession:[],webClient:[]}],
        responses:{200:{description:'data.flags contains source and reason'}}},
    },
    '/employees/{id}/transfers': {
      parameters:[{in:'path',name:'id',required:true,schema:{type:'string'}}],
      get:{tags:['Employees'],summary:'Placement history involving the active company',security:[{bearerAuth:[]},{webSession:[],webClient:[]}],
        responses:{200:{description:'data.transfers sorted by effective date'}}},
      post:{tags:['Employees'],summary:'Move an employee today or later (WIB), unrestricted ADMIN/HR',security:[{bearerAuth:[]},{webSession:[],webClient:[]}],
        requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['toCompanyId','effectiveDate'],properties:{
          toCompanyId:{type:'string'},effectiveDate:{type:'string',format:'date'}}}}}},
        responses:{201:{description:'data.transfer with appliedAt or null if scheduled'},422:{description:'Invalid placement or date'}}},
    },
    '/employees/{id}': {
      get: {
        tags: ['Employees'], summary: 'Employee detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { employee }' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['Employees'], summary: 'Update employee (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Employee' } } } },
        responses: { 200: { description: 'OK → { employee }' } },
      },
      delete: {
        tags: ['Employees'], summary: 'Hard delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/employees/{id}/resign': {
      post: {
        tags: ['Employees'], summary: 'Mark Resigned (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { employee }' } },
      },
    },
    '/employees/{id}/reactivate': {
      post: {
        tags: ['Employees'], summary: 'Re-activate (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { employee }' } },
      },
    },
    '/employees/{id}/evaluations': {
      get: {
        tags: ['Employees'], summary: 'Evaluations alias for employee',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { evaluations }' } },
      },
    },
    // ── Attendance ──────────────────────────────────────────
    '/attendance/upload': {
      post: {
        tags: ['Attendance'], summary: 'Upload .xlsx → parse, upsert period+records, R2 (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object', required: ['file'],
                properties: { file: { type: 'string', format: 'binary' }, companyId: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          200: { description: 'OK → { periodKey, label, employeeCount, recordCount, warnings, fileUrl, period }' },
          400: { description: 'NO_FILE / PARSE_ERROR / VALIDATION_ERROR' },
          429: { description: 'RATE_LIMIT (20/hour)' },
        },
      },
    },
    '/attendance/periods': {
      get: {
        tags: ['Attendance'], summary: 'List periods (deduped, newest first)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { periods[] }' } },
      },
    },
    '/attendance/periods/{key}': {
      get: {
        tags: ['Attendance'], summary: 'Period detail + records (supports DAY_ prefix → month, filter query)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'key', required: true, schema: { type: 'string' }, description: 'YYYY-MM or DAY_YYYY-MM-DD.' },
          { $ref: '#/components/parameters/CompanyIdQuery' },
        ],
        responses: { 200: { description: 'OK → { period, records, filter }' }, 404: { description: 'PERIOD_NOT_FOUND' } },
      },
      delete: {
        tags: ['Attendance'], summary: 'Delete period + cascade records (ADMIN/HR, YYYY-MM only)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'key', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
        ],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/attendance/periods/{key}/summary': {
      get: {
        tags: ['Attendance'], summary: 'Server summary incl. Telat/Lembur totals per employee (unified period filter: periodKey/type/date/range/year/preset)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'key', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
          { in: 'query', name: 'type', schema: { type: 'string', enum: ['MONTH', 'DAY', 'WEEK', 'YEAR', 'PRESET'] } },
          { in: 'query', name: 'date', schema: { type: 'string' } },
          { in: 'query', name: 'startDate', schema: { type: 'string' } },
          { in: 'query', name: 'endDate', schema: { type: 'string' } },
          { in: 'query', name: 'year', schema: { type: 'integer' } },
          { in: 'query', name: 'preset', schema: { type: 'string', enum: ['YESTERDAY', 'LAST_7_DAYS', 'LAST_30_DAYS', 'LAST_3_MONTHS', 'LAST_6_MONTHS'] } },
          { in: 'query', name: 'dateFrom', schema: { type: 'string' } },
          { in: 'query', name: 'dateTo', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { summary, period, recordsCount, filter }' }, 404: { description: 'PERIOD_NOT_FOUND' } },
      },
    },
    '/attendance/periods/{key}/activate': {
      patch: {
        tags: ['Attendance'], summary: 'Set app_settings.active_period_key',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'key', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { companyId: { type: 'string' } } } } } },
        responses: { 200: { description: 'OK → { activePeriodKey, parsed }' } },
      },
    },
    '/attendance/records': {
      get: {
        tags: ['Attendance'], summary: 'Flat records query (periodKey/employeeId/department/date range, paged)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { in: 'query', name: 'department', schema: { type: 'string' } },
          { in: 'query', name: 'dateFrom', schema: { type: 'string' } },
          { in: 'query', name: 'dateTo', schema: { type: 'string' } },
          { in: 'query', name: 'limit', schema: { type: 'integer', default: 100 } },
          { in: 'query', name: 'offset', schema: { type: 'integer', default: 0 } },
        ],
        responses: { 200: { description: 'OK → { records, total, limit, offset, filter }' } },
      },
    },
    '/attendance/period-options': {
      get: {
        tags: ['Attendance'], summary: 'Light { value, label, key } options for pickers',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { options[] }' } },
      },
    },
    '/attendance/manual-override': {
      post: {
        tags: ['Attendance'], summary: 'Create manual check-in/out override (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['empName', 'date'],
                properties: {
                  empName: { type: 'string' }, date: { type: 'string', format: 'date' },
                  checkIn: { type: 'string' }, checkOut: { type: 'string' },
                  reason: { type: 'string' }, rawIn: { type: 'string' }, rawOut: { type: 'string' },
                  companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { override }' } },
      },
      delete: {
        tags: ['Attendance'], summary: 'Revert override { empName, date } (ADMIN/HR, query or body)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'query', name: 'empName', schema: { type: 'string' } },
          { in: 'query', name: 'date', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/attendance/manual-overrides': {
      get: {
        tags: ['Attendance'], summary: 'List overrides (period-filtered)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }, { $ref: '#/components/parameters/PeriodKeyQuery' }],
        responses: { 200: { description: 'OK → { overrides, filter }' } },
      },
    },
    '/attendance/upload-logs': {
      get: {
        tags: ['Attendance'], summary: 'Upload audit logs (latest 100)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { logs }' } },
      },
    },
    '/attendance/upload-logs/{id}': {
      delete: {
        tags: ['Attendance'], summary: 'Delete upload log (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    // ── Photo attendance (selfie verification + GPS) ────
    '/attendance/face-enrollment': {
      post: {
        tags: ['PhotoAttendance'], summary: 'Register the signed-in employee’s face for first-time photo attendance',
        description: 'Only for a linked employee who needs enrollment. Request an ENROLL challenge and submit three live frames in order. The server stores a face template and replay digest. No GPS, attendance entry or photo storage.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'multipart/form-data': { schema: {
            type: 'object', required: ['challengeId', 'photo', 'turns'],
            properties: {
              challengeId: { type: 'string', format: 'uuid' },
              photo: { type: 'string', format: 'binary', description: 'Forward-facing photo, at most 2 MB' },
              turns: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', format: 'binary' },
                description: 'Repeat twice, firstTurn followed by the opposite direction, at most 2 MB each.' },
            },
          } } },
        },
        responses: {
          201: { description: 'Enrollment completed.', content: {
            'application/json': { example: { ok: true, data: { faceEnrollmentRequired: false } } },
          } },
          400: { description: 'PHOTO_REQUIRED / LIVENESS_REQUIRED / INVALID_PHOTO' },
          403: { description: 'ENROLLMENT_FORBIDDEN / FORBIDDEN' },
          409: { description: 'ENROLLMENT_CHANGED. Refresh the session state.' },
          413: { description: 'FILE_TOO_LARGE' },
          422: { description: 'LIVENESS_EXPIRED / LIVENESS_MOTION / LIVENESS_FAILED / FACE_NOT_FOUND / MULTIPLE_FACES / FACE_MISMATCH / INVALID_PHOTO' },
          429: { description: 'RATE_LIMIT (15/hour per user)' },
          503: { description: 'FACE_VERIFICATION_UNAVAILABLE' },
        },
      },
    },
    '/attendance/face-enrollment/{employeeId}': {
      get: {
        tags: ['PhotoAttendance'], summary: 'Read employee enrollment status (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } }],
        responses: {
          200: { description: 'enrollment is null until the first successful registration. No face template is returned.', content: {
            'application/json': { example: { ok: true, data: { enrollment: {
              id: '1a42aa51-e9e7-40d9-8e18-49ba507871b3', enrolledAt: '2026-12-29T01:00:00.000Z',
            } } } },
          } },
          403: { description: 'FORBIDDEN' },
        },
      },
    },
    '/attendance/face-enrollment/{employeeId}/{id}': {
      delete: {
        tags: ['PhotoAttendance'], summary: 'Reset a specific enrollment and cancel challenges (ADMIN/HR)',
        description: 'Verify employee identity before resetting. Attendance history is preserved.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { in: 'path', name: 'id', required: true, schema: { type: 'string', format: 'uuid' } },
        ],
        responses: {
          200: { description: 'The employee must enroll the next time they start photo attendance.', content: {
            'application/json': { example: { ok: true, data: { enrollment: null } } },
          } },
          403: { description: 'FORBIDDEN' },
          409: { description: 'ENROLLMENT_CHANGED' },
        },
      },
    },
    '/attendance/liveness-challenge': {
      post: {
        tags: ['PhotoAttendance'], summary: 'Start a one-time camera challenge',
        description: 'Bound to session, active company, employee, enrollment and type for 90 seconds. Only the employee’s linked account may register the first face. Use an unmirrored front-facing frame, then turn to the employee’s firstTurn side and then the opposite side. Only the preview should be mirrored.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: {
            type: 'object', required: ['type'],
            properties: {
              type: { type: 'string', enum: ['ENROLL', 'CHECK_IN', 'CHECK_OUT'] },
              employeeId: { type: 'string', description: 'Defaults to linked employee. Only ADMIN/HR may choose another employee.' },
            },
          } } },
        },
        responses: {
          200: { description: 'Capture three frames for face-enrollment (ENROLL) or photo-checkin (CHECK_IN and CHECK_OUT).', content: {
            'application/json': { example: { ok: true, data: {
              challengeId: '45ecbd42-98f0-44cd-b9e1-64cdcaab61a4', firstTurn: 'LEFT', ttlSeconds: 90,
            } } },
          } },
          400: { description: 'VALIDATION_ERROR' },
          403: { description: 'ACCOUNT_NOT_LINKED / FORBIDDEN / ENROLLMENT_REQUIRED / ENROLLMENT_FORBIDDEN' },
          404: { description: 'EMPLOYEE_NOT_FOUND' },
          409: { description: 'ENROLLMENT_CHANGED. Employee already registered.' },
          429: { description: 'RATE_LIMIT (60/hour per user)' },
        },
      },
    },
    '/attendance/photo-checkin': {
      post: {
        tags: ['PhotoAttendance'], summary: 'Verify and record a selfie check-in or check-out with GPS',
        description: 'Requires one-time enrollment before the first photo attendance. First POST /attendance/liveness-challenge with the intended attendance type. This endpoint cannot create or replace a face template. Both CHECK_IN and CHECK_OUT require three frames of one matching face, the requested turn order and local anti-spoof checks. Repeat the turns field twice in capture order. Start a new challenge after failure. Strict geofencing rejects submissions outside the configured radius. Other geofence warnings allow automatic approval after face verification. Rate limit 30/hour per user.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object', required: ['challengeId', 'photo', 'turns', 'latitude', 'longitude'],
                properties: {
                  challengeId: { type: 'string', format: 'uuid' },
                  photo: { type: 'string', format: 'binary', description: 'Forward-facing selfie, JPG/PNG/WebP up to 2 MB' },
                  turns: { type: 'array', minItems: 2, maxItems: 2, items: { type: 'string', format: 'binary' },
                    description: 'First turn then opposite turn. JPG/PNG/WebP up to 2 MB each. Processed in memory.' },
                  latitude: { type: 'number', example: -6.1754 },
                  longitude: { type: 'number', example: 106.8272 },
                  type: { type: 'string', enum: ['CHECK_IN', 'CHECK_OUT'] },
                  date: { type: 'string', example: '2026-09-16' },
                  employeeId: { type: 'string' }, note: { type: 'string' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: {
          201: { description: 'Created → { checkin (APPROVED), integrated: true, created { period, record }, geofence { distanceMeters, insideGeofence, radiusMeters }, warnings }' },
          400: { description: 'PHOTO_REQUIRED / LIVENESS_REQUIRED / INVALID_PHOTO / VALIDATION_ERROR' },
          403: { description: 'ACCOUNT_NOT_LINKED / FORBIDDEN / ENROLLMENT_REQUIRED' },
          409: { description: 'DUPLICATE_PENDING / ALREADY_CHECKED_IN / ENROLLMENT_CHANGED (request a fresh challenge)' },
          413: { description: 'FILE_TOO_LARGE (2 MB per frame)' },
          422: { description: 'LIVENESS_EXPIRED / LIVENESS_MOTION / LIVENESS_FAILED / LIVENESS_REPLAY / OUT_OF_GEOFENCE / INVALID_ENROLLMENT / INVALID_PHOTO / FACE_NOT_FOUND / MULTIPLE_FACES / FACE_MISMATCH' },
          429: { description: 'RATE_LIMIT (30/hour)' },
          503: { description: 'FACE_VERIFICATION_UNAVAILABLE. Retry shortly with a new challenge.' },
        },
      },
    },
    '/attendance/photo-checkins': {
      get: {
        tags: ['PhotoAttendance'], summary: 'Photo attendance submissions (?status=&type=&employeeId=&dateFrom=&dateTo=, paged; STAFF and MANAGER own only)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'status', schema: { type: 'string', enum: ['PENDING', 'APPROVED', 'REJECTED'] } },
          { in: 'query', name: 'type', schema: { type: 'string', enum: ['CHECK_IN', 'CHECK_OUT'] } },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { in: 'query', name: 'dateFrom', description: 'Inclusive attendance date in Asia/Jakarta', schema: { type: 'string', format: 'date' } },
          { in: 'query', name: 'dateTo', description: 'Inclusive attendance date in Asia/Jakarta', schema: { type: 'string', format: 'date' } },
          { $ref: '#/components/parameters/PageQuery' },
          { $ref: '#/components/parameters/LimitQuery' },
        ],
        responses: { 200: { description: 'OK → { checkins }, meta { page, limit, total }' }, 400: { description: 'Invalid or reversed attendance date range' } },
      },
    },
    '/attendance/photo-checkins/{id}': {
      get: {
        tags: ['PhotoAttendance'], summary: 'Photo check-in detail (STAFF and MANAGER own only)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { checkin }' }, 404: { description: 'NOT_FOUND' } },
      },
      delete: {
        tags: ['PhotoAttendance'], summary: 'Delete record (ADMIN/HR, R2 file retained)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/attendance/photo-checkins/{id}/verify': {
      post: {
        tags: ['PhotoAttendance'], summary: 'Admin verify APPROVED|REJECTED for legacy PENDING rows (ADMIN/HR)',
        description: 'Legacy endpoint: new submissions are auto-approved and no longer need verification. APPROVED auto-creates the YYYY-MM period + day row when missing (status follows xlsx rule: both sides Hadir/Valid, single side Data Tidak Lengkap), then sets checkIn/checkOut + override flag. REJECTED writes nothing to attendance tables.',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['decision'],
                properties: { decision: { type: 'string', enum: ['APPROVED', 'REJECTED'] }, note: { type: 'string' } },
              },
            },
          },
        },
        responses: {
          200: { description: 'OK → { checkin, integrated }' },
          409: { description: 'ALREADY_VERIFIED' },
        },
      },
    },
    // ── Cards ───────────────────────────────────────────────
    '/cards': {
      get: {
        tags: ['Cards'], summary: 'List employee cards',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { cards }' } },
      },
      post: {
        tags: ['Cards'], summary: 'Upsert card { employeeId/empName, yellow, red, note } (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  employeeId: { type: 'string' }, empName: { type: 'string' },
                  yellow: { type: 'integer' }, red: { type: 'integer' },
                  note: { type: 'string' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { card }' } },
      },
    },
    '/cards/{id}': {
      delete: {
        tags: ['Cards'], summary: 'Delete card (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    // ── Settings ────────────────────────────────────────────
    '/settings': {
      get: {
        tags: ['Settings'], summary: 'Load merged defaults + per-company app_settings',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { settings }' } },
      },
      put: {
        tags: ['Settings'], summary: 'Upsert settings (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  companyId: { type: 'string' },
                  bonusPerOrder: { type:'integer', minimum:0, example:60 },
                  rewardMedalBonus:{type:'integer',minimum:0},
                  payrollPolicy: {type:'object', properties:{
                    microSmall:{type:'boolean'}, minimumWage:{type:'integer',example:5729876},
                    minimumYear:{type:'integer',example:2026},shortDay:{type:'integer',minimum:-1,maximum:6,description:'Sunday 0, none -1'},
                    breakMinutes:{type:'integer',minimum:0,maximum:720},
                    bonusStatuses:{type:'array',items:{type:'string'},example:['KONTRAK','TETAP']}
                  }},
                  normalStart: { type: 'string', example: '09:00' },
                  normalEnd: { type: 'string', example: '18:00' },
                  latePenaltyPerMinute: { type: 'integer' },
                  holidayMultiplier: { type: 'number', example: 1.4 },
                  attendanceRadius: { type: 'integer' },
                },
                description: 'Full app_settings shape accepted (passthrough).',
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { settings }' } },
      },
    },
    '/settings/reset': {
      post: {
        tags: ['Settings'], summary: 'Reset to DEFAULT_SETTINGS (ADMIN)',
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { companyId: { type: 'string' } } } } } },
        responses: { 200: { description: 'OK → { settings }' } },
      },
    },
    '/settings/test-email': {
      post: {
        tags: ['Settings'], summary: 'Send test email (ADMIN/HR). Body { to, companyId }',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: { 'application/json': { schema: { type: 'object', properties: { to: { type: 'string' }, companyId: { type: 'string' } } } } },
        },
        responses: { 200: { description: 'Sent' } },
      },
    },
    '/settings/email-from': {
      get: {
        tags: ['Settings'], summary: 'Resolved From address for company',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { from }' } },
      },
    },
    // ── Departments / Contract types ────────────────────────
    '/departments': {
      get: {
        tags: ['Departments'], summary: 'List departments',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { departments }' } },
      },
      post: {
        tags: ['Departments'], summary: 'Create department (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' }, companyId: { type: 'string' } } } } } },
        responses: { 201: { description: 'Created' } },
      },
    },
    '/departments/{id}': {
      get: {
        tags: ['Departments'], summary: 'Department detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['Departments'], summary: 'Update department (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        responses: { 200: { description: 'OK' } },
      },
      delete: {
        tags: ['Departments'], summary: 'Delete department (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/departments/auto-seed': {
      post: {
        tags: ['Departments'], summary: 'Auto-seed departments from attendance data (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { companyId: { type: 'string' } } } } } },
        responses: { 200: { description: 'Seeded' } },
      },
    },
    '/contract-types': {
      get: {
        tags: ['ContractTypes'], summary: 'List contract types',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { contractTypes }' } },
      },
      post: {
        tags: ['ContractTypes'], summary: 'Create contract type (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' }, companyId: { type: 'string' } } } } } },
        responses: { 201: { description: 'Created' } },
      },
    },
    '/contract-types/{id}': {
      get: {
        tags: ['ContractTypes'], summary: 'Contract type detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['ContractTypes'], summary: 'Update (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        responses: { 200: { description: 'OK' } },
      },
      delete: {
        tags: ['ContractTypes'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    // ── Allowances / components ─────────────────────────────
    '/position-allowances': {
      get: {
        tags: ['PositionAllowances'], summary: 'List position allowances',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { positionAllowances }' } },
      },
      post: {
        tags: ['PositionAllowances'], summary: 'Upsert { jobTitle, amount } (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: { 'application/json': { schema: { type: 'object', properties: { jobTitle: { type: 'string' }, amount: { type: 'number' }, companyId: { type: 'string' } } } } },
        },
        responses: { 200: { description: 'OK' } },
      },
    },
    '/position-allowances/{id}': {
      delete: {
        tags: ['PositionAllowances'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/payroll-components': {
      get: {
        tags: ['PayrollComponents'], summary: 'List payroll components (?type=)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }, { in: 'query', name: 'type', schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { payrollComponents }' } },
      },
      post: {
        tags: ['PayrollComponents'], summary: 'Create (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: { 'application/json': { schema: { type: 'object', properties: { name: { type: 'string' }, type: { type: 'string' }, amount: { type: 'number' }, companyId: { type: 'string' } } } } },
        },
        responses: { 201: { description: 'Created' } },
      },
    },
    '/payroll-components/{id}': {
      patch: {
        tags: ['PayrollComponents'], summary: 'Update (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        responses: { 200: { description: 'OK → { payrollComponent }' } },
      },
      delete: {
        tags: ['PayrollComponents'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    // ── Payroll ─────────────────────────────────────────────
    '/payroll/calculate': {
      post: {
        tags: ['Payroll'], summary: 'Stored attendance preview only. Excludes manual cards and company bonus allocation. Monthly YYYY-MM (DAY_ normalized)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['periodKey', 'employeeId'],
                properties: {
                  periodKey: { type: 'string', example: '2026-07' },
                  employeeId: { type: 'string' },
                  manualAdjustments: { type: 'array', items: { type: 'object', required:['id','name','type','amount'],properties: {id:{type:'string'},name:{type:'string'},type:{type:'string',enum:['ADDITION','DEDUCTION','MINUS_ADJUSTMENT']}, amount: { type: 'integer',minimum:1 }, note: { type: 'string' } } } },
                  payrollNote: { type: 'string' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { payroll { daysPresent, lateMinutes, chargedMinutes, lateDeduction, overtimeMinutes, overtimePay, gross, deductions, net, warnings[], details[] } }' }, 404: { description: 'EMPLOYEE_NOT_FOUND / PERIOD_NOT_FOUND' } },
      },
    },
    '/payroll/snapshots': {
      get: {
        tags: ['Payroll'], summary: 'List snapshots (?periodKey=)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }, { in: 'query', name: 'periodKey', schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { snapshots }' } },
      },
      post: {
        tags: ['Payroll'], summary: 'Save draft note and adjustments only (ADMIN/HR). Final slips return 409.',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['periodKey', 'employeeId', 'payload'],
                properties: {
                  periodKey: { type: 'string' }, employeeId: { type: 'string' },
                  payload: { type: 'object' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { snapshot, created }' } },
      },
    },
    '/payroll/snapshots/{periodKey}/{employeeId}': {
      get: {
        tags: ['Payroll'], summary: 'Single snapshot',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'periodKey', required: true, schema: { type: 'string' } },
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
        ],
        responses: { 200: { description: 'OK → { snapshot }' }, 404: { description: 'NOT_FOUND' } },
      },
    },
    '/payroll/archive': {
      post: {
        tags: ['Payroll'], summary: 'Finalize one monthly slip and lock orders (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['periodKey', 'employeeId', 'payload','input'],
                properties: {
                  periodKey: { type: 'string' }, periodLabel: { type: 'string' },
                  employeeId: { type: 'string' },
                  input:{type:'object',description:'Reviewed monthly source with unique dates, configured benefits, card counts and company-wide roster before filters.',
                    example:{days:[{date:'2026-12-01',checkIn:'09:00',checkOut:'18:00',lateMinutes:0,value:1}],benefits:{},targetDays:26,yellow:0,red:0,rewardCount:0,errorDeduction:0,roster:[{id:'TEST',days:1}]}},
                  payload:{type:'object',description:'Reviewed draft. Manual edits must match saved snapshot. Server checks the recalculated net.',
                    example:{manualAdjustments:[],payrollNote:'',takeHomePay:85000}},
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { archive, created }' },409:{description:'Locked or stale draft'},422:{description:'Invalid payroll or deduction cap exceeded'} },
      },
    },
    '/payroll/archives': {
      get: {
        tags: ['Payroll'], summary: 'Active archives incl. payment, optional periodKey and employeeId. Staff only see their own slips.',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'periodKey', schema: { type: 'string' } },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { archives }' } },
      },
    },
    '/payroll/orders': {
      get:{tags:['Payroll'],summary:'Read period bonus count and lock',security:[{bearerAuth:[]}],
        parameters:[{in:'query',name:'periodKey',required:true,schema:{type:'string',example:'2026-12'}}],
        responses:{200:{description:'count, rate when frozen, locked'}}},
      post:{tags:['Payroll'],summary:'Record monthly orders with actor and timestamp (ADMIN/HR)',security:[{bearerAuth:[]}],
        requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['periodKey','count'],properties:{periodKey:{type:'string',example:'2026-12'},count:{type:'integer',minimum:0,example:100}}}}}},
        responses:{200:{description:'Order event'},409:{description:'Already finalized'}}}
    },
    '/payroll/archives/{id}/payment': {
      post:{tags:['Payroll'],summary:'Confirm a completed full transfer (ADMIN/HR)',security:[{bearerAuth:[]}],
        parameters:[{in:'path',name:'id',required:true,schema:{type:'string'}}],
        requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['periodKey','bank','transferDate'],properties:{periodKey:{type:'string',example:'2026-12'},bank:{type:'string',example:'BCA'},transferDate:{type:'string',format:'date'}}}}}},
        responses:{200:{description:'Recorded payment'},409:{description:'Inactive or already paid'}}}
    },
    '/payroll/archives/{id}/cancel': {
      post:{tags:['Payroll'],summary:'Cancel archive with required reason and retain history (ADMIN)',security:[{bearerAuth:[]}],
        parameters:[{in:'path',name:'id',required:true,schema:{type:'string'}}],
        requestBody:{required:true,content:{'application/json':{schema:{type:'object',required:['periodKey','reason'],properties:{periodKey:{type:'string',example:'2026-12'},reason:{type:'string',example:'Koreksi hari hadir'}}}}}},
        responses:{200:{description:'Cancelled. Does not reverse a bank transfer.'},403:{description:'ADMIN required'}}}
    },
    // ── THR ─────────────────────────────────────────────────
    '/thr/settings': {
      get: {
        tags: ['THR'], summary: 'Get thr_settings (auto-create enabled)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { settings }' } },
      },
      put: {
        tags: ['THR'], summary: 'Upsert THR settings (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  companyId: { type: 'string' },
                  enabled: { type: 'boolean' },
                  wageBasisType: { type: 'string', enum: ['AVERAGE_WAGE_NON_BONUS', 'BASIC_PLUS_FIXED_ALLOWANCE', 'BASIC_ONLY'] },
                  applicableYear: { type: 'integer' },
                  holidayDate: { type: 'string', format: 'date' },
                  companyPolicyMultiplier: { type: 'number' },
                  companyMinimumTHR: { type: 'number' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { settings, meta: { wageBasisChanged } }' } },
      },
    },
    '/thr/settings/reset': {
      post: {
        tags: ['THR'], summary: 'Reset THR settings (ADMIN)',
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { type: 'object', properties: { companyId: { type: 'string' } } } } } },
        responses: { 200: { description: 'OK → { settings }' } },
      },
    },
    '/thr/calculate': {
      get: {
        tags: ['THR'], summary: 'THR per-employee (?year=&employeeId=*)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'year', schema: { type: 'integer' } },
          { in: 'query', name: 'employeeId', required: true, schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { thr: { employeeId, year, tenureMonths, baseAmount, finalAmount, adjustment, status } }' } },
      },
    },
    '/thr/adjustments': {
      get: {
        tags: ['THR'], summary: 'List adjustments (?year=)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }, { in: 'query', name: 'year', schema: { type: 'integer' } }],
        responses: { 200: { description: 'OK → { adjustments }' } },
      },
      post: {
        tags: ['THR'], summary: 'Upsert adjustment + audit log (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['year', 'employeeId', 'adjustmentAmount'],
                properties: {
                  year: { type: 'integer' }, employeeId: { type: 'string' },
                  adjustmentAmount: { type: 'number' }, reason: { type: 'string' },
                  note: { type: 'string' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { adjustment, created }' } },
      },
    },
    '/thr/adjustments/{year}/{employeeId}': {
      delete: {
        tags: ['THR'], summary: 'Delete adjustment + audit log (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'year', required: true, schema: { type: 'integer' } },
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
        ],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/thr/payments': {
      get: {
        tags: ['THR'], summary: 'List payments (?year=)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }, { in: 'query', name: 'year', schema: { type: 'integer' } }],
        responses: { 200: { description: 'OK → { payments }' } },
      },
      put: {
        tags: ['THR'], summary: 'Update payment status + audit log (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['year', 'employeeId', 'status'],
                properties: {
                  year: { type: 'integer' }, employeeId: { type: 'string' },
                  status: { type: 'string', enum: ['PAID', 'UNPAID'] },
                  paymentMethod: { type: 'string' }, notes: { type: 'string' },
                  companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { payment }' } },
      },
    },
    '/thr/audit-logs': {
      get: {
        tags: ['THR'], summary: 'Audit logs (?year=&employeeId=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'year', schema: { type: 'integer' } },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { logs }' } },
      },
    },
    // ── KPI ─────────────────────────────────────────────────
    '/kpi/masters': {
      get: {
        tags: ['KPI'], summary: 'List masters (?department=&jobTitle=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'query', name: 'department', schema: { type: 'string' } },
          { in: 'query', name: 'jobTitle', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { masters }' } },
      },
      post: {
        tags: ['KPI'], summary: 'Create master (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/KpiMaster' } } } },
        responses: { 201: { description: 'Created → { master }' } },
      },
    },
    '/kpi/masters/{id}': {
      patch: {
        tags: ['KPI'], summary: 'Update master (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/KpiMaster' } } } },
        responses: { 200: { description: 'OK → { master }' } },
      },
      delete: {
        tags: ['KPI'], summary: 'Delete master (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/kpi/config': {
      get: {
        tags: ['KPI'], summary: 'Get kpi_config (auto-create)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { config }' } },
      },
      put: {
        tags: ['KPI'], summary: 'Upsert config { veryGoodMin, goodMin, fairMin, labels } (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  companyId: { type: 'string' }, veryGoodMin: { type: 'number' },
                  goodMin: { type: 'number' }, fairMin: { type: 'number' },
                  labels: { type: 'object' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { config }' } },
      },
    },
    '/kpi/scores': {
      get: {
        tags: ['KPI'], summary: 'List scores (?employeeId=&periodKey= YYYY-MM/DAY_/YEAR_/ALL)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { scores, filter }' }, 404: { description: 'PERIOD_NOT_FOUND' } },
      },
      post: {
        tags: ['KPI'], summary: 'Upsert score (ADMIN/HR, period must exist)',
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/KpiScore' } } } },
        responses: { 200: { description: 'OK → { score }' }, 404: { description: 'PERIOD_NOT_FOUND' } },
      },
    },
    '/kpi/scores/batch': {
      post: {
        tags: ['KPI'], summary: 'Batch upsert { scores[] } (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', required: ['scores'],
                properties: { scores: { type: 'array', items: { $ref: '#/components/schemas/KpiScore' } }, companyId: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { scores }' } },
      },
    },
    '/kpi/scores/custom': {
      post: {
        tags: ['KPI'], summary: 'Upsert custom metric (isCustom=true, ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/KpiScore' } } } },
        responses: { 200: { description: 'OK → { score }' } },
      },
    },
    '/kpi/scores/{employeeId}/{periodKey}/{kpiId}': {
      delete: {
        tags: ['KPI'], summary: 'Delete score (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { in: 'path', name: 'periodKey', required: true, schema: { type: 'string' } },
          { in: 'path', name: 'kpiId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
        ],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/kpi/evaluate': {
      post: {
        tags: ['KPI'], summary: 'Weighted evaluation → overallScore + grade',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object', properties: { employeeId: { type: 'string' }, periodKey: { type: 'string' }, companyId: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { overallScore, grade, scoresCount }' }, 404: { description: 'NO_SCORES' } },
      },
    },
    '/kpi/assigned': {
      post: {
        tags: ['KPI'], summary: 'Assign placeholder (ADMIN/HR — use /scores/batch)',
        security: [{ bearerAuth: [] }],
        requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        responses: { 200: { description: 'OK → { message, assigned }' } },
      },
    },
    // ── Discipline ──────────────────────────────────────────
    '/discipline': {
      get: {
        tags: ['Discipline'], summary: 'List (?employeeId=&cardType=&status=&severity=&periodKey=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { in: 'query', name: 'cardType', schema: { type: 'string' } },
          { in: 'query', name: 'status', schema: { type: 'string' } },
          { in: 'query', name: 'severity', schema: { type: 'string' } },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { disciplines, filter }' } },
      },
      post: {
        tags: ['Discipline'], summary: 'Create (ADMIN/HR, date* + violationType*)',
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/Discipline' } } } },
        responses: { 201: { description: 'Created → { discipline }' } },
      },
    },
    '/discipline/{id}': {
      get: {
        tags: ['Discipline'], summary: 'Detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { discipline }' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['Discipline'], summary: 'Update (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Discipline' } } } },
        responses: { 200: { description: 'OK → { discipline }' } },
      },
      delete: {
        tags: ['Discipline'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/discipline/{employeeId}/metrics': {
      get: {
        tags: ['Discipline'], summary: 'Per-employee metrics (totals by severity/status)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { metrics, records, filter }' } },
      },
    },
    // ── Leave ───────────────────────────────────────────────
    '/leave': {
      get: {
        tags: ['Leave'], summary: 'List (?employeeId=&type=&status=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { in: 'query', name: 'type', schema: { type: 'string', enum: ['CUTI', 'SAKIT', 'IZIN'] } },
          { in: 'query', name: 'status', schema: { type: 'string', enum: ['APPROVED', 'PENDING', 'REJECTED'] } },
        ],
        responses: { 200: { description: 'OK → { leaves }' } },
      },
      post: {
        tags: ['Leave'], summary: 'Create (multipart attachment → R2, or JSON). type*/startDate*/endDate*',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'multipart/form-data': {
              schema: {
                type: 'object',
                properties: {
                  employeeId: { type: 'string' }, employeeName: { type: 'string' },
                  type: { type: 'string', enum: ['CUTI', 'SAKIT', 'IZIN'] },
                  startDate: { type: 'string', format: 'date' }, endDate: { type: 'string', format: 'date' },
                  paidType: { type: 'string', enum: ['PAID', 'UNPAID'] },
                  reason: { type: 'string' },
                  attachment: { type: 'string', format: 'binary' },
                  companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Created → { leave } (status PENDING)' } },
      },
    },
    '/leave/{id}': {
      patch: {
        tags: ['Leave'], summary: 'Update (ADMIN/HR, e.g. status approve/reject)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/Leave' } } } },
        responses: { 200: { description: 'OK → { leave }' } },
      },
      delete: {
        tags: ['Leave'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/leave/{employeeId}/quota': {
      put:{tags:['Leave'],summary:'Adjust annual quota or reset the adjustment (ADMIN/HR)',security:[{bearerAuth:[]},{webSession:[],webClient:[]}],
        parameters:[{in:'path',name:'employeeId',required:true,schema:{type:'string'}}],
        requestBody:{required:true,content:{'application/json':{schema:{type:'object',properties:{
          customQuota:{type:'integer'},adjustment:{type:'integer'},notes:{type:'string'},reset:{type:'boolean'}}}}}},
        responses:{200:{description:'Adjustment saved for the active company'}}},
      get: {
        tags: ['Leave'], summary: 'Annual CUTI quota by service anniversary, job title and pending requests',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'date', schema: { type:'string',format:'date' } },
          { in: 'query', name: 'year', schema: { type: 'integer' } },
        ],
        responses: { 200: { description: 'OK → { quota, used, pending, remaining, available, eligible, year, start, end }' } },
      },
    },
    '/leave/{employeeId}/summary': {
      get: {
        tags: ['Leave'], summary: 'Summary by type/status (?periodKey=YYYY-MM)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'periodKey', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { summary, leaves }' } },
      },
    },
    // ── Points ──────────────────────────────────────────────
    '/points/transactions': {
      get: {
        tags: ['Points'], summary: 'List transactions (?employeeId=&cardType=&periodKey=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
          { in: 'query', name: 'cardType', schema: { type: 'string' } },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { transactions, filter }' } },
      },
      post: {
        tags: ['Points'], summary: 'Create transaction (ADMIN/HR, employeeId*/type*/point*)',
        security: [{ bearerAuth: [] }],
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/PointTransaction' } } } },
        responses: { 201: { description: 'Created → { transaction }' } },
      },
    },
    '/points/transactions/{id}': {
      patch: {
        tags: ['Points'], summary: 'Update transaction (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { $ref: '#/components/schemas/PointTransaction' } } } },
        responses: { 200: { description: 'OK → { transaction }' } },
      },
      delete: {
        tags: ['Points'], summary: 'Delete transaction (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/points/status/{employeeId}': {
      get: {
        tags: ['Points'], summary: 'Monthly point status (monthlyPoint = reward − penalty)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { penalty, reward, monthlyPoint, yellow, red }' } },
      },
    },
    '/points/report/{employeeId}': {
      get: {
        tags: ['Points'], summary: 'Monthly report + transactions',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'employeeId', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { penalty, reward, monthlyPoint, transactions }' } },
      },
    },
    '/points/periods': {
      get: {
        tags: ['Points'], summary: 'Distinct YYYY-MM keys from transactions',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { periods[] }' } },
      },
    },
    // ── Evaluations ─────────────────────────────────────────
    '/evaluations': {
      get: {
        tags: ['Evaluations'], summary: 'List (?employeeId=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { in: 'query', name: 'employeeId', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → { evaluations }' } },
      },
      post: {
        tags: ['Evaluations'], summary: 'Create/update (ADMIN/HR/MANAGER)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  employeeId: { type: 'string' }, periodKey: { type: 'string' },
                  overallScore: { type: 'number' },
                  decision: { type: 'string', enum: ['Lulus', 'Perpanjang Probation', 'Tidak Lulus'] },
                  notes: { type: 'string' }, evaluator: { type: 'string' },
                  evaluationDate: { type: 'string', format: 'date' },
                  nextEvaluationDate: { type: 'string', format: 'date' },
                  payload: { type: 'object' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { evaluation }' } },
      },
    },
    '/evaluations/{id}': {
      get: {
        tags: ['Evaluations'], summary: 'Detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { evaluation }' }, 404: { description: 'NOT_FOUND' } },
      },
      delete: {
        tags: ['Evaluations'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    // ── SOP / Regulations ───────────────────────────────────
    '/sops': {
      get: {
        tags: ['SOP'], summary: 'List SOPs',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { sops }' } },
      },
      post: {
        tags: ['SOP'], summary: 'Create SOP (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  title: { type: 'string' }, content: { type: 'string' },
                  department: { type: 'string' }, companyId: { type: 'string' },
                },
              },
            },
          },
        },
        responses: { 201: { description: 'Created → { sop }' } },
      },
    },
    '/sops/{id}': {
      get: {
        tags: ['SOP'], summary: 'Detail',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'OK → { sop }' }, 404: { description: 'NOT_FOUND' } },
      },
      patch: {
        tags: ['SOP'], summary: 'Update (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        requestBody: { content: { 'application/json': { schema: { type: 'object' } } } },
        responses: { 200: { description: 'OK → { sop }' } },
      },
      delete: {
        tags: ['SOP'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    '/regulations': {
      get: {
        tags: ['Regulations'], summary: 'List regulations',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { regulations }' } },
      },
      put: {
        tags: ['Regulations'], summary: 'Upsert per-company HTML (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: { title: { type: 'string' }, content: { type: 'string' }, companyId: { type: 'string' } },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { regulation }' } },
      },
    },
    '/regulations/{id}': {
      delete: {
        tags: ['Regulations'], summary: 'Delete (ADMIN/HR)',
        security: [{ bearerAuth: [] }],
        parameters: [{ in: 'path', name: 'id', required: true, schema: { type: 'string' } }],
        responses: { 200: { description: 'Deleted' } },
      },
    },
    // ── Analytics ───────────────────────────────────────────
    '/analytics/overview': {
      get: {
        tags: ['Analytics'], summary: 'Aggregates (?periodKey=/filter, ?department=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
          { in: 'query', name: 'department', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK → aggregates' } },
      },
    },
    '/analytics/by-department': {
      get: {
        tags: ['Analytics'], summary: 'Per-department breakdown',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }, { $ref: '#/components/parameters/PeriodKeyQuery' }],
        responses: { 200: { description: 'OK' } },
      },
    },
    '/analytics/by-employee/{id}': {
      get: {
        tags: ['Analytics'], summary: 'Per-employee stats + records',
        security: [{ bearerAuth: [] }],
        parameters: [
          { in: 'path', name: 'id', required: true, schema: { type: 'string' } },
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
        ],
        responses: { 200: { description: 'OK → { stats, records, period }' } },
      },
    },
    '/analytics/calendar': {
      get: {
        tags: ['Analytics'], summary: 'Calendar grid (?department=)',
        security: [{ bearerAuth: [] }],
        parameters: [
          { $ref: '#/components/parameters/CompanyIdQuery' },
          { $ref: '#/components/parameters/PeriodKeyQuery' },
          { in: 'query', name: 'department', schema: { type: 'string' } },
        ],
        responses: { 200: { description: 'OK' } },
      },
    },
    // ── Backup ──────────────────────────────────────────────
    '/backup/export': {
      get: {
        tags: ['Backup'], summary: 'Dump all tables (?companyId=)',
        security: [{ bearerAuth: [] }],
        parameters: [{ $ref: '#/components/parameters/CompanyIdQuery' }],
        responses: { 200: { description: 'OK → { version, exportedAt, companyId, data }' } },
      },
    },
    '/backup/import': {
      post: {
        tags: ['Backup'], summary: 'Insert missing records from a confirmed, company-scoped backup (unrestricted ADMIN)',
        security: [{ bearerAuth: [] }],
        requestBody: {
          required: true,
          content: {
            'application/json': {
              schema: {
                type: 'object',
                properties: {
                  companyId:{type:'string'},version:{type:'integer',enum:[1]},confirmed:{type:'boolean',enum:[true]},
                  data: { type: 'object', description: 'Exported tables. Excludes restoration of credentials, settings and financial ledgers.' },
                },
              },
            },
          },
        },
        responses: { 200: { description: 'OK → { message, imported }' } },
      },
    },
  },
};

const options = {
  definition: swaggerDefinition,
  apis: [], // static spec above; add JSDoc globs here if annotating routes later
};

const swaggerSpec = swaggerJSDoc(options);

module.exports = { swaggerSpec, swaggerDefinition };
