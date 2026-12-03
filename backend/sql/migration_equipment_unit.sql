-- 기준정보 > 설비관리 — 호기(MBF) 아래 하위 설비 (2026-12-01 사용자 요청)
-- 전세척 · 소입로 n존 · 유조 · 유절 · 중간세척 · 소려로 n존 · 방청. 존 수는 호기별 실제 값(constants/furnaceZones.js)으로 넣고
-- 화면에서 더하거나 고칠 수 있다. 호기를 지우면 하위 설비도 함께 지워진다.
USE db_ym_pro;

CREATE TABLE IF NOT EXISTS base_equipment_unit (
    unit_id         BIGINT AUTO_INCREMENT PRIMARY KEY,
    equip_id        BIGINT       NOT NULL,                -- 소속 호기(base_equipment)
    unit_name       VARCHAR(50)  NOT NULL,                -- 하위 설비명 (예: 소입로 1존)
    unit_type       VARCHAR(20)  NOT NULL DEFAULT '',     -- 구분: 전세척 | 소입로 | 유조 | 유절 | 중간세척 | 소려로 | 방청 | 기타
    zone_no         TINYINT      NULL,                    -- 소입로 · 소려로 존 번호
    sort_order      INT          NOT NULL DEFAULT 0,      -- 화면 순서(공정 순서)
    unit_status     VARCHAR(10)  NOT NULL DEFAULT '가동', -- 가동 | 정지 | 고장 | 점검 | 유지보수
    maker           VARCHAR(100) NOT NULL DEFAULT '',
    model_name      VARCHAR(100) NOT NULL DEFAULT '',
    install_date    DATE         NULL,
    use_yn          CHAR(1)      NOT NULL DEFAULT 'Y',
    remark          VARCHAR(300) NOT NULL DEFAULT '',
    reg_user_name   VARCHAR(50)  NOT NULL DEFAULT '',
    upd_user_name   VARCHAR(50)  NOT NULL DEFAULT '',
    reg_dt          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP,
    upd_dt          DATETIME     NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    UNIQUE KEY uq_base_equipment_unit_name (equip_id, unit_name),
    KEY idx_base_equipment_unit_sort (equip_id, sort_order),
    CONSTRAINT fk_base_equipment_unit_equip FOREIGN KEY (equip_id) REFERENCES base_equipment (equip_id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COMMENT='설비(호기) 아래 하위 설비';

-- MBF1: 소입로 3존 · 소려로 3존
INSERT IGNORE INTO base_equipment_unit (equip_id, unit_name, unit_type, zone_no, sort_order, reg_user_name)
SELECT e.equip_id, v.unit_name, v.unit_type, v.zone_no, v.sort_order, '시스템'
FROM base_equipment e
JOIN (
    SELECT 'x' AS unit_name, 'x' AS unit_type, NULL AS zone_no, 0 AS sort_order FROM DUAL WHERE 1 = 0
    UNION ALL SELECT '전세척', '전세척', NULL, 1
    UNION ALL SELECT '소입로 1존', '소입로', 1, 2
    UNION ALL SELECT '소입로 2존', '소입로', 2, 3
    UNION ALL SELECT '소입로 3존', '소입로', 3, 4
    UNION ALL SELECT '유조', '유조', NULL, 5
    UNION ALL SELECT '유절', '유절', NULL, 6
    UNION ALL SELECT '중간세척', '중간세척', NULL, 7
    UNION ALL SELECT '소려로 1존', '소려로', 1, 8
    UNION ALL SELECT '소려로 2존', '소려로', 2, 9
    UNION ALL SELECT '소려로 3존', '소려로', 3, 10
    UNION ALL SELECT '방청', '방청', NULL, 11
) v
WHERE e.equip_code = 'MBF1';

-- MBF2: 소입로 5존 · 소려로 4존
INSERT IGNORE INTO base_equipment_unit (equip_id, unit_name, unit_type, zone_no, sort_order, reg_user_name)
SELECT e.equip_id, v.unit_name, v.unit_type, v.zone_no, v.sort_order, '시스템'
FROM base_equipment e
JOIN (
    SELECT 'x' AS unit_name, 'x' AS unit_type, NULL AS zone_no, 0 AS sort_order FROM DUAL WHERE 1 = 0
    UNION ALL SELECT '전세척', '전세척', NULL, 1
    UNION ALL SELECT '소입로 1존', '소입로', 1, 2
    UNION ALL SELECT '소입로 2존', '소입로', 2, 3
    UNION ALL SELECT '소입로 3존', '소입로', 3, 4
    UNION ALL SELECT '소입로 4존', '소입로', 4, 5
    UNION ALL SELECT '소입로 5존', '소입로', 5, 6
    UNION ALL SELECT '유조', '유조', NULL, 7
    UNION ALL SELECT '유절', '유절', NULL, 8
    UNION ALL SELECT '중간세척', '중간세척', NULL, 9
    UNION ALL SELECT '소려로 1존', '소려로', 1, 10
    UNION ALL SELECT '소려로 2존', '소려로', 2, 11
    UNION ALL SELECT '소려로 3존', '소려로', 3, 12
    UNION ALL SELECT '소려로 4존', '소려로', 4, 13
    UNION ALL SELECT '방청', '방청', NULL, 14
) v
WHERE e.equip_code = 'MBF2';

-- MBF3: 소입로 5존 · 소려로 4존
INSERT IGNORE INTO base_equipment_unit (equip_id, unit_name, unit_type, zone_no, sort_order, reg_user_name)
SELECT e.equip_id, v.unit_name, v.unit_type, v.zone_no, v.sort_order, '시스템'
FROM base_equipment e
JOIN (
    SELECT 'x' AS unit_name, 'x' AS unit_type, NULL AS zone_no, 0 AS sort_order FROM DUAL WHERE 1 = 0
    UNION ALL SELECT '전세척', '전세척', NULL, 1
    UNION ALL SELECT '소입로 1존', '소입로', 1, 2
    UNION ALL SELECT '소입로 2존', '소입로', 2, 3
    UNION ALL SELECT '소입로 3존', '소입로', 3, 4
    UNION ALL SELECT '소입로 4존', '소입로', 4, 5
    UNION ALL SELECT '소입로 5존', '소입로', 5, 6
    UNION ALL SELECT '유조', '유조', NULL, 7
    UNION ALL SELECT '유절', '유절', NULL, 8
    UNION ALL SELECT '중간세척', '중간세척', NULL, 9
    UNION ALL SELECT '소려로 1존', '소려로', 1, 10
    UNION ALL SELECT '소려로 2존', '소려로', 2, 11
    UNION ALL SELECT '소려로 3존', '소려로', 3, 12
    UNION ALL SELECT '소려로 4존', '소려로', 4, 13
    UNION ALL SELECT '방청', '방청', NULL, 14
) v
WHERE e.equip_code = 'MBF3';

-- MBF4: 소입로 3존 · 소려로 3존
INSERT IGNORE INTO base_equipment_unit (equip_id, unit_name, unit_type, zone_no, sort_order, reg_user_name)
SELECT e.equip_id, v.unit_name, v.unit_type, v.zone_no, v.sort_order, '시스템'
FROM base_equipment e
JOIN (
    SELECT 'x' AS unit_name, 'x' AS unit_type, NULL AS zone_no, 0 AS sort_order FROM DUAL WHERE 1 = 0
    UNION ALL SELECT '전세척', '전세척', NULL, 1
    UNION ALL SELECT '소입로 1존', '소입로', 1, 2
    UNION ALL SELECT '소입로 2존', '소입로', 2, 3
    UNION ALL SELECT '소입로 3존', '소입로', 3, 4
    UNION ALL SELECT '유조', '유조', NULL, 5
    UNION ALL SELECT '유절', '유절', NULL, 6
    UNION ALL SELECT '중간세척', '중간세척', NULL, 7
    UNION ALL SELECT '소려로 1존', '소려로', 1, 8
    UNION ALL SELECT '소려로 2존', '소려로', 2, 9
    UNION ALL SELECT '소려로 3존', '소려로', 3, 10
    UNION ALL SELECT '방청', '방청', NULL, 11
) v
WHERE e.equip_code = 'MBF4';

-- MBF5: 소입로 4존 · 소려로 4존
INSERT IGNORE INTO base_equipment_unit (equip_id, unit_name, unit_type, zone_no, sort_order, reg_user_name)
SELECT e.equip_id, v.unit_name, v.unit_type, v.zone_no, v.sort_order, '시스템'
FROM base_equipment e
JOIN (
    SELECT 'x' AS unit_name, 'x' AS unit_type, NULL AS zone_no, 0 AS sort_order FROM DUAL WHERE 1 = 0
    UNION ALL SELECT '전세척', '전세척', NULL, 1
    UNION ALL SELECT '소입로 1존', '소입로', 1, 2
    UNION ALL SELECT '소입로 2존', '소입로', 2, 3
    UNION ALL SELECT '소입로 3존', '소입로', 3, 4
    UNION ALL SELECT '소입로 4존', '소입로', 4, 5
    UNION ALL SELECT '유조', '유조', NULL, 6
    UNION ALL SELECT '유절', '유절', NULL, 7
    UNION ALL SELECT '중간세척', '중간세척', NULL, 8
    UNION ALL SELECT '소려로 1존', '소려로', 1, 9
    UNION ALL SELECT '소려로 2존', '소려로', 2, 10
    UNION ALL SELECT '소려로 3존', '소려로', 3, 11
    UNION ALL SELECT '소려로 4존', '소려로', 4, 12
    UNION ALL SELECT '방청', '방청', NULL, 13
) v
WHERE e.equip_code = 'MBF5';

-- MBF6: 소입로 4존 · 소려로 4존
INSERT IGNORE INTO base_equipment_unit (equip_id, unit_name, unit_type, zone_no, sort_order, reg_user_name)
SELECT e.equip_id, v.unit_name, v.unit_type, v.zone_no, v.sort_order, '시스템'
FROM base_equipment e
JOIN (
    SELECT 'x' AS unit_name, 'x' AS unit_type, NULL AS zone_no, 0 AS sort_order FROM DUAL WHERE 1 = 0
    UNION ALL SELECT '전세척', '전세척', NULL, 1
    UNION ALL SELECT '소입로 1존', '소입로', 1, 2
    UNION ALL SELECT '소입로 2존', '소입로', 2, 3
    UNION ALL SELECT '소입로 3존', '소입로', 3, 4
    UNION ALL SELECT '소입로 4존', '소입로', 4, 5
    UNION ALL SELECT '유조', '유조', NULL, 6
    UNION ALL SELECT '유절', '유절', NULL, 7
    UNION ALL SELECT '중간세척', '중간세척', NULL, 8
    UNION ALL SELECT '소려로 1존', '소려로', 1, 9
    UNION ALL SELECT '소려로 2존', '소려로', 2, 10
    UNION ALL SELECT '소려로 3존', '소려로', 3, 11
    UNION ALL SELECT '소려로 4존', '소려로', 4, 12
    UNION ALL SELECT '방청', '방청', NULL, 13
) v
WHERE e.equip_code = 'MBF6';
