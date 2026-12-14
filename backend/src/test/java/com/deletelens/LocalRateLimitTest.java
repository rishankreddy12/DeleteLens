package com.deletelens;

import static org.junit.jupiter.api.Assertions.*;
import org.junit.jupiter.api.Test;

class LocalRateLimitTest {
  @Test void separateBudgetsAndExpiry() {
    var limit = new LocalRateLimit();
    for (int i = 0; i < 90; i++) assertTrue(limit.allow(false, 59));
    assertFalse(limit.allow(false, 59));
    for (int i = 0; i < 480; i++) assertTrue(limit.allow(true, 59));
    assertFalse(limit.allow(true, 59));
    assertTrue(limit.allow(false, 60));
    assertTrue(limit.allow(true, 60));
  }
}
