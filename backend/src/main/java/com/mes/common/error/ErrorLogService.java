package com.mes.common.error;

import java.sql.PreparedStatement;
import java.sql.Statement;
import java.util.Arrays;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import java.util.stream.Collectors;

import javax.sql.DataSource;

import jakarta.annotation.PostConstruct;
import jakarta.servlet.http.HttpServletRequest;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Service;

import com.mes.common.auth.AuthFilter;
import com.mes.common.util.LocalIp;

/**
 * 오류 화면(401 · 403 · 404 · 405 · 500 …)이 나갈 때마다 base_error_log에 1건씩 남긴다.
 * 남기는 것: 시각 · 아이디 · IP · 접속 URL · 파라미터(쿼리) · 메서드 · 접속 브라우저 · 사유.
 *
 * <ul>
 *   <li>요청 바디(JSON)는 저장하지 않는다 — 비밀번호 같은 값이 섞일 수 있어서. 파라미터는 주소 뒤 쿼리만 저장하고,
 *       token · password 등이 들어간 항목의 값은 *** 로 가린다.</li>
 *   <li>같은 IP가 같은 주소로 같은 오류를 반복하면 60초에 1번만 남긴다(주기적으로 호출하는 화면 · 스캐너가 표를 채우지 못하게).</li>
 *   <li>기록하다 실패해도 원래 오류 응답은 그대로 나간다(예외를 밖으로 던지지 않는다). 180일이 지난 기록은 서버를 켤 때 지운다.</li>
 * </ul>
 */
@Service
public class ErrorLogService {

    private static final Logger log = LoggerFactory.getLogger(ErrorLogService.class);

    private static final String DDL =
            "CREATE TABLE IF NOT EXISTS base_error_log ("
          + " log_id BIGINT AUTO_INCREMENT PRIMARY KEY,"
          + " occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,"
          + " error_code INT NOT NULL,"
          + " source VARCHAR(10) NOT NULL,"
          + " user_id BIGINT NULL,"
          + " login_id VARCHAR(50) NULL,"
          + " client_ip VARCHAR(50) NULL,"
          + " http_method VARCHAR(10) NULL,"
          + " request_url VARCHAR(500) NULL,"
          + " query_string VARCHAR(1000) NULL,"
          + " referer VARCHAR(500) NULL,"
          + " user_agent VARCHAR(300) NULL,"
          + " message VARCHAR(500) NULL,"
          + " KEY idx_base_error_log_dt (occurred_at),"
          + " KEY idx_base_error_log_code (error_code, occurred_at)"
          + ") ENGINE=InnoDB DEFAULT CHARSET=utf8mb4";

    private static final String INSERT =
            "INSERT INTO base_error_log (error_code, source, user_id, login_id, client_ip, http_method, request_url,"
          + " query_string, referer, user_agent, message) VALUES (?,?,?,?,?,?,?,?,?,?,?)";

    /** 값을 가릴 파라미터 이름 */
    private static final Pattern SENSITIVE = Pattern.compile("token|pass|pwd|secret|authorization|auth", Pattern.CASE_INSENSITIVE);
    private static final long THROTTLE_MS = 60_000L;
    private static final int CLIENT_REPORTS_PER_MIN = 20;

    private final JdbcTemplate jdbc;
    private final Map<String, Long> recent = new ConcurrentHashMap<>();
    private final Map<String, long[]> clientWindow = new ConcurrentHashMap<>();
    private volatile boolean tableReady;

    public ErrorLogService(DataSource dataSource) {
        this.jdbc = new JdbcTemplate(dataSource);
    }

    @PostConstruct
    void init() {
        ensureTable();
        try {
            jdbc.update("DELETE FROM base_error_log WHERE occurred_at < DATE_SUB(NOW(), INTERVAL 180 DAY)");
        } catch (Exception e) {
            log.warn("오래된 오류 기록 정리 실패: {}", e.getMessage());
        }
    }

    private synchronized void ensureTable() {
        if (tableReady) {
            return;
        }
        try {
            jdbc.execute(DDL);
            tableReady = true;
        } catch (Exception e) {
            log.warn("base_error_log 테이블 확인 실패(나중에 다시 시도): {}", e.getMessage());
        }
    }

    /** 서버가 직접 본 오류(401 · 404 · 500 …). 남겼으면 접수번호, 건너뛰었거나 실패하면 null. */
    public Long logServer(HttpServletRequest req, int status, String message) {
        String uri = req.getRequestURI();
        String forwarded = attr(req, "jakarta.servlet.error.request_uri"); // /error 로 넘어온 경우 원래 주소
        if (forwarded != null) {
            uri = forwarded;
        }
        String ip = LocalIp.resolve(req.getRemoteAddr());
        if (throttled(status + "|" + ip + "|" + req.getMethod() + "|" + uri)) {
            return null;
        }
        return insert(status, "SERVER", userOf(req, status), ip, req.getMethod(), uri, req.getQueryString(),
                req.getHeader("Referer"), req.getHeader("User-Agent"), message);
    }

    /** 브라우저 화면이 보고한 오류(없는 화면 주소 · 화면 그리기 실패). 한도를 넘으면 null. */
    public Long logClient(HttpServletRequest req, int code, String url, String query, String message) {
        String ip = LocalIp.resolve(req.getRemoteAddr());
        if (overClientLimit(ip)) {
            return null;
        }
        return insert(code, "CLIENT", userOf(req, code), ip, "PAGE", url, query,
                req.getHeader("Referer"), req.getHeader("User-Agent"), message);
    }

    private Long insert(int code, String source, Long userId, String ip, String method, String url, String query,
                        String referer, String userAgent, String message) {
        try {
            ensureTable();
            String loginId = null;
            if (userId != null) {
                try {
                    loginId = jdbc.queryForObject("SELECT login_id FROM base_user WHERE user_id = ?", String.class, userId);
                } catch (Exception ignore) {
                    // 아이디를 못 찾아도 기록은 남긴다
                }
            }
            KeyHolder kh = new GeneratedKeyHolder();
            final String q = cut(maskQuery(query), 1000);
            final String u = cut(url, 500);
            final String lid = loginId;
            jdbc.update(con -> {
                PreparedStatement ps = con.prepareStatement(INSERT, Statement.RETURN_GENERATED_KEYS);
                ps.setInt(1, code);
                ps.setString(2, source);
                if (userId == null) ps.setNull(3, java.sql.Types.BIGINT); else ps.setLong(3, userId);
                ps.setString(4, lid);
                ps.setString(5, cut(ip, 50));
                ps.setString(6, cut(method, 10));
                ps.setString(7, u);
                ps.setString(8, q);
                ps.setString(9, cut(referer, 500));
                ps.setString(10, cut(userAgent, 300));
                ps.setString(11, cut(message, 500));
                return ps;
            }, kh);
            return kh.getKey() == null ? null : kh.getKey().longValue();
        } catch (Exception e) {
            log.warn("오류 기록 저장 실패(원래 응답은 그대로 나감): {}", e.getMessage());
            return null;
        }
    }

    /** 로그인한 사용자라면 그 ID. 401(토큰이 없거나 틀림)은 확인할 사용자가 없으니 다시 조회하지 않는다. */
    private Long userOf(HttpServletRequest req, int status) {
        Object uid = req.getAttribute(AuthFilter.ATTR_USER_ID);
        return uid instanceof Long l ? l : null;
    }

    private boolean throttled(String key) {
        long now = System.currentTimeMillis();
        if (recent.size() > 5000) {
            recent.clear();
        }
        Long last = recent.get(key);
        if (last != null && now - last < THROTTLE_MS) {
            return true;
        }
        recent.put(key, now);
        return false;
    }

    private boolean overClientLimit(String ip) {
        long now = System.currentTimeMillis();
        if (clientWindow.size() > 5000) {
            clientWindow.clear();
        }
        long[] w = clientWindow.computeIfAbsent(ip, k -> new long[] { now, 0 });
        synchronized (w) {
            if (now - w[0] > 60_000L) {
                w[0] = now;
                w[1] = 0;
            }
            return ++w[1] > CLIENT_REPORTS_PER_MIN;
        }
    }

    /** token · password 같은 이름의 파라미터는 값을 *** 로 가린다. */
    static String maskQuery(String q) {
        if (q == null || q.isEmpty()) {
            return q;
        }
        return Arrays.stream(q.split("&")).map(p -> {
            int i = p.indexOf('=');
            String k = i < 0 ? p : p.substring(0, i);
            return SENSITIVE.matcher(k).find() ? k + "=***" : p;
        }).collect(Collectors.joining("&"));
    }

    private static String attr(HttpServletRequest req, String name) {
        Object v = req.getAttribute(name);
        return v instanceof String s ? s : null;
    }

    private static String cut(String s, int max) {
        if (s == null) {
            return null;
        }
        return s.length() <= max ? s : s.substring(0, max);
    }
}
