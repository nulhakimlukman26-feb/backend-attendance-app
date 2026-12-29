# Attendance Backend — CV. SUA UNTUNG ABADI

Express + MySQL2 + Sequelize + bcrypt + multer + Cloudflare R2

> Spec: `BACKEND.md` (migrates 32 `localStorage` keys → MySQL)

## Quick Start

```bash
npm install
npm run setup:face-verification  # requires Python 3 with venv
cp .env.example .env   # edit DB_HOST/DB_PASS/JWT_SECRET
# Create DB
npx sequelize-cli db:create
# Dev auto-sync (creates tables if not exist)
AUTO_SYNC=true npm run dev
# OR migrations (prod)
npx sequelize-cli db:migrate
npx sequelize-cli db:seed:all
npm run dev
# health
curl http://localhost:3000/health
curl http://localhost:3000/api/v1/health
```

Default seeded users: `admin/admin123` (ADMIN), `hr/hr123` (HR), company `comp-sua-untung-abadi`.

## Env

See `.env.example` (§11 BACKEND.md). Required: `DB_HOST/DB_USER/DB_PASS/DB_NAME`, `JWT_SECRET`. R2 optional — if empty, uploads skip R2 gracefully.

## Auth

- `POST /api/v1/auth/login` `{username,password}` → `{accessToken,user}` + httpOnly `refreshToken` cookie
- `POST /api/v1/auth/refresh` (cookie)
- `GET  /api/v1/auth/me` (Bearer)
- `PATCH /api/v1/auth/me`

All responses: `{ ok:true, data }` or `{ ok:false, error:{code,message,details} }`.

## Core Routes

| Domain | Base |
|---|---|
| Auth | `/api/v1/auth` |
| Companies | `/api/v1/companies` |
| Employees | `/api/v1/employees` (+ `POST /import` xlsx) |
| Attendance | `/api/v1/attendance` (`POST /upload` multer memory→xlsx parse→MySQL bulk + R2) |
| Photo attendance | `POST /api/v1/attendance/photo-checkin` (liveness + enrolled face match + GPS for check-in and check-out) |
| Cards | `/api/v1/cards` |
| Settings | `/api/v1/settings` |
| Departments/Contracts | `/api/v1/departments`, `/api/v1/contract-types` |
| PositionAllowances | `/api/v1/position-allowances` |
| Payroll | `/api/v1/payroll`, `/api/v1/payroll-components` |
| THR | `/api/v1/thr` |
| KPI | `/api/v1/kpi` |
| Discipline | `/api/v1/discipline` |
| Leave | `/api/v1/leave` |
| Points | `/api/v1/points` |
| Evaluations | `/api/v1/evaluations` |
| SOP/Regulations | `/api/v1/sops`, `/api/v1/regulations` |
| Analytics | `/api/v1/analytics` |
| Backup | `/api/v1/backup/export` + `/import` |

Company scoping: every table has `company_id`; query with `?companyId=` or header `x-company-id` or JWT `companyId`.

## Photo Attendance

Login, token refresh and `GET /api/v1/auth/me` return `data.faceEnrollmentRequired`. The web app checks the authenticated session before loading any dashboard or deep link. Accounts without a linked employee in the active company skip registration. Linked employees with no reference see a mandatory one-time registration dialog. They can retry or sign out. Once registered, they proceed directly to the app on future logins. Changing the profile photo has no effect.

**First-use trust.** Only the linked employee account can enroll. The person who controls that account at first use establishes the reference. Verify account ownership and supervise first registration where identity assurance is required. HR and ADMIN can inspect the registration date and reset the reference after confirming identity through Data Karyawan → Edit Profil → Wajah absensi. A reset removes the template and outstanding challenges, preserves attendance history and requires fresh enrollment.

After the employee opens the camera, the browser uses [MediaPipe Face Detector](https://ai.google.dev/edge/mediapipe/solutions/vision/face_detector/web_js) with the locally bundled [BlazeFace short-range model](https://storage.googleapis.com/mediapipe-models/face_detector/blaze_face_short_range/float16/1/blaze_face_short_range.tflite). The browser checks the square preview crop for one centered, forward-facing face at the right distance. Alignment frames stay on the device. After 800 ms of steady alignment the browser starts the following sequence automatically.

1. POST `/api/v1/attendance/liveness-challenge` with `type` set to `ENROLL` for registration, or `CHECK_IN` / `CHECK_OUT` for attendance. The server returns `challengeId`, `firstTurn` (the employee’s `LEFT` or `RIGHT`) and `ttlSeconds` (90). Each challenge is single use and bound to the session, employee, active company, enrollment and purpose.
2. Follow the animated face for 30 seconds. Capture facing forward at 10 seconds, toward the first side at 20 seconds and toward the opposite side at 30 seconds. Mirror and mask the preview only. Submit the original unmirrored frames without overlays. Prepare multipart `challengeId`, `photo` and two `turns` fields in order (2 MB per image).
3. After employee confirmation, submit the registration frames to `POST /api/v1/attendance/face-enrollment`. The employee ID comes from the linked account. Registration requires no GPS, creates no attendance records and stores no photos. On success recheck the session and open the requested page.
4. For attendance, submit fresh captures to `POST /api/v1/attendance/photo-checkin` with the same attendance type, latitude and longitude. The server requires an existing template and rejects any legacy `enroll` field. Only HR and ADMIN may select a different, already enrolled employee. Retake all frames with a new challenge after a failed verification.

The backend runs [OpenCV YuNet and SFace](https://docs.opencv.org/4.x/d0/dd4/tutorial_dnn_face.html) and [MiniFASNet-V2](https://github.com/minivision-ai/Silent-Face-Anti-Spoofing) locally. The [Apache-2.0 ONNX export](https://huggingface.co/garciafido/minifasnet-v2-anti-spoofing-onnx) is pinned and checksum-verified at setup. The worker follows the upstream NumPy input convention (BGR 0–255, class 1 for live). Each frame must contain one matching face. Eye and nose landmarks must follow the prompt and at least two of three live scores must reach 0.5. An unavailable verifier blocks submission.

At registration the forward-facing frame must also pass the passive check. Its SFace feature vector (128 float32 values, 512 bytes) and a SHA-256 digest for exact replay detection are stored in `face_enrollments`. Subsequent matches never update the template. The template follows the employee during company transfers. For attendance only, the straight-on selfie goes to the configured R2 store and its digest is saved with the attendance row. Turn frames are processed in memory.

Restrict database and backup access because the face template is biometric data. API responses and the application export exclude templates. For HR/ADMIN, GET `/api/v1/attendance/face-enrollment/{employeeId}` returns `enrollment` (null or an ID and date). DELETE `/api/v1/attendance/face-enrollment/{employeeId}/{id}` resets only that enrollment.

**Rollout.** Run `npm run setup:face-verification` (included in the Docker build) and `npm run migrate` before serving the updated backend. Release the web build together with the API. Older single-image clients will receive `LIVENESS_REQUIRED`. Use HTTPS or localhost for camera and GPS. Run `face-verification/.runtime/bin/python -B face-verification/test_verify.py` for verifier checks.

**Limitations.** The frames do not prove camera origin. Prepared recordings, modified files or synthetic feeds can pass. Test on representative devices with real users, printed photos and screen replays before rollout. Check rejection rates across lighting, camera angles and glasses. Keep an HR-assisted attendance process available for employees unable to complete the turns.

## Upload Flow (§9)

```
Client → POST /attendance/upload (multipart file=.xlsx)
 → multer memory 10MB → parseAttendanceFile() (port src/core/fileParser.js)
 → sequelize.transaction upsert periods + bulk attendance_records
 → UploadLog + R2 PutObject `attendance/{companyId}/{periodKey}.xlsx`
```

## Deploy

```bash
npm ci --omit=dev
npm run setup:face-verification
npx sequelize-cli db:migrate
npx sequelize-cli db:seed:all
node src/index.js
```

Run the included Dockerfile to build the backend with face verification.
```bash
docker build -t attendance-backend .
```

Frontend `.env`: `VITE_API_BASE_URL=http://localhost:3000/api/v1` + `vite.config.js` proxy `/api` → `http://localhost:3000`.

## Frontend Migration

Replace `src/core/authStore.js:22` mock → `src/core/apiClient.js` (§8.3). Keep `if (!VITE_API_BASE_URL) fallback localStorage`.

## Security

- bcrypt 12 rounds, JWT 15m / refresh 7d httpOnly Strict
- helmet, cors strict, morgan, rate-limit login 20/min, upload 20/hr
- zod validation, multer xlsx filter, 10MB limit
- PII (nik/npwp) restrict roles; audit `updatedBy` from JWT
