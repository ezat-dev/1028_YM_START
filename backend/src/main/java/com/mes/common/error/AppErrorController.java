package com.mes.common.error;

import jakarta.servlet.RequestDispatcher;
import jakarta.servlet.http.HttpServletRequest;

import org.springframework.boot.web.servlet.error.ErrorController;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.web.bind.annotation.RequestMapping;

/**
 * 컨트롤러 예외 처리기(GlobalExceptionHandler)까지 오지 못하고 서블릿 컨테이너(Tomcat) 단계에서 난 오류의 마지막 그물.
 * 예) 깨진 주소 · 잘못된 헤더로 나는 400. 스프링 기본 오류 화면(Whitelabel) 대신 같은 모양의 오류 응답과 기록을 남긴다.
 */
@Controller
public class AppErrorController implements ErrorController {

    private final ErrorResponder responder;

    public AppErrorController(ErrorResponder responder) {
        this.responder = responder;
    }

    @RequestMapping("/error")
    public ResponseEntity<Object> error(HttpServletRequest req) {
        Object s = req.getAttribute(RequestDispatcher.ERROR_STATUS_CODE);
        int code = s instanceof Integer i ? i : 500;
        HttpStatus status = HttpStatus.resolve(code);
        if (status == null || !status.isError()) {
            status = HttpStatus.INTERNAL_SERVER_ERROR;
        }
        String message = switch (status.value()) {
            case 400 -> "요청 형식이 올바르지 않습니다.";
            case 404 -> "요청한 주소를 찾을 수 없습니다.";
            case 405 -> "허용되지 않는 요청 방식입니다.";
            case 413 -> "업로드한 파일이 너무 큽니다.";
            case 503 -> "서비스를 일시적으로 이용할 수 없습니다. 잠시 후 다시 시도해주세요.";
            default -> "서버 내부 오류가 발생했습니다.";
        };
        return responder.entity(req, status, "COMMON_" + status.value(), message, status.value() + " (서블릿 단계 오류)");
    }
}
