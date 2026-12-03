-- 경도 규격: 호기 구분 없이 품번 · 검사 항목으로 하나 (2026-12-01 사용자 요청)
-- 같은 품번 · 검사 항목의 호기별 규격은 한계값이 모두 같았다(44건 → 9건). 가장 먼저 만든 규격 하나만 남기고,
-- 지운 규격을 가리키던 측정은 남긴 규격으로 옮긴다. 측정의 호기(equip_code)는 그대로 둔다.
-- 되돌리기: backup_hardness_spec_20261201.sql(같은 폴더, 커밋 제외)을 다시 넣는다.
USE db_ym_pro;

START TRANSACTION;

CREATE TEMPORARY TABLE tmp_keep_spec AS
SELECT part_no, item_name, MIN(spec_id) AS keep_id
FROM base_hardness_spec
GROUP BY part_no, item_name;

UPDATE quality_hardness_meas m
JOIN base_hardness_spec s ON s.spec_id = m.spec_id
JOIN tmp_keep_spec k ON k.part_no = s.part_no AND k.item_name = s.item_name
SET m.spec_id = k.keep_id
WHERE m.spec_id <> k.keep_id;

DELETE s FROM base_hardness_spec s
JOIN tmp_keep_spec k ON k.part_no = s.part_no AND k.item_name = s.item_name
WHERE s.spec_id <> k.keep_id;

UPDATE base_hardness_spec SET equip_code = '';

COMMIT;

DROP TEMPORARY TABLE tmp_keep_spec;

ALTER TABLE base_hardness_spec
    MODIFY COLUMN equip_code VARCHAR(20) NOT NULL DEFAULT '' COMMENT '쓰지 않음(2026-12-01부터 규격은 품번 기준)',
    DROP INDEX uq_base_hardness_spec_equip_part_item,
    ADD UNIQUE KEY uq_base_hardness_spec_part_item (part_no, item_name);
