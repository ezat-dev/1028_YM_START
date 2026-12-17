-- 오류 화면 호출 기록 (2026-12-14)
-- 401 · 403 · 404 · 405 · 413 · 500 · 503 오류 응답이 나갈 때마다 1건: 시각 · 아이디 · IP · 접속 URL · 파라미터(쿼리) · 사유.
-- 요청 바디는 저장하지 않고, token/password 등 이름의 파라미터 값은 *** 로 가린다. 180일 지난 기록은 서버를 켤 때 지운다.
-- 서버(ErrorLogService)가 기동할 때 이 테이블이 없으면 같은 구조로 자동 생성한다.
CREATE TABLE IF NOT EXISTS base_error_log (
    log_id        BIGINT AUTO_INCREMENT PRIMARY KEY,
    occurred_at   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '발생 시각',
    error_code    INT NOT NULL COMMENT '401/403/404/405/413/500/503 등',
    source        VARCHAR(10) NOT NULL COMMENT 'SERVER=서버가 직접 본 오류, CLIENT=화면이 보고한 오류',
    user_id       BIGINT NULL COMMENT '로그인한 사용자(유효한 토큰이 있을 때만)',
    login_id      VARCHAR(50) NULL,
    client_ip     VARCHAR(50) NULL,
    http_method   VARCHAR(10) NULL COMMENT 'GET/POST/…, 화면 보고는 PAGE',
    request_url   VARCHAR(500) NULL COMMENT '접속한 주소(경로)',
    query_string  VARCHAR(1000) NULL COMMENT '파라미터(쿼리). token/password 등은 ***',
    referer       VARCHAR(500) NULL,
    user_agent    VARCHAR(300) NULL,
    message       VARCHAR(500) NULL COMMENT '사유',
    KEY idx_base_error_log_dt (occurred_at),
    KEY idx_base_error_log_code (error_code, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
