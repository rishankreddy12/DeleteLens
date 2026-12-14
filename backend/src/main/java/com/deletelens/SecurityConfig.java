package com.deletelens;

import java.util.Map;
import java.util.concurrent.atomic.AtomicInteger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.*;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.core.userdetails.*;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.provisioning.InMemoryUserDetailsManager;
import org.springframework.security.web.SecurityFilterChain;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.security.web.util.matcher.AntPathRequestMatcher;
import org.springframework.web.bind.annotation.*;

@Configuration
@RestController
class SecurityConfig {

  private final AtomicInteger failures = new AtomicInteger();
  private final org.slf4j.Logger log = LoggerFactory.getLogger(
    SecurityConfig.class
  );
  private volatile long retryAt;

  boolean throttled() {
    return System.currentTimeMillis() < retryAt;
  }

  @Bean
  UserDetailsService owner() {
    var credential = System.getenv("DL_OWNER_PASSWORD");
    if (
      credential == null || credential.length() < 16 || credential.length() > 64
    ) throw new IllegalStateException(
      "Use the Windows launcher to configure the owner credential."
    );
    return new InMemoryUserDetailsManager(
      User.withUsername("owner")
        .password("{bcrypt}" + new BCryptPasswordEncoder(12).encode(credential))
        .roles("OWNER")
        .build()
    );
  }

  @Bean
  SecurityFilterChain security(HttpSecurity http) throws Exception {
    return http
      .authorizeHttpRequests(auth ->
        auth
          .requestMatchers(
            "/login.html",
            "/signin.js",
            "/signin.css",
            "/assets/deletelens.svg",
            "/session/token",
            "/error"
          )
          .permitAll()
          .anyRequest()
          .hasRole("OWNER")
      )
      .requestCache(cache -> cache.disable())
      .exceptionHandling(x ->
        x.defaultAuthenticationEntryPointFor(
          (req, res, ex) -> res.sendError(401),
          new AntPathRequestMatcher("/api/**")
        )
      )
      .formLogin(form ->
        form
          .loginPage("/login.html")
          .loginProcessingUrl("/session/login")
          .successHandler((req, res, auth) -> {
            failures.set(0);
            retryAt = 0;
            log.info("Owner signed in");
            res.sendRedirect("/");
          })
          .failureHandler((req, res, e) -> {
            if (failures.incrementAndGet() >= 5) {
              retryAt = System.currentTimeMillis() + 60000;
              failures.set(0);
            }
            log.warn("Owner sign-in failed");
            res.sendRedirect("/login.html?error");
          })
          .permitAll()
      )
      .logout(x ->
        x
          .logoutUrl("/session/logout")
          .invalidateHttpSession(true)
          .deleteCookies("DLSESSION")
          .logoutSuccessUrl("/login.html?out")
      )
      .headers(h ->
        h.contentSecurityPolicy(p ->
          p.policyDirectives(
            "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'; form-action 'self'; base-uri 'none'; object-src 'none'"
          )
        )
      )
      .sessionManagement(s ->
        s.sessionFixation(f -> f.changeSessionId()).maximumSessions(1)
      )
      .build();
  }

  @GetMapping("/workspaces/{slug}")
  org.springframework.web.servlet.ModelAndView workspacePage() {
    return new org.springframework.web.servlet.ModelAndView("forward:/index.html");
  }

  @GetMapping("/session/token")
  Map<String, String> token(CsrfToken csrf) {
    return Map.of("token", csrf.getToken());
  }
}
