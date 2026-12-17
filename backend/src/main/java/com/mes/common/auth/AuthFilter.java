package com.mes.common.auth;

import java.io.IOException;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpMethod;
import org.springframework.http.HttpStatus;
import org.springframework.web.filter.OncePerRequestFilter;

import com.mes.common.error.ErrorResponder;

/**
 * 모든 요청의 "출입증 검사" — 서블릿 필터라서 스프링이 주소를 컨트롤러에 연결하기 <b>전에</b> 실행된다.
 * (컨트롤러 단계의 인터셉터는 메서드가 틀린 요청(405) 등을 놓쳐서, 토큰 없이도 주소가 있는지 알아낼 수 있었다.)
 *
 * <p>통과: 로그인 · 로그인 전 문의 등록 · 화면 오류 보고(공개 목록), CORS 사전 요청(OPTIONS), 유효한 토큰이 있는 요청.<br>
 * 차단: 그 외 전부 401 — 컨트롤러는 실행되지 않는다.</p>
 *
 * <p>토큰은 {@code Authorization: Bearer 토큰} 헤더로 받는다. 이미지 · 첨부파일은 브라우저가 직접 불러와
 * 헤더를 못 싣기 때문에 GET/HEAD에 한해 {@code ?access_token=토큰}도 받는다.</p>
 *
 * <p>{@code app.auth.enforce=false}(환경변수 AUTH_ENFORCE=false)면 막지 않고 "토큰 없는 요청"만 로그에 남긴다(점검용 · 긴급 해제용).</p>
 */
public class AuthFilter extends OncePerRequestFilter {

    public static final String ATTR_USER_ID = "auth.userId";
    public static final String ATTR_TOKEN = "auth.token";

    private static final Logger log = LoggerFactory.getLogger(AuthFilter.class);

    private final AuthTokenService tokens;
    private final ErrorResponder responder;
    private final boolean enforce;

    public AuthFilter(AuthTokenService tokens, ErrorResponder responder, boolean enforce) {
        this.tokens = tokens;
        this.responder = responder;
        this.enforce = enforce;
        if (!enforce) {
            log.warn("[AUTH] app.auth.enforce=false — 로그인 검사를 하지 않고 기록만 합니다(점검 모드).");
        }
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String method = request.getMethod();
        if (HttpMethod.OPTIONS.matches(method)) {
            chain.doFilter(request, response); // CORS 사전 요청
            return;
        }
        String path = request.getRequestURI();
        String token = extractToken(request, method);

        if (isPublic(method, path)) {
            // 공개 경로라도 유효한 토큰이 있으면 누가 보냈는지는 알아 둔다(오류 기록의 아이디용). 실패해도 통과.
            if (token != null) {
                try {
                    Long uid = tokens.authenticate(token);
                    if (uid != null) {
                        request.setAttribute(ATTR_USER_ID, uid);
                        request.setAttribute(ATTR_TOKEN, token);
                    }
                } catch (Exception ignore) {
                    // 공개 경로는 항상 통과
                }
            }
            chain.doFilter(request, response);
            return;
        }

        Long userId;
        try {
            userId = token == null ? null : tokens.authenticate(token);
        } catch (Exception e) {
            // 토큰 저장소(DB)를 못 읽으면 안전하게 막는다
            log.error("로그인 토큰 확인 실패: {}", e.getMessage());
            responder.write(request, response, HttpStatus.SERVICE_UNAVAILABLE, "COMMON_503",
                    "서비스를 일시적으로 이용할 수 없습니다. 잠시 후 다시 시도해주세요.", "토큰 저장소 오류: " + e.getClass().getSimpleName());
            return;
        }
        if (userId != null) {
            request.setAttribute(ATTR_USER_ID, userId);
            request.setAttribute(ATTR_TOKEN, token);
            chain.doFilter(request, response);
            return;
        }

        if (!enforce) {
            log.warn("[AUTH-DETECT] 토큰 없음/무효 — 점검 모드라 통과: {} {}", method, path);
            chain.doFilter(request, response);
            return;
        }
        responder.write(request, response, HttpStatus.UNAUTHORIZED, "COMMON_401",
                "로그인이 필요하거나 로그인 시간이 만료되었습니다. 다시 로그인해주세요.",
                token == null ? "토큰 없음" : "토큰 무효 또는 만료");
    }

    /** 로그인 전에 쓰는 것만 연다: 로그인, 로그인 화면의 요청 · 문의 등록, 화면 오류 보고(로그인 정보가 이미 없어진 화면도 보고할 수 있어야 한다). */
    private static boolean isPublic(String method, String path) {
        return HttpMethod.POST.matches(method)
                && ("/api/base/login".equals(path) || "/api/base/inquiry".equals(path) || "/api/base/errorLog".equals(path));
    }

    private static String extractToken(HttpServletRequest request, String method) {
        String h = request.getHeader("Authorization");
        if (h != null && h.regionMatches(true, 0, "Bearer ", 0, 7)) {
            String t = h.substring(7).trim();
            return t.isEmpty() ? null : t;
        }
        if (HttpMethod.GET.matches(method) || HttpMethod.HEAD.matches(method)) {
            String q = request.getParameter("access_token");
            if (q != null && !q.isBlank()) {
                return q.trim();
            }
        }
        return null;
    }
}
