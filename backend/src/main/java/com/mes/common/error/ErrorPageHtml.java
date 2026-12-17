package com.mes.common.error;

import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.util.regex.Pattern;

import jakarta.servlet.http.HttpServletRequest;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * 브라우저가 주소창 · iframe(첨부파일 미리보기)으로 직접 연 요청이 실패했을 때 JSON 대신 보여 주는 오류 화면.
 * 프론트(화면 쪽)의 오류 화면과 같은 모양 — 흰 바탕, 가는 선, 먹색/회색 글자, YM 로고. 폰 화면에도 맞춘다(반응형).
 * 화면에는 고정 문구와 숫자(오류 번호 · 시각 · 접수번호)만 넣는다 — 요청에서 온 글자는 넣지 않는다(스크립트 삽입 방지).
 */
@Component
public class ErrorPageHtml {

    private static final DateTimeFormatter TIME = DateTimeFormatter.ofPattern("yyyy-MM-dd HH:mm:ss");
    private static final Pattern SAFE_HOST = Pattern.compile("[A-Za-z0-9.\\-]{1,100}");

    private final String logoSvg;
    private final int frontendPort;

    public ErrorPageHtml(@Value("${app.frontend-port:5051}") int frontendPort) {
        this.frontendPort = frontendPort;
        String svg = "";
        try (InputStream in = getClass().getResourceAsStream("/error/logo.svg")) {
            if (in != null) {
                svg = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            }
        } catch (Exception ignore) {
            // 로고가 없어도 오류 화면은 나온다
        }
        this.logoSvg = svg;
    }

    /** 상태 코드별 제목 */
    static String titleOf(int status) {
        return switch (status) {
            case 400 -> "잘못된 요청입니다";
            case 401 -> "보안 오류 · 로그인이 필요합니다";
            case 403 -> "접근 권한이 없습니다";
            case 404 -> "페이지를 찾을 수 없습니다";
            case 405 -> "허용되지 않는 요청입니다";
            case 413 -> "파일 크기가 너무 큽니다";
            case 415 -> "지원하지 않는 형식입니다";
            case 503 -> "서비스를 일시적으로 이용할 수 없습니다";
            default -> "서버 오류가 발생했습니다";
        };
    }

    public String render(HttpServletRequest req, int status, String message, Long errorId) {
        String host = req.getServerName();
        if (host == null || !SAFE_HOST.matcher(host).matches()) {
            host = "localhost";
        }
        String loginUrl = "http://" + host + ":" + frontendPort + "/login";
        String homeUrl = "http://" + host + ":" + frontendPort + "/";
        boolean auth = status == 401;

        String info = "<div class=\"row\"><span>일시</span><b>" + TIME.format(LocalDateTime.now()) + "</b></div>"
                + (errorId != null ? "<div class=\"row\"><span>접수번호</span><b>" + errorId + "</b></div>" : "");
        String buttons = auth
                ? "<a class=\"btn primary\" href=\"" + loginUrl + "\">로그인 화면으로</a><button class=\"btn\" type=\"button\" onclick=\"history.back()\">이전 화면</button>"
                : "<button class=\"btn primary\" type=\"button\" onclick=\"history.back()\">이전 화면</button><a class=\"btn\" href=\"" + homeUrl + "\">처음으로</a>";

        return "<!doctype html><html lang=\"ko\"><head><meta charset=\"utf-8\">"
                + "<meta name=\"viewport\" content=\"width=device-width,initial-scale=1\">"
                + "<title>" + status + " · " + titleOf(status) + "</title><style>"
                + "*{box-sizing:border-box}html,body{margin:0;height:100%}"
                + "body{background:#f3f4f6;color:#1b1f24;font-family:Pretendard,'Malgun Gothic','Apple SD Gothic Neo',sans-serif;"
                + "display:flex;align-items:center;justify-content:center;padding:16px}"
                + ".card{width:100%;max-width:520px;background:#fff;border:1px solid #e1e4e8;border-radius:8px;padding:40px 36px}"
                + ".logo{display:block;height:40px;margin:0 0 28px}.logo svg{height:100%;width:auto;display:block}"
                + ".code{font-size:64px;font-weight:700;letter-spacing:2px;color:#cfd4da;line-height:1;margin:0 0 14px}"
                + "h1{font-size:20px;margin:0 0 8px;font-weight:700}"
                + "p{margin:0 0 22px;font-size:14px;line-height:1.6;color:#57606a}"
                + ".info{border-top:1px solid #eceef1;padding-top:14px;margin-bottom:24px;font-size:13px;color:#7d858f}"
                + ".row{display:flex;gap:12px;padding:2px 0}.row span{width:64px;flex:none}.row b{font-weight:500;color:#57606a}"
                + ".btns{display:flex;gap:8px;flex-wrap:wrap}"
                + ".btn{display:inline-flex;align-items:center;justify-content:center;min-height:40px;padding:0 18px;border:1px solid #cfd4da;"
                + "border-radius:6px;background:#fff;color:#1b1f24;font:inherit;font-size:14px;text-decoration:none;cursor:pointer}"
                + ".btn.primary{border:1.5px solid #1b1f24;font-weight:600}.btn:hover{background:#f8f9fa}"
                + "@media(max-width:520px){.card{padding:28px 20px}.code{font-size:52px}.btns{flex-direction:column}.btn{width:100%;min-height:46px}}"
                + "</style></head><body><main class=\"card\" role=\"alert\">"
                + "<div class=\"logo\">" + logoSvg + "</div>"
                + "<div class=\"code\">" + status + "</div>"
                + "<h1>" + titleOf(status) + "</h1>"
                + "<p>" + escape(message) + "</p>"
                + "<div class=\"info\">" + info + "</div>"
                + "<div class=\"btns\">" + buttons + "</div>"
                + "</main></body></html>";
    }

    private static String escape(String s) {
        if (s == null) {
            return "";
        }
        return s.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;").replace("\"", "&quot;");
    }
}
