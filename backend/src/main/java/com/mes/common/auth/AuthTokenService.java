package com.mes.common.auth;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.util.HexFormat;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import javax.sql.DataSource;

import jakarta.annotation.PostConstruct;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * 로그인 토큰(출입증) 발급 · 검증 · 폐기.
 *
 * <ul>
 *   <li>토큰은 32바이트 난수(64자 16진수). DB에는 원본이 아니라 SHA-256 해시만 저장한다(DB가 새도 토큰은 못 쓴다).</li>
 *   <li>마지막 사용 후 {@code app.auth.idle-days}일 동안 안 쓰면 만료. 쓰는 동안은 자동 연장(sliding)되어
 *       24시간 켜 두는 대형 모니터링 화면이 로그아웃되지 않는다.</li>
 *   <li>사용자가 사용 중지(use_yn='N')되거나 삭제되면 토큰이 있어도 통과하지 못한다.</li>
 *   <li>검증 결과를 30초만 메모리에 둔다 — 화면이 초당 여러 번 부르는 API가 매번 DB를 치지 않게 하는 용도.
 *       로그아웃 · 비밀번호 변경은 캐시도 같이 지우므로 즉시 반영된다.</li>
 * </ul>
 */
@Service
public class AuthTokenService {

    private static final Logger log = LoggerFactory.getLogger(AuthTokenService.class);

    private static final SecureRandom RANDOM = new SecureRandom();
    /** 검증 결과 메모리 보관 시간(ms) */
    private static final long CACHE_MS = 30_000L;
    private static final int CACHE_MAX = 2000;
    /** 마지막 사용 시각 · 만료 연장을 DB에 쓰는 최소 간격(분) — 요청마다 UPDATE 하지 않는다 */
    private static final int TOUCH_MINUTES = 5;

    private static final String DDL =
            "CREATE TABLE IF NOT EXISTS base_login_token ("
          + " token_id BIGINT AUTO_INCREMENT PRIMARY KEY,"
          + " token_hash CHAR(64) NOT NULL,"
          + " user_id BIGINT NOT NULL,"
          + " created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
          + " last_used_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
          + " expires_at DATETIME NOT NULL,"
          + " UNIQUE KEY uq_base_login_token_hash (token_hash),"
          + " KEY idx_base_login_token_user (user_id),"
          + " KEY idx_base_login_token_exp (expires_at)"
          + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private record Cached(Long userId, long validUntilMs) { }

    private final JdbcTemplate jdbc;
    private final int idleDays;
    private final Map<String, Cached> cache = new ConcurrentHashMap<>();
    private volatile boolean tableReady;

    public AuthTokenService(DataSource dataSource, @Value("${app.auth.idle-days:7}") int idleDays) {
        this.jdbc = new JdbcTemplate(dataSource);
        this.idleDays = Math.max(1, idleDays);
    }

    /** 서버가 켜질 때 테이블이 없으면 만든다(수동 마이그레이션을 빠뜨려도 로그인이 막히지 않게). DB가 아직 안 떠 있어도 서버 기동은 계속한다. */
    @PostConstruct
    void init() {
        ensureTable();
    }

    private synchronized void ensureTable() {
        if (tableReady) {
            return;
        }
        try {
            jdbc.execute(DDL);
            tableReady = true;
        } catch (Exception e) {
            log.warn("base_login_token 테이블 확인 실패(나중에 다시 시도): {}", e.getMessage());
        }
    }

    /** 로그인 성공 시 호출 — 새 토큰을 만들어 저장하고 원본 토큰을 돌려준다(원본은 이때만 존재한다). */
    public String issue(Long userId) {
        ensureTable();
        byte[] raw = new byte[32];
        RANDOM.nextBytes(raw);
        String token = HexFormat.of().formatHex(raw);
        jdbc.update("INSERT INTO base_login_token (token_hash, user_id, expires_at) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? DAY))",
                sha256(token), userId, idleDays);
        purgeExpired();
        return token;
    }

    /** 토큰이 유효하면 사용자 ID, 아니면 null. */
    public Long authenticate(String token) {
        if (token == null || token.length() < 32 || token.length() > 128) {
            return null;
        }
        String hash = sha256(token);
        long now = System.currentTimeMillis();
        Cached c = cache.get(hash);
        if (c != null && c.validUntilMs() > now) {
            return c.userId();
        }
        cache.remove(hash);
        ensureTable();

        List<long[]> rows = jdbc.query(
                "SELECT t.token_id, t.user_id, (t.last_used_at < DATE_SUB(NOW(), INTERVAL " + TOUCH_MINUTES + " MINUTE)) AS stale"
              + " FROM base_login_token t JOIN base_user u ON u.user_id = t.user_id"
              + " WHERE t.token_hash = ? AND t.expires_at > NOW() AND u.use_yn = 'Y'",
                (rs, i) -> new long[] { rs.getLong(1), rs.getLong(2), rs.getInt(3) },
                hash);
        if (rows.isEmpty()) {
            return null;
        }
        long[] r = rows.get(0);
        if (r[2] == 1) {
            jdbc.update("UPDATE base_login_token SET last_used_at = NOW(), expires_at = DATE_ADD(NOW(), INTERVAL ? DAY) WHERE token_id = ?",
                    idleDays, r[0]);
        }
        if (cache.size() >= CACHE_MAX) {
            cache.clear();
        }
        cache.put(hash, new Cached(r[1], now + CACHE_MS));
        return r[1];
    }

    /** 로그아웃 — 이 토큰만 폐기. */
    public void revoke(String token) {
        if (token == null || token.isBlank()) {
            return;
        }
        String hash = sha256(token);
        cache.remove(hash);
        ensureTable();
        jdbc.update("DELETE FROM base_login_token WHERE token_hash = ?", hash);
    }

    /**
     * 사용자의 토큰을 모두 폐기(비밀번호 변경 · 삭제 시). keepToken이 있으면 그 토큰만 남긴다
     * (관리자가 자기 비밀번호를 바꿨을 때 자기 자신이 튕기지 않도록).
     */
    public void revokeAllForUser(Long userId, String keepToken) {
        if (userId == null) {
            return;
        }
        String keepHash = (keepToken == null || keepToken.isBlank()) ? null : sha256(keepToken);
        cache.entrySet().removeIf(e -> userId.equals(e.getValue().userId()) && !e.getKey().equals(keepHash));
        ensureTable();
        if (keepHash == null) {
            jdbc.update("DELETE FROM base_login_token WHERE user_id = ?", userId);
        } else {
            jdbc.update("DELETE FROM base_login_token WHERE user_id = ? AND token_hash <> ?", userId, keepHash);
        }
    }

    /** 만료됐거나 주인(사용자)이 없어진 토큰 정리. 로그인 때마다 가볍게 돈다. */
    private void purgeExpired() {
        try {
            jdbc.update("DELETE t FROM base_login_token t LEFT JOIN base_user u ON u.user_id = t.user_id"
                    + " WHERE t.expires_at < NOW() OR u.user_id IS NULL");
        } catch (Exception e) {
            log.warn("만료 토큰 정리 실패: {}", e.getMessage());
        }
    }

    private static String sha256(String s) {
        try {
            return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(s.getBytes(StandardCharsets.UTF_8)));
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }
}
