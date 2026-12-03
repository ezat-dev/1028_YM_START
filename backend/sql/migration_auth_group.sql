-- 사용자권한 → 권한 그룹 방식 (2026-11-30)
-- 사용자는 한 그룹에만 속하고, 권한은 그룹의 메뉴별 등록·조회·수정·삭제로만 정한다(개인 예외 없음).
-- 기존 사용자별 권한(base_auth)은 지우지 않고 남겨 두며, 더 이상 권한 판정에 쓰지 않는다.
-- 여러 번 실행해도 안전하게 IF NOT EXISTS / INSERT IGNORE로 쓴다. MariaDB 10.2 기준.

USE db_ym_pro;

CREATE TABLE IF NOT EXISTS base_auth_group (
    group_id     BIGINT AUTO_INCREMENT PRIMARY KEY,
    group_name   VARCHAR(50)  NOT NULL,
    description  VARCHAR(200) NULL,
    use_yn       CHAR(1) NOT NULL DEFAULT 'Y',
    reg_dt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    upd_dt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_base_auth_group_name (group_name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

CREATE TABLE IF NOT EXISTS base_auth_group_menu (
    group_id     BIGINT NOT NULL,
    menu_path    VARCHAR(100) NOT NULL,
    can_create   TINYINT(1) NOT NULL DEFAULT 0,
    can_read     TINYINT(1) NOT NULL DEFAULT 0,
    can_update   TINYINT(1) NOT NULL DEFAULT 0,
    can_delete   TINYINT(1) NOT NULL DEFAULT 0,
    upd_dt       DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (group_id, menu_path),
    CONSTRAINT fk_base_auth_group_menu FOREIGN KEY (group_id) REFERENCES base_auth_group(group_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE base_user ADD COLUMN IF NOT EXISTS group_id BIGINT NULL AFTER email;

-- 그룹을 지우면 구성원은 '그룹 없음'(권한 없음)이 된다
SET @fk := (SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
            WHERE CONSTRAINT_SCHEMA = 'db_ym_pro' AND TABLE_NAME = 'base_user' AND CONSTRAINT_NAME = 'fk_base_user_group');
SET @sql := IF(@fk = 0,
  'ALTER TABLE base_user ADD CONSTRAINT fk_base_user_group FOREIGN KEY (group_id) REFERENCES base_auth_group(group_id) ON DELETE SET NULL',
  'SELECT 1');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- 옮기기: 관리자 q의 지금 권한으로 '관리자' 그룹을 만들고 q를 넣는다
INSERT IGNORE INTO base_auth_group (group_name, description, use_yn) VALUES ('관리자', '모든 메뉴 관리', 'Y');

INSERT IGNORE INTO base_auth_group_menu (group_id, menu_path, can_create, can_read, can_update, can_delete)
SELECT g.group_id, a.menu_path, a.can_create, a.can_read, a.can_update, a.can_delete
FROM base_auth a
JOIN base_user u ON u.user_id = a.user_id AND u.login_id = 'q'
JOIN base_auth_group g ON g.group_name = '관리자';

UPDATE base_user u
JOIN base_auth_group g ON g.group_name = '관리자'
SET u.group_id = g.group_id
WHERE u.login_id = 'q' AND u.group_id IS NULL;
