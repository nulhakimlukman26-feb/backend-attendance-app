# Super Admin and role permissions

## First activation

1. Verify the target database and use a staging copy first. The Sequelize CLI reads DB_HOST, DB_PORT, DB_NAME, DB_USER and DB_PASS. The application and bootstrap script prefer DATABASE_URL when set. Ensure both resolve to the same database. Review pending migrations and back up before applying schema changes.
2. From the backend directory run the following commands against the selected environment. Replace EXISTING_ADMIN_ID with the approved users.id, not a username.

```sh
npx sequelize-cli db:migrate:status
npx sequelize-cli db:migrate --name 20261215000002-role-permissions.js
node scripts/bootstrap-super-admin.js EXISTING_ADMIN_ID
```

3. Deploy the matching API and web app. Sign in again with the promoted account. Use **Hak Akses Peran** to configure ADMIN, HR, MANAGER and STAFF. Use **Akun Pengguna** to assign roles. Only Super Admin can change policies or assign SUPER_ADMIN.

The migration expands users.role and adds role_permissions. It does not promote an account. The bootstrap script accepts one existing ADMIN while no Super Admin exists and removes its refresh sessions. Rollback refuses to discard saved policies or Super Admin assignments. Reconcile those explicitly before rollback.

## Scope and defaults

Policies apply across companies. Until a role has a saved policy, ADMIN receives management and self-service features except management payroll. STAFF and MANAGER have employee self-service and regulations. HR additionally manages photo attendance. Existing PAYROLL_REVIEWERS and PAYROLL_FINANCE account grants continue until the first save for that role. The editor displays the role default, excluding individual exceptions.

**Review payroll access before saving any role.** Saving even an unrelated change replaces that role's individual payroll exceptions. Granting payroll to the role grants it to every account in the role. Keep payroll preparation and approval separate. Super Admin has all actions, with existing employee linkage and payroll separation checks still applied.

Treat backup import and export as broad privileges across data domains. Backup export can include private company settings. Client-side exports and print buttons cannot prevent a viewer copying information already displayed. Some screens need additional read permissions for related lists, such as Employees for the account creation picker. Cache keys are separated by account, employee link, company, role and visible features. Legacy browser data is left in place and is not automatically imported into signed-in sessions.

## API and verification

- Login and GET /api/v1/auth/me return user.permissions. The server checks the current account and policy on each authenticated request. The UI refreshes on focus and every minute while visible.
- GET /api/v1/role-permissions returns features and policies. PUT /api/v1/role-permissions/{role} accepts a complete permissions object and the revision returned by GET. Missing features are denied. Each enabled feature requires view. Revision conflicts return 409. Invalid maps return 422. Both endpoints require SUPER_ADMIN.
- Run npm test -- --no-file-parallelism with SUA_TEST_PORT set to a disposable loopback MySQL server above port 30000 for database tests. The tests create random schemas. Run node tests/rbac-browser.cjs with Playwright and Chrome available and Vite serving the frontend on 127.0.0.1 port 34828 with VITE_API_BASE_URL=/api/v1. The test intercepts API calls locally.
