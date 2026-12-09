-- 경보모니터링 LAMP — 작업자 상태(조치중) 컬럼 (ez_scada)
-- 작업자가 깜빡이는 램프를 누르면 user_state='ACT', ack_time · ack_user를 채운다.
-- 신호가 0이 되면 C# 서버가 clear_time만 채우고, 화면은 clear_time으로 정상 처리한다.
-- C# LiveTagMonitorService는 INSERT 시 컬럼을 지정하므로(tag_id, occur_time, value_at_occur) 영향 없음.
USE ez_scada;

ALTER TABLE tb_alarm_history
  ADD COLUMN user_state VARCHAR(10) NULL COMMENT '작업자 상태 (ACT=조치중, NULL=미조치)' AFTER ack_user;
