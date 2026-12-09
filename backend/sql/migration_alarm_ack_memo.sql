-- 경보모니터링 LAMP — 조치 메모 컬럼 (ez_scada)
-- 작업자가 빨간 램프를 눌러 조치중으로 바꿀 때 팝업에서 적은 메모. 비워 둘 수 있음.
-- C# LiveTagMonitorService는 INSERT 시 컬럼을 지정하므로(tag_id, occur_time, value_at_occur) 영향 없음.
USE ez_scada;

ALTER TABLE tb_alarm_history
  ADD COLUMN ack_memo VARCHAR(200) NULL COMMENT '조치 메모(LAMP 조치중 팝업)' AFTER user_state;
