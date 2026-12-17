-- 제품관리: 침탄깊이 기준(하한~상한, mm) 칸 추가 (2026-12-17 사용자 요청: 표면경도 · 심부경도 · 침탄깊이 3가지 검사 항목)
-- 기존 제품은 NULL(미입력)로 남는다. 되돌리기: migration_product_case_depth_revert.sql
USE db_ym_pro;

ALTER TABLE base_product
    ADD COLUMN case_depth_min DECIMAL(5,2) NULL COMMENT '침탄깊이 하한 (mm)' AFTER core_hard_unit,
    ADD COLUMN case_depth_max DECIMAL(5,2) NULL COMMENT '침탄깊이 상한 (mm)' AFTER case_depth_min;
