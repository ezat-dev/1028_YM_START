-- TREND 설비별 화면 설정 (2026-12-04) — ez_scada
-- 펜 색 · Y축 배정(1~3) · Y축 범위 · X축 표시를 설비마다 JSON으로 저장한다.
-- 펜 이름은 이 표가 아니라 tb_temp_tag.trend_name을 바로 고친다(예시 펜만 JSON names).
CREATE TABLE IF NOT EXISTS tb_trend_cfg (
  equip_id VARCHAR(20) NOT NULL PRIMARY KEY COMMENT '설비(MBF1~MBF6)',
  cfg_json TEXT        NOT NULL COMMENT '{ pens:{colName:{color,axis}}, names:{}, yAxes:[{title,min,max,tick}], xAxis:{format,grid,tickMin} }',
  upd_user VARCHAR(50) NULL COMMENT '마지막으로 바꾼 사용자',
  upd_dt   TIMESTAMP   NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
) DEFAULT CHARSET = utf8mb4 COMMENT = 'TREND 설비별 화면 설정';
