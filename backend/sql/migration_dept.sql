-- 기준정보 > 사용자관리 — 부서 목록 (2026-12-01)
-- 사용자의 부서는 지금처럼 base_user.dept_name(글자)에 둔다. 이 표는 고를 수 있는 부서 목록이다.
-- 부서 이름을 바꾸면 같은 이름을 쓰던 사용자의 dept_name도 함께 바꾼다(서비스에서 처리).
USE db_ym_pro;

CREATE TABLE IF NOT EXISTS base_dept (
    dept_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
    dept_name   VARCHAR(50) NOT NULL,
    sort_order  INT NOT NULL DEFAULT 0,
    use_yn      CHAR(1) NOT NULL DEFAULT 'Y',
    reg_dt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    upd_dt      DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_base_dept_name (dept_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

-- 지금 사용자들이 쓰고 있는 부서 이름으로 처음 목록을 채운다
INSERT IGNORE INTO base_dept (dept_name, sort_order)
SELECT d.dept_name, 0
FROM (SELECT DISTINCT TRIM(dept_name) AS dept_name FROM base_user WHERE dept_name IS NOT NULL AND TRIM(dept_name) <> '') d;
