package com.mes.common.auth;

import org.springframework.beans.factory.annotation.Value;
import org.springframework.boot.web.servlet.FilterRegistrationBean;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.core.Ordered;

import com.mes.common.error.ErrorResponder;

/**
 * 로그인 검사 필터 등록. 순서: (1) CORS 필터(CorsConfig) → (2) 이 검사 필터 → 스프링 MVC.
 * CORS가 먼저 돌아야 401 응답에도 CORS 헤더가 붙어 브라우저 화면이 401을 읽고 '로그인 만료' 처리를 할 수 있다.
 */
@Configuration
public class AuthWebConfig {

    @Bean
    public FilterRegistrationBean<AuthFilter> authFilterRegistration(AuthTokenService tokens, ErrorResponder responder,
                                                                     @Value("${app.auth.enforce:true}") boolean enforce) {
        FilterRegistrationBean<AuthFilter> reg = new FilterRegistrationBean<>(new AuthFilter(tokens, responder, enforce));
        reg.addUrlPatterns("/*");
        reg.setOrder(Ordered.HIGHEST_PRECEDENCE + 10);
        return reg;
    }
}
