package com.mes.common.error;

import org.apache.catalina.valves.ErrorReportValve;
import org.springframework.boot.web.embedded.tomcat.TomcatServletWebServerFactory;
import org.springframework.boot.web.server.WebServerFactoryCustomizer;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * 스프링에 닿기도 전에 Tomcat이 거절하는 요청(깨진 주소 · 너무 긴 주소 등)의 기본 오류 페이지에는
 * Tomcat 이름 · 버전("Apache Tomcat/10.1.x") · 상세 사유가 그대로 찍힌다. 그걸 숨긴다 — 공격자에게 서버 종류 · 버전을 알려 줄 이유가 없다.
 * (스프링까지 온 오류는 GlobalExceptionHandler · AppErrorController가 같은 모양의 오류 화면/JSON으로 처리한다.)
 */
@Configuration
public class QuietErrorReportValve {

    public static class Valve extends ErrorReportValve {
        public Valve() {
            setShowReport(false);
            setShowServerInfo(false);
        }
    }

    @Bean
    public WebServerFactoryCustomizer<TomcatServletWebServerFactory> quietTomcatErrors() {
        return factory -> factory.addContextCustomizers(context -> {
            if (context.getParent() instanceof org.apache.catalina.core.StandardHost host) {
                host.setErrorReportValveClass(Valve.class.getName());
            }
        });
    }
}
