-- Set @audit_company_id and @audit_period_key in this session before running.
-- Output contains department labels, master IDs and counts only.
START TRANSACTION READ ONLY;

WITH labels AS (
  SELECT 'departments' AS source, CAST(name AS BINARY) AS label, COUNT(*) AS row_count
  FROM departments WHERE company_id = CAST(@audit_company_id AS BINARY) GROUP BY CAST(name AS BINARY)
  UNION ALL
  SELECT 'employees', CAST(department AS BINARY), COUNT(*)
  FROM employees WHERE company_id = CAST(@audit_company_id AS BINARY) GROUP BY CAST(department AS BINARY)
  UNION ALL
  SELECT 'attendance employees (current department)', CAST(e.department AS BINARY), COUNT(DISTINCT r.employee_id)
  FROM attendance_records r
  JOIN attendance_periods p ON CAST(p.id AS BINARY) = CAST(r.period_id AS BINARY) AND CAST(p.company_id AS BINARY) = CAST(r.company_id AS BINARY)
  JOIN employees e ON CAST(e.id AS BINARY) = CAST(r.employee_id AS BINARY) AND CAST(e.company_id AS BINARY) = CAST(r.company_id AS BINARY)
  WHERE r.company_id = CAST(@audit_company_id AS BINARY) AND p.`key` = CAST(@audit_period_key AS BINARY)
  GROUP BY CAST(e.department AS BINARY)
  UNION ALL
  SELECT 'payroll snapshots (current department)', CAST(e.department AS BINARY), COUNT(*)
  FROM payroll_snapshots s
  LEFT JOIN employees e ON CAST(e.id AS BINARY) = CAST(s.employee_id AS BINARY) AND CAST(e.company_id AS BINARY) = CAST(s.company_id AS BINARY)
  WHERE s.company_id = CAST(@audit_company_id AS BINARY) AND s.period_key = CAST(@audit_period_key AS BINARY)
  GROUP BY CAST(e.department AS BINARY)
  UNION ALL
  SELECT 'payslip archives (archived label)', CAST(department AS BINARY), COUNT(*)
  FROM payslip_archives WHERE company_id = CAST(@audit_company_id AS BINARY) AND period_key = CAST(@audit_period_key AS BINARY)
  GROUP BY CAST(department AS BINARY)
  UNION ALL
  SELECT 'KPI masters (global labels)', CAST(department AS BINARY), COUNT(*)
  FROM kpi_masters GROUP BY CAST(department AS BINARY)
)
SELECT l.source, CONVERT(l.label USING utf8mb4) AS stored_label, l.row_count,
       d.id AS exact_master_id, d.code AS exact_master_code,
       (
         SELECT GROUP_CONCAT(candidate.id ORDER BY candidate.id)
         FROM departments candidate
         WHERE candidate.company_id = CAST(@audit_company_id AS BINARY)
           AND LOWER(TRIM(candidate.name)) = LOWER(TRIM(CONVERT(l.label USING utf8mb4))) COLLATE utf8mb4_unicode_ci
       ) AS candidate_master_ids_for_hr
FROM labels l
LEFT JOIN departments d
  ON d.company_id = CAST(@audit_company_id AS BINARY) AND CAST(d.name AS BINARY) = l.label
ORDER BY l.source, stored_label, exact_master_id;

COMMIT;
