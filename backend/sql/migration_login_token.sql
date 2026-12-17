-- 로그인 토큰(출입증) 저장 테이블 (2026-12-14)
-- 로그인 성공 시 발급한 토큰의 SHA-256 해시만 저장한다(원본 토큰은 저장하지 않음).
-- 서버(AuthTokenService)가 기동할 때 이 테이블이 없으면 같은 구조로 자동 생성하므로, 수동 실행을 빠뜨려도 로그인은 막히지 않는다.
CREATE TABLE IF NOT EXISTS base_login_token (
    token_id      BIGINT AUTO_INCREMENT PRIMARY KEY,
    token_hash    CHAR(64) NOT NULL COMMENT '토큰 SHA-256(원본 미저장)',
    user_id       BIGINT NOT NULL COMMENT 'base_user.user_id',
    created_at    DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    last_used_at  DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expires_at    DATETIME NOT NULL COMMENT '마지막 사용 후 N일(app.auth.idle-days), 쓰는 동안 자동 연장',
    UNIQUE KEY uq_base_login_token_hash (token_hash),
    KEY idx_base_login_token_user (user_id),
    KEY idx_base_login_token_exp (expires_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
