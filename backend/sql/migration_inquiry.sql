-- 로그인 화면 > 요청 · 문의 (2026-12-03). 로그인 전에도 남길 수 있다. 관리자는 이 테이블을 직접 본다.
CREATE TABLE IF NOT EXISTS base_inquiry (
    inquiry_id   BIGINT AUTO_INCREMENT PRIMARY KEY,
    page_name    VARCHAR(100) NOT NULL DEFAULT '기타' COMMENT '관련 페이지(메뉴 이름, 기본 기타)',
    content      VARCHAR(2000) NOT NULL COMMENT '요청 · 문의 내용',
    login_id     VARCHAR(50) NULL COMMENT '로그인 칸에 적혀 있던 아이디(없으면 NULL)',
    client_ip    VARCHAR(50) NULL,
    handled_yn   CHAR(1) NOT NULL DEFAULT 'N' COMMENT '처리 여부 — 관리자가 직접 Y로',
    created_dt   DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
