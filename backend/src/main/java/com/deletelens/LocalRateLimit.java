package com.deletelens;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

// The loopback installation has one owner and one server process.
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 10)
class LocalRateLimit extends OncePerRequestFilter {
  private long minute = -1;
  private int reads, writes;

  synchronized boolean allow(boolean read, long now) {
    if (minute != now / 60) {
      minute = now / 60;
      reads = writes = 0;
    }
    return read ? ++reads <= 480 : ++writes <= 90;
  }

  @Override
  protected void doFilterInternal(HttpServletRequest req, HttpServletResponse res,
      FilterChain chain) throws ServletException, IOException {
    long now = System.currentTimeMillis() / 1000;
    if (!allow("GET".equals(req.getMethod()), now)) {
      res.setStatus(429);
      res.setHeader("Retry-After", Long.toString(60 - now % 60));
      res.setHeader("Cache-Control", "no-store");
      res.setContentType("application/json");
      res.getWriter().write("{\"message\":\"Too many requests. Try again in a minute.\"}");
      return;
    }
    chain.doFilter(req, res);
  }
}
