package com.deletelens;

import jakarta.servlet.*;
import jakarta.servlet.http.*;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
class LocalAccess extends OncePerRequestFilter {

  private final SecurityConfig owner;

  LocalAccess(SecurityConfig owner) {
    this.owner = owner;
  }

  @Override
  protected void doFilterInternal(
    HttpServletRequest req,
    HttpServletResponse res,
    FilterChain chain
  ) throws IOException, ServletException {
    String origin = req.getHeader("Origin");
    String host = "127.0.0.1:" + req.getLocalPort();
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Referrer-Policy", "same-origin");
    if (
      !req.getRemoteAddr().equals("127.0.0.1") ||
      !host.equals(req.getHeader("Host")) ||
      "cross-site".equals(req.getHeader("Sec-Fetch-Site")) ||
      (origin != null && !origin.equals("http://" + host))
    ) {
      res.setStatus(403);
      return;
    }
    if (req.getMethod().equals("POST")) {
      if (owner.throttled() && req.getRequestURI().equals("/session/login")) {
        res.setHeader("Retry-After", "60");
        res.sendRedirect("/login.html?wait");
        return;
      }
      if (
        req.getContentLengthLong() < 0 || req.getContentLengthLong() > 1048576
      ) {
        res.setStatus(413);
        return;
      }
    }
    chain.doFilter(req, res);
  }
}
